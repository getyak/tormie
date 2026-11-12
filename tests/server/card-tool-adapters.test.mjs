import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { RunService } from '../../server/runs.mjs';
import { RunTools } from '../../server/run-tools.mjs';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { TormieClient } from '../../packages/cli/client.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-adapters-'));
  const store = new Store(directory), agents = new AgentModule(store), cards = new CardToolRoutes({ store, agents });
  const user = store.createUser('synthetic-cards@example.invalid', 'synthetic-password');
  const other = store.createUser('synthetic-other-cards@example.invalid', 'synthetic-password');
  const record = store.createRecord(user.id, { text: 'Synthetic Agent approval evidence.' }, 'seed');
  const hidden = store.createRecord(user.id, { text: 'SYNTHETIC_OUTSIDE_SELECTED_SCOPE' }, 'outside');
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, agents, cards, user, other, record, hidden };
}
const readTools = ['tormie_notes_search', 'tormie_notes_read', 'tormie_notes_terms'];
const grant = (f, extra = {}) => f.cards.save(f.user.id, 'tormie', { expected_generation: f.cards.snapshot(f.user.id).generation, enabled: true, tools: readTools, scope: { kind: 'selected', refs: [{ record_id: f.record.id, version: 1 }] }, ...extra }, randomUUID());

test('card grants default deny and only owned exact versions can enter selected scope', t => {
  const f = fixture(t);
  assert.deepEqual(f.cards.searchTools(f.user.id, 'tormie', 'notes', 5, f.cards.snapshot(f.user.id)), []);
  assert.throws(() => grant(f, { scope: { kind: 'selected', refs: [{ record_id: f.record.id, version: 99 }] } }));
  assert.throws(() => f.cards.save(f.other.id, 'tormie', { expected_generation: 0, enabled: true, tools: readTools, scope: { kind: 'selected', refs: [{ record_id: f.record.id, version: 1 }] } }, 'foreign'));
  const saved = grant(f);
  assert.equal(saved.generation, 1);
  assert.throws(() => f.cards.save(f.user.id, 'tormie', { ...saved, expected_generation: 0 }, 'stale'), error => error.code === 'card_policy_conflict');
  assert.equal(f.cards.snapshot(f.user.id).generation, 1);
});

test('frozen card grants cannot grow and live revocation prevents source reuse', async t => {
  const f = fixture(t); grant(f);
  const frozen = f.cards.snapshot(f.user.id), tool = f.cards.searchTools(f.user.id, 'tormie', 'notes search', 5, frozen).find(item => item.name === 'tormie_notes_search');
  assert.ok(tool);
  const result = await f.cards.invokeTool({ user: f.user.id, agent: 'tormie', name: tool.name, arguments: { query: '' }, frozen, expected_generation: frozen.generation });
  assert.match(JSON.stringify(result), /Synthetic Agent approval/);
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_OUTSIDE/);
  grant(f, { scope: { kind: 'library' } });
  assert.throws(() => f.cards.toolPolicy(f.user.id, 'tormie', tool.name, frozen), error => error.code === 'tool_permission_changed');
  const current = f.cards.snapshot(f.user.id);
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id);
  await assert.rejects(() => f.cards.invokeTool({ user: f.user.id, agent: 'tormie', name: 'tormie_notes_read', arguments: { record_id: f.record.id, version: 1 }, frozen: current, expected_generation: current.generation }));
});

test('HTTP scopes keep card administration session-only and API reads separate from collection writes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-http-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const server = createServer(app.handle); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-card-http@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(user.id), token = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'] });
  const record = app.store.createRecord(user.id, { text: 'Synthetic HTTP card scope.' }, 'http-seed');
  const request = async (path, method = 'GET', body, credential = session.token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, { method, headers: { Authorization: 'Bearer ' + credential, ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await request('/agents/tormie/card-tools', 'GET', null, token.token)).status, 403);
  assert.equal((await request('/card-tools/call', 'POST', { name: 'tormie_notes_search', arguments: {}, scope: { kind: 'library' } }, token.token)).status, 200);
  assert.equal((await request('/card-tools/call', 'POST', { name: 'tormie_collection_save', arguments: { reviewed: true }, scope: { kind: 'library' }, approved: true }, token.token)).status, 403);
  assert.equal((await request('/agents/tormie/card-tools/call', 'POST', { name: 'tormie_notes_read', arguments: { record_id: record.id, version: 1 }, scope: { kind: 'library' } })).status, 403);
  const saved = await request('/agents/tormie/card-tools', 'PATCH', { expected_generation: 0, enabled: true, tools: ['tormie_notes_read'], scope: { kind: 'selected', refs: [{ record_id: record.id, version: 1 }] } });
  assert.equal(saved.status, 200);
  assert.equal((await request('/agents/tormie/card-tools/call', 'POST', { name: 'tormie_notes_read', arguments: { record_id: record.id, version: 1 }, scope: { kind: 'library' } })).status, 403);
  assert.equal((await request('/agents/tormie/card-tools/call', 'POST', { name: 'tormie_notes_read', arguments: { record_id: record.id, version: 1 } })).status, 200);
});

