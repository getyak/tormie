// Standalone acceptance. This process creates its entire workspace and uses a
// fixture model and tool. It never opens a configured Tormie data directory.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createAiTracing } from '../../server/ai-tracing.mjs';
import { RunService } from '../../server/runs.mjs';
import { Store, sha } from '../../server/store.mjs';

const timestamp = Date.now();
const rounds = [];
const exported = [];
const start = new Date(timestamp - 60000).toISOString();
const connection = randomUUID();
const args = { label: 'synthetic-lantern' };
const result = { content: [{ type: 'text', text: 'Synthetic lantern inventory: 2' }] };
const attribute = (key, value) => ({ key, value: { stringValue: JSON.stringify(value) } });
let authorization;
let ingestionOrigin;
let ingestFailed = false;
const tracing = createAiTracing(process.env, async (url, options) => {
  ({ authorization } = options.headers);
  ingestionOrigin = new URL(url).origin;
  const payload = JSON.parse(options.body);
  for (const span of payload.resourceSpans[0].scopeSpans[0].spans) {
    if (span.name === 'ai.run') span.name = 'Tormie synthetic approval acceptance';
    const meta = JSON.parse(span.attributes.find(item => item.key === 'langfuse.observation.metadata').value.stringValue);
    if (span.name === 'ai.model') {
      const { input, output } = rounds[meta.round - 1];
      span.attributes.push(attribute('langfuse.observation.input', input), attribute('langfuse.observation.output', output));
    }
    if (span.name === 'ai.tool.dispatching') span.attributes.push(attribute('langfuse.observation.input', args));
    if (span.name === 'ai.tool.complete') span.attributes.push(attribute('langfuse.observation.output', result));
    span.attributes.push({ key: 'langfuse.environment', value: { stringValue: 'synthetic' } });
    exported.push(span);
  }
  return fetch(url, { ...options, body: JSON.stringify(payload) });
}, () => { ingestFailed = true; });
assert.ok(tracing, 'The dedicated synthetic project keys are required.');

const directory = await mkdtemp(join(tmpdir(), 'tormie-langfuse-synthetic-'));
const store = new Store(directory);
let runs;
try {
  const user = store.createUser('langfuse-acceptance@example.invalid', randomUUID());
  const sessionHash = sha(store.issueSession(user.id).token);
  const policy = { enabled: true, auto_approved: false, generation: 0, schema_hash: 'synthetic-v1' };
  let effects = 0;
  const connections = {
    searchTools: async () => [{
      connection_id: connection, service: 'Synthetic Inventory', name: 'lookup',
      function_name: 'mcp_synthetic_inventory_lookup', description: 'Read a count from a generated inventory.',
      inputSchema: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] }, ...policy,
    }],
    toolPolicy: () => policy,
    invokeTool: async invocation => {
      assert.deepEqual(invocation.arguments, args);
      effects++;
      return result;
    },
  };
  const config = { ai: { enabled: true, model: 'synthetic-inventory', base_url: 'https://synthetic-provider.invalid/v1',
    key: 'fixture-provider-key', input_budget: 16000, timeout_ms: 5000 } };
  const toolCall = (name, values) => ({ content: null, tool_calls: [{
    id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(values) },
  }] });
  runs = new RunService({store, config, connections, tracing, fetchImpl: async (_, options) => {
    const input = JSON.parse(options.body);
    const tools = input.messages.filter(message => message.role === 'tool');
    const output = tools.length === 0 ? toolCall('search_tools', { query: 'synthetic inventory' })
      : tools.length === 1 ? toolCall('mcp_synthetic_inventory_lookup', args)
        : { content: 'The synthetic inventory has two lanterns.' };
    rounds.push({ input, output });
    return Response.json({ choices: [{ message: output, finish_reason: output.tool_calls ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 } });
  }});
  const message = store.createMessage(user.id, { text: 'Synthetic acceptance: look up the lantern count.' }, randomUUID());
  const run = runs.insert(user.id, { kind: 'conversation', message_id: message.id,
    tools_authorized: true, tool_session_hash: sessionHash, tool_origin: 'https://synthetic.example.invalid' });
  async function waitFor(status) {
    for (let n = 0; n < 150; n++) {
      const current = runs.get(user.id, run.id);
      if (current.status === status) return current;
      assert.notEqual(current.status, 'failed', 'The synthetic run failed.');
      await delay(20);
    }
    assert.fail('Synthetic run did not reach ' + status);
  }
  runs.start();
  const pending = await waitFor('awaiting_approval');
  assert.equal(effects, 0);
  runs.decideTool(user.id, run.id, pending.tool_requests[0].id, true, 'synthetic-approval', sessionHash);
  await waitFor('complete');
  assert.equal(effects, 1);
  assert.equal(rounds.length, 3);
  assert.match(rounds[2].input.messages.filter(message => message.role === 'tool').at(-1).content, /Synthetic lantern inventory: 2/);
  await tracing.flush();
  assert.equal(ingestFailed, false, 'Langfuse ingestion failed.');
  const traceId = exported[0].traceId;
  const query = new URL('/api/public/v2/observations', ingestionOrigin);
  for (const [key, value] of Object.entries({ traceId, fields: 'core,basic,io,usage,metadata', fromStartTime: start,
    toStartTime: new Date(timestamp + 60000).toISOString(), limit: '100' })) query.searchParams.set(key, value);

  let observations;
  for (let n = 0; n < 20; n++) {
    const response = await fetch(query, { headers: { authorization }, redirect: 'error', signal: AbortSignal.timeout(5000) });
    assert.ok(response.ok, 'Langfuse observation readback failed with status ' + response.status);
    observations = (await response.json()).data;
    if (observations?.length >= exported.length) break;
    await delay(1000);
  }
  assert.equal(observations?.length, exported.length);
  const generations = observations.filter(item => item.type === 'GENERATION');
  assert.equal(generations.length, 3);
  const normalize = (value, reference) => typeof value === 'string' ? JSON.parse(value) : value ?? reference;
  for (const item of generations) {
    assert.ok(item.input && item.output, 'A generation is missing exact input or output.');
    const expected = rounds.find(round => JSON.stringify(round.input) === JSON.stringify(normalize(item.input)));
    assert.ok(expected, 'A generation input differs from the fixture provider request.');
    assert.deepEqual(normalize(item.output), expected.output);
  }
  assert.deepEqual(normalize(observations.find(item => item.name === 'ai.tool.dispatching').input), args);
  assert.deepEqual(normalize(observations.find(item => item.name === 'ai.tool.complete').output), result);
  for (const step of ['awaiting_approval', 'approved', 'dispatching', 'complete']) {
    assert.equal(observations.filter(item => item.name === 'ai.tool.' + step).length, 1);
  }
  console.log(JSON.stringify({ traceId, observations: observations.length, generations: generations.length, confirmedActions: effects }));
} finally {
  await runs?.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}
