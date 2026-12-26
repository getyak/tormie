import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';

const response = message => new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }), { headers: { 'content-type': 'application/json' } });
const call = (name, args) => ({ content: null, tool_calls: [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(read) { for (let n = 0; n < 300; n++) { const value = read(); if (value) return value; await pause(5); } throw Error('Synthetic namespace run did not settle.'); }

const tool = (name, schemaHash) => ({ name, description: `Synthetic ${name}.`, inputSchema: { type: 'object', properties: {}, additionalProperties: false }, schemaHash, requiresConfirmation: false });
const connection = (id, name, status, tools) => ({ id, name, kind: 'mcp', location: 'account', generation: 1, status, auth_type: 'none', tools, autoApprovedTools: [], grantRevision: 1 });
const manifest = {
  user_id: 'synthetic-owner', agent_id: 'tormie', revision: 1, setup_revision: 0, mode: 'custom', skills: [], links: [], unavailable: [],
  connections: [
    connection('conn-synthetic', 'Synthetic Notion', 'connected', [tool('search_pages', 'h1')]),
    connection('tormie-cards', 'Tormie notes', 'connected', [tool('tormie_notes_search', 'h2')]),
    connection('account-conversations', 'Account conversations', 'connected', [tool('tormie_conversations_list', 'h3')]),
    connection('conn-offline', 'Offline service', 'error', [tool('echo', 'h4')]),
  ],
};

function fixture(t, { first, extra = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-namespace-')), store = new Store(directory);
  const user = store.createUser('namespace@example.invalid', 'synthetic-password'), session = store.issueSession(user.id);
  const queries = [], bodies = [];
  const connections = { searchTools: async (_user, _agent, query) => { queries.push(query); return []; } };
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    const turns = body.messages.filter(x => x.role === 'tool');
    return response(turns.length ? { content: 'Synthetic reply.' } : call('load_tool_namespace', first));
  };
  const config = { ai: { enabled: true, base_url: 'https://provider.invalid', key: 'synthetic', model: 'synthetic', concurrency: 1, timeout_ms: 5000, input_budget: 16000, tool_namespaces: true } };
  const capabilities = { resolve: () => manifest, assertCurrent: () => manifest };
  const service = new RunService({ store, config, connections, fetchImpl, capabilities });
  t.after(async () => { await service.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  const message = store.createMessage(user.id, { text: 'synthetic' }, randomUUID());
  const run = service.insert(user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token), ...extra });
  service.start();
  const settled = () => { const r = service.get(user.id, run.id); return ['complete', 'failed'].includes(r.status) ? r : null; };
  const toolTurns = () => bodies.flatMap(body => body.messages.filter(x => x.role === 'tool')).map(x => JSON.parse(x.content));
  return { queries, settled, toolTurns };
}

test('an omitted connections query lists reachable services instead of failing the run', async t => {
  const f = fixture(t, { first: { namespace: 'connections' } });
  const result = await until(f.settled);
  assert.equal(result.status, 'complete', JSON.stringify(result.error));
  const [turn] = f.toolTurns();
  assert.equal(turn.discovery_only, true);
  assert.equal(turn.untrusted, true);
  assert.equal(turn.namespace, 'connections');
  assert.deepEqual(turn.services, ['Synthetic Notion']);
  assert.deepEqual(f.queries, []);
});

test('a supplied connections query still searches the connected services', async t => {
  const f = fixture(t, { first: { namespace: 'connections', query: 'search pages' } });
  const result = await until(f.settled);
  assert.equal(result.status, 'complete', JSON.stringify(result.error));
  assert.deepEqual(f.queries, ['search pages']);
});

test('a built-in-only run lists no connected service', async t => {
  const f = fixture(t, { first: { namespace: 'connections' }, extra: { builtin_tools_only: true } });
  const result = await until(f.settled);
  assert.equal(result.status, 'complete', JSON.stringify(result.error));
  assert.deepEqual(f.toolTurns()[0].services, []);
});

test('an unknown namespace or an unusable query still fails the run', async t => {
  for (const first of [{ namespace: 'unknown' }, { namespace: 'connections', query: '   ' }, { namespace: 'connections', query: 'x'.repeat(501) }]) {
    const f = fixture(t, { first });
    const result = await until(f.settled);
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'tool_arguments');
  }
});