test('cloud discovers granted first-party tools lazily and preserves structured evidence', async t => {
  const f = fixture(t); grant(f);
  const session = f.store.issueSession(f.user.id), connections = { searchTools: async () => [] };
  const service = new RunService({ store: f.store, agents: f.agents, connections, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 36000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Find synthetic evidence.' }, 'cloud-message');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), input = JSON.parse(row.input), runtime = new RunTools(service, row, input);
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Find synthetic evidence.' }] });
  assert.deepEqual(runtime.definitions().map(item => item.function.name), ['search_tools']);
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
  assert.ok(runtime.definitions().some(item => item.function.name === 'tormie_notes_search'));
  await runtime.accept(call('tormie_notes_search', { query: 'Agent' }), '', new AbortController().signal);
  assert.equal(runtime.state.requests[0].status, 'complete');
  assert.ok(Buffer.byteLength(JSON.stringify(runtime.state.requests[0].result)) <= 4000);
  assert.equal(runtime.state.requests[0].result.text, undefined, 'structured result must bypass raw JSON clipping');
  assert.doesNotMatch(JSON.stringify(runtime.state.requests[0].result), /SYNTHETIC_OUTSIDE_SELECTED_SCOPE/);
});

test('selected-current-source grants freeze the current authored exact references only', t => {
  const f = fixture(t);
  grant(f, { scope: { kind: 'selected', refs: [] } });
  assert.deepEqual(f.cards.snapshot(f.user.id).scope.refs, []);
  const frozen = f.cards.snapshot(f.user.id, 'tormie', { sources: [{ record_id: f.record.id, version: 1, quote: 'Synthetic' }] });
  assert.deepEqual(frozen.scope.refs, [{ record_id: f.record.id, version: 1 }]);
  assert.deepEqual(f.cards.toolPolicy(f.user.id, 'tormie', 'tormie_notes_read', frozen).scope, frozen.scope);
  assert.throws(() => f.cards.narrowedScope(f.user.id, frozen.scope, { kind: 'selected', refs: [{ record_id: f.hidden.id, version: 1 }] }), error => error.code === 'card_scope_denied');
});

test('card cursors cannot cross an Agent policy generation even when scope is unchanged', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const firstGrant = f.cards.snapshot(f.user.id);
  const first = await f.cards.invokeTool({ user: f.user.id, name: 'tormie_notes_search', arguments: { limit: 1 }, frozen: firstGrant });
  assert.ok(first.next_cursor);
  grant(f, { scope: { kind: 'library' } });
  await assert.rejects(() => f.cards.invokeTool({ user: f.user.id, name: 'tormie_notes_search', arguments: { limit: 1, cursor: first.next_cursor }, frozen: f.cards.snapshot(f.user.id) }), error => error.code === 'invalid_card_cursor');
});

test('an owner can revoke a selected-card grant after its source was deleted', t => {
  const f = fixture(t); const original = grant(f);
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id);
  const revoked = f.cards.save(f.user.id, 'tormie', { ...original, expected_generation: original.generation, enabled: false }, 'revoke-missing-source');
  assert.equal(revoked.enabled, false);
  assert.throws(() => f.cards.save(f.user.id, 'tormie', { ...revoked, expected_generation: revoked.generation, enabled: true }, 'reenable-missing-source'));
});

