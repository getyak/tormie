import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiTracing } from '../../server/ai-tracing.mjs';

const config = {
  TORMIE_LANGFUSE_PUBLIC_KEY: 'pk-lf-synthetic',
  TORMIE_LANGFUSE_SECRET_KEY: 'sk-lf-synthetic',
};
const row = { id: '00000000-0000-4000-8000-000000000001', attempt: 1, kind: 'conversation', user_id: 'private-user' };

test('disabled configuration never sends telemetry', async () => {
  const tracing = createAiTracing({}, () => assert.fail('Unexpected network call'));
  assert.equal(tracing, null);
});

test('exports typed metadata-only spans joined by run across distinct turns', async () => {
  const posts = [];
  const tracing = createAiTracing(config, async (url, options) => {
    posts.push({ url, options });
    return new Response('{}');
  });
  tracing.start(row);
  const first = tracing.generation(row, { model: 'synthetic', round: 1, inputBytes: 40, maxTokens: 24, raw: 'secret-prompt' });
  first({ outcome: 'tool_calls', promptTokens: 12, completionTokens: 3, calls: 1, raw: 'secret-result' });
  tracing.tool(row, { id: '00000000-0000-4000-8000-000000000005', status: 'approved', arguments: 'secret-argument', tool: 'private-tool-name' });
  tracing.generation(row, { model: 'synthetic', round: 2, inputBytes: 57 })({ outcome: 'complete' });
  await tracing.flush();
  assert.equal(posts.length, 1);
  const [{ url, options }] = posts;
  assert.equal(url, 'https://jp.cloud.langfuse.com/api/public/otel/v1/traces');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers['x-langfuse-ingestion-version'], '4');
  assert.doesNotMatch(options.body, /secret-|private-|sk-lf-|pk-lf-/);
  const spans = JSON.parse(options.body).resourceSpans[0].scopeSpans[0].spans;
  assert.deepEqual(spans.map(s => s.name), ['ai.run', 'ai.model', 'ai.tool.approved', 'ai.model']);
  assert.equal(new Set(spans.map(s => s.traceId)).size, 1);
  assert.equal(new Set(spans.map(s => s.spanId)).size, 4);
  assert.ok(spans.slice(1).every(s => s.parentSpanId === spans[0].spanId));
  assert.match(options.body, /usage_details/);
});

test('export failures are scoped to the telemetry adapter', async () => {
  const failures = [];
  const tracing = createAiTracing(config, async () => { throw new Error('private failure'); }, code => failures.push(code));
  tracing.start(row);
  await tracing.flush();
  assert.deepEqual(failures, ['export_failed']);
});

test('an observation queued as a batch finishes is exported without another run', async () => {
  let finishResponse;
  let posts = 0;
  const tracing = createAiTracing(config, async () => {
    posts++;
    return { ok: true, json: () => posts === 1 ? new Promise(resolve => { finishResponse = resolve; }) : {} };
  });
  tracing.start(row);
  const initial = tracing.flush();
  await new Promise(resolve => setImmediate(resolve));
  finishResponse({});
  queueMicrotask(() => queueMicrotask(() => tracing.run(row, 'complete')));
  await initial;
  await new Promise(resolve => setTimeout(resolve, 140));
  assert.equal(posts, 2);
});
