import { createHash, randomBytes } from 'node:crypto';

const endpoint = 'https://jp.cloud.langfuse.com/api/public/otel/v1/traces';
const maxQueued = 256;
const batchSize = 64;
const toolStates = new Set(['proposed', 'awaiting_approval', 'approved', 'denied', 'dispatching', 'waiting_for_agent', 'complete', 'failed', 'uncertain', 'cancelled']);
const runStates = new Set(['pending', 'running', 'awaiting_approval', 'waiting_for_agent', 'complete', 'failed', 'cancelled']);
const generationOutcomes = new Set(['complete', 'tool_calls', 'invalid_tool_calls', 'failed', 'cancelled', 'timeout']);
const runKinds = new Set(['conversation', 'feedback', 'scheduled', 'delegation']);
const modelName = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/;
const digest = (value, size) => createHash('sha256').update(value).digest('hex').slice(0, size);
const epochNanos = BigInt(Math.round(performance.timeOrigin * 1e6));
const timestamp = () => epochNanos + BigInt(Math.round(performance.now() * 1e6));
const attribute = (key, stringValue) => ({ key, value: { stringValue } });
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const activeError = outcome => ['failed', 'uncertain', 'timeout', 'invalid_tool_calls'].includes(outcome);

export function createAiTracing(env = process.env, send = fetch, diagnostic = code => {
  console.warn(JSON.stringify({ event: 'ai_trace_export', code }));
}) {
  const publicKey = env.TORMIE_LANGFUSE_PUBLIC_KEY;
  const secretKey = env.TORMIE_LANGFUSE_SECRET_KEY;
  if (!/^pk-lf-[a-zA-Z0-9-]+$/.test(publicKey || '') || !/^sk-lf-[a-zA-Z0-9-]+$/.test(secretKey || '')) return null;
  const authorization = 'Basic ' + Buffer.from(publicKey + ':' + secretKey).toString('base64');
  const queue = [];
  let timer;
  let draining;
  let lastDiagnostic = -Infinity;

  function report(code) {
    if (Date.now() - lastDiagnostic < 60000) return;
    lastDiagnostic = Date.now();
    try { diagnostic(code); } catch {}
  }

  async function deliver(spans) {
    try {
      const response = await send(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { authorization, 'content-type': 'application/json', 'x-langfuse-ingestion-version': '4' },
        body: JSON.stringify({ resourceSpans: [{
          resource: { attributes: [attribute('service.name', 'tormie')] },
          scopeSpans: [{ scope: { name: 'tormie.ai' }, spans }],
        }] }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        report('export_rejected');
        return;
      }
      const result = await response.json();
      if (Number(result?.partialSuccess?.rejectedSpans) > 0) report('export_partial');
    } catch { report('export_failed'); }
  }

  function schedule() {
    if (!timer) {
      timer = setTimeout(flush, 100);
      timer.unref();
    }
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!draining) {
      draining = (async () => {
        while (queue.length) await deliver(queue.splice(0, batchSize));
      })().finally(() => {
        draining = undefined;
        if (queue.length) schedule();
      });
    }
    return draining;
  }

  function span(row, name, type, metadata, { start = timestamp(), model, usage, outcome, root = false } = {}) {
    try {
      if (queue.length >= maxQueued) { report('queue_full'); return; }
      const traceId = digest('tormie/run/' + row.id, 32);
      const rootId = digest('tormie/root/' + row.id, 16);
      const attributes = [
        attribute('langfuse.observation.type', type),
        attribute('langfuse.observation.metadata', JSON.stringify({
          attempt: count(row.attempt), kind: runKinds.has(row.kind) ? row.kind : 'other', ...metadata,
        })),
      ];
      if (model && modelName.test(model)) attributes.push(attribute('langfuse.observation.model.name', model));
      if (usage && Object.values(usage).some(value => value !== undefined)) {
        attributes.push(attribute('langfuse.observation.usage_details', JSON.stringify(usage)));
      }
      if (activeError(outcome)) attributes.push(attribute('langfuse.observation.level', outcome === 'uncertain' ? 'WARNING' : 'ERROR'));
      const end = timestamp();
      queue.push({
        traceId, spanId: root ? rootId : randomBytes(8).toString('hex'),
        ...(!root && { parentSpanId: rootId }), name, kind: 1, attributes,
        startTimeUnixNano: String(start), endTimeUnixNano: String(end),
        status: { code: activeError(outcome) ? 2 : 0 },
      });
      if (!draining) schedule();
    } catch { report('record_failed'); }
  }

  return {
    start: row => span(row, 'ai.run', 'agent', {}, { root: true }),
    run(row, status) {
      if (runStates.has(status)) span(row, 'ai.run.' + status, 'event', { status }, { outcome: status });
    },
    generation(row, { model, round, inputBytes, maxTokens }) {
      const start = timestamp();
      let ended = false;
      return ({ outcome, promptTokens, completionTokens, cachedTokens, calls, firstTokenMs, httpStatus }) => {
        if (ended) return;
        ended = true;
        const status = generationOutcomes.has(outcome) ? outcome : 'failed';
        span(row, 'ai.model', 'generation', {
          round: count(round), input_bytes: count(inputBytes), max_output_tokens: count(maxTokens),
          tool_calls: count(calls), first_token_ms: count(firstTokenMs), http_status: count(httpStatus), outcome: status,
        }, { start, model, outcome: status, usage: {
          input: count(promptTokens), output: count(completionTokens), cache_read_input_tokens: count(cachedTokens),
        } });
      };
    },
    inline(row, operation) {
      const started = timestamp();
      return outcome => {
        if (['discovery', 'skill', 'connection_setup', 'library', 'reaction'].includes(operation)) {
          span(row, 'ai.tool.' + operation, 'tool', { outcome }, { start: started, outcome });
        }
      };
    },
    tool(row, { id, status, automatic, evidence_withheld }) {
      if (!toolStates.has(status) || typeof id !== 'string') return;
      span(row, 'ai.tool.' + status, status === 'dispatching' ? 'tool' : 'event', {
        call: digest('tormie/tool/' + row.id + '/' + id, 16), status,
        automatic: automatic === true, evidence_withheld: evidence_withheld === true,
      }, { outcome: status });
    },
    flush,
  };
}