test('model reviewed:true cannot bypass a cloud collection save approval', async t => {
  const f = fixture(t); grant(f, { tools: ['tormie_collection_save'], scope: { kind: 'library' }, allow_collection_save: true });
  let calls = 0;
  f.cards.executor = { execute: async (_user, _name, _args, options) => { calls++; assert.equal(options.allowCollectionSave, true); return { saved: true }; } };
  const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 36000 } } });
  service.wake = () => {};
  const message = f.store.createMessage(f.user.id, { text: 'Review a synthetic collection save.' }, 'save-message');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-save-lease' WHERE id=?").run(run.id);
  let row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Review this save.' }] });
  await runtime.accept(call('search_tools', { query: 'collection save' }), '', new AbortController().signal);
  assert.equal(await runtime.accept(call('tormie_collection_save', { reviewed: true, title: 'Synthetic topic' }), '', new AbortController().signal), false);
  assert.equal(calls, 0);
  const pending = service.get(f.user.id, run.id);
  assert.equal(pending.status, 'awaiting_approval');
  service.decideTool(f.user.id, run.id, pending.tool_requests[0].id, true, 'exact-owner-save', sha(session.token));
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-save-lease-2' WHERE id=?").run(run.id);
  row = service.owned(f.user.id, run.id); runtime = new RunTools(service, row, JSON.parse(row.input));
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Review this save.' }] });
  await runtime.resume(new AbortController().signal);
  assert.equal(calls, 1);
  assert.equal(runtime.state.requests[0].status, 'complete');
});

test('MCP advertises shared card reads with bounded envelopes and omits collection writes without both grants', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-mcp-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const http = createServer(app.handle); await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => http.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-card-mcp@example.invalid', 'synthetic-password');
  app.store.createRecord(user.id, { text: 'Synthetic MCP multilingual evidence 你好🌍 '.repeat(400) }, 'mcp-record');
  const token = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read', 'collections:write'] });
  const server = await createTormieMcp({ client: new TormieClient({ baseUrl: `http://127.0.0.1:${http.address().port}`, token: token.token }), requestedScopes: ['records:read'] });
  const client = new Client({ name: 'synthetic-card-adapter', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some(tool => tool.name === 'tormie_notes_terms'));
  assert.ok(tools.some(tool => tool.name === 'tormie_context_build'));
  assert.ok(!tools.some(tool => tool.name === 'tormie_collection_save'));
  const result = await client.callTool({ name: 'tormie_notes_search', arguments: { query: 'Synthetic' } });
  assert.notEqual(result.isError, true);
  assert.match(JSON.stringify(result.structuredContent), /Synthetic MCP/);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 32 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(result.structuredContent.data)) <= 4000);
});

test('cloud blocks another model handoff when a retrieved candidate is deleted or its grant is revoked', async t => {
  for (const change of ['candidate_deleted', 'grant_disabled']) await t.test(change, async t => {
    const f = fixture(t); grant(f, { scope: { kind: 'library' } });
    const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 36000 } } });
    const message = f.store.createMessage(f.user.id, { text: 'Find synthetic evidence.', sources: [{ record_id: f.record.id, version: 1 }] }, 'revalidation-message');
    const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
    f.store.db.prepare("UPDATE runs SET status='running',lease='revalidation-lease' WHERE id=?").run(run.id);
    const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
    const context = { messages: [{ role: 'user', content: 'Find synthetic evidence.' }] };
    const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
    runtime.checkBudget(context);
    await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
    await runtime.accept(call('tormie_notes_search', { query: 'SYNTHETIC_OUTSIDE_SELECTED_SCOPE' }), '', new AbortController().signal);
    assert.match(JSON.stringify(runtime.state.requests[0].result), /SYNTHETIC_OUTSIDE_SELECTED_SCOPE/);
    assert.notEqual(f.hidden.id, f.record.id, 'the retrieved evidence must differ from the admitted seed');
    if (change === 'candidate_deleted') f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.hidden.id);
    else grant(f, { enabled: false, scope: { kind: 'library' } });
    let providerCalls = 0;
    assert.throws(() => { runtime.requestContext(context); providerCalls++; });
    assert.equal(providerCalls, 0);
    await assert.rejects(() => runtime.resume(new AbortController().signal));
  });
});

test('evidence revalidation follows nested exact refs and never substitutes current card text', t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const frozen = f.cards.snapshot(f.user.id);
  const ref = f.store.validateSources(f.user.id, [{ record_id: f.hidden.id, version: 1, quote: '' }])[0];
  const exact = { record_id: ref.record_id, version: ref.version, source_hash: ref.source_hash };
  const result = { groups: [{ members: [exact] }], context: { evidence: [{ ref: exact, snippet: 'Synthetic exact old evidence.' }] } };
  assert.equal(f.cards.validateEvidence(f.user.id, 'tormie', frozen, result), true);
  f.store.updateRecord(f.user.id, f.hidden.id, { text: 'Synthetic edited current text.', expected_version: 1 }, 'edit-revalidation');
  assert.equal(f.cards.validateEvidence(f.user.id, 'tormie', frozen, result), true, 'an extant historical exact revision remains valid after edit');
  assert.throws(() => f.cards.validateEvidence(f.user.id, 'tormie', frozen, { evidence: [{ ref: { ...exact, source_hash: 'wrong-hash' } }] }), error => error.code === 'source_hash_mismatch');
  f.store.db.prepare('DELETE FROM revisions WHERE user_id=? AND record_id=? AND version=1').run(f.user.id, f.hidden.id);
  assert.throws(() => f.cards.validateEvidence(f.user.id, 'tormie', frozen, result), error => error.code === 'source_version_missing');
});

test('host card validation checks exact scope and hashes without a tool call or API-token authority', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-validate-http-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const http = createServer(app.handle); await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => http.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-card-validate@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(user.id), token = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'] });
  const record = app.store.createRecord(user.id, { text: 'Synthetic exact validation.' }, 'validate-seed');
  const other = app.store.createRecord(user.id, { text: 'Synthetic unselected validation.' }, 'validate-other');
  const checked = app.store.validateSources(user.id, [{ record_id: record.id, version: 1, quote: '' }])[0];
  const ref = { record_id: record.id, version: 1, source_hash: checked.source_hash };
  const scope = { kind: 'selected', refs: [{ record_id: record.id, version: 1 }] };
  const request = async (body, credential = session.token) => {
    const response = await fetch(`http://127.0.0.1:${http.address().port}/api/v1/card-tools/validate`, { method: 'POST', headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  let toolCalls = 0; app.cardTools.executor.execute = () => { toolCalls++; throw new Error('Validation must not execute a tool.'); };
  assert.deepEqual(await request({ scope, refs: [ref] }), { status: 200, body: { valid: true } });
  assert.equal((await request({ scope, refs: [ref] }, token.token)).status, 403);
  assert.equal((await request({ refs: [ref] })).status, 400);
  assert.equal((await request({ scope, refs: [{ ...ref, source_hash: 'wrong-hash' }] })).status, 409);
  assert.equal((await request({ scope, refs: [{ record_id: other.id, version: 1 }] })).status, 403);
  assert.equal((await request({ scope, refs: Array.from({ length: 101 }, () => ref) })).status, 400);
  app.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), record.id);
  assert.equal((await request({ scope, refs: [ref] })).status, 404);
  assert.equal(toolCalls, 0);
});

test('references retained only in trimmed tool arguments are revalidated before provider reuse',t=>{
 const f=fixture(t);grant(f,{scope:{kind:'library'},tools:['tormie_groups_preview']});const frozen=f.cards.snapshot(f.user.id);
 const session=f.store.issueSession(f.user.id),service=new RunService({store:f.store,agents:f.agents,connections:{},cardTools:f.cards,config:{ai:{input_budget:36000}}});
 const row={id:randomUUID(),user_id:f.user.id,kind:'conversation'};
 const runtime=new RunTools(service,row,{agent_id:'tormie',tools_authorized:true,tool_session_hash:sha(session.token),card_tool_grant:frozen});
 const tool=f.cards.searchTools(f.user.id,'tormie','groups preview',5,frozen)[0];
 runtime.state.tools=[tool];runtime.state.requests=[{connection_id:'tormie_cards',tool:tool.name,generation:tool.generation,schema_hash:tool.schema_hash,status:'complete',arguments:{candidates:[{record_id:f.hidden.id,version:1}]},result:{groups:[],omitted_groups:1}}];
 f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),f.hidden.id);
 assert.throws(()=>runtime.validateEvidence(),error=>error.code==='not_found');
 runtime.state.requests[0].status='failed';runtime.state.requests[0].arguments={candidates:[{record_id:'invalid-model-guess',version:1}]};
 assert.doesNotThrow(()=>runtime.validateEvidence(),'a rejected malformed call is not retrieved source evidence');
});
