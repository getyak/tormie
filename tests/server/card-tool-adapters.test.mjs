import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import {CARD_TOOL_NAMES} from '../../packages/knowledge/card-schema.mjs';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { RunService } from '../../server/runs.mjs';
import { RunTools, publicToolRequests } from '../../server/run-tools.mjs';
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
  assert.equal((await request('/agents/tormie/card-tools/call', 'POST', { name: 'tormie_notes_read', arguments: { record_id: record.id, version: 1 }, scope: { kind: 'library' } })).status, 200);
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

test('a near-full context keeps one search result inside a floor that fits a matched card', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const session = f.store.issueSession(f.user.id), connections = { searchTools: async () => [] };
  const service = new RunService({ store: f.store, agents: f.agents, connections, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 36000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Find synthetic evidence.' }, 'floor-message');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-floor-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  const context = { messages: [{ role: 'user', content: 'Find synthetic evidence.' }] };
  runtime.checkBudget(context);
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
  assert.ok(runtime.state.tools.some(tool => tool.function_name === 'tormie_notes_search'));
  const base = context.messages[0].content;
  let padding = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    context.messages[0].content = base + 'x'.repeat(padding);
    runtime.checkBudget(context);
    const remaining = runtime.remainingInputBytes;
    if (Math.abs(remaining - 1200) <= 30) break;
    padding = Math.max(0, padding + remaining - 1200);
  }
  assert.ok(runtime.remainingInputBytes < 1500, 'context must sit close to the input limit');
  await runtime.accept(call('tormie_notes_search', { query: 'Agent', mode: 'hybrid', limit: 10 }), '', new AbortController().signal);
  const request = runtime.state.requests.at(-1);
  assert.equal(request.status, 'complete');
  assert.equal(request.result.error, undefined);
  assert.equal(request.result.items.length, 1);
  const size = Buffer.byteLength(JSON.stringify(request.result));
  assert.ok(size >= 1000, 'the matched result needs more than the old 512-byte floor');
  assert.ok(size <= 4096, 'the result floor bounds one matched card');
});

test('Notes research defaults to hybrid and preserves an explicit search mode', async t => {
  const f = fixture(t);
  grant(f, { scope: { kind: 'library' } });
  const old = f.store.createRecord(f.user.id, { text: 'Agent 审批：任何涉及金额的操作都必须审批。' }, 'old');
  const current = f.store.createRecord(f.user.id, { text: 'Agent 审批：实际支付或转账前审批。金额计算直接执行。' }, 'current');
  const session = f.store.issueSession(f.user.id);
  const service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards,
    config: { ai: { enabled: false, input_budget: 36000 } } });
  const question = '我之前为什么决定涉及金额的操作要人工审批？';
  const message = f.store.createMessage(f.user.id, { text: question }, 'question');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, note_research: true,
    tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const signal = new AbortController().signal;
  const call = (name, args) => runtime.accept([{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }], '', signal);
  runtime.checkBudget({ messages: [{ role: 'user', content: question }] });
  await call('search_tools', { query: 'notes search' });
  await call('tormie_notes_search', { query: question });
  await call('tormie_notes_search', { query: question, mode: 'literal' });
  const [implicit, explicit] = runtime.state.requests.map(request => request.result);
  assert.equal(implicit.effective_mode, 'hybrid');
  assert.deepEqual(new Set(implicit.items.map(item => item.ref.record_id)), new Set([old.id, current.id]));
  assert.equal(explicit.effective_mode, 'literal');
  assert.deepEqual(explicit.items, []);
});

test('conversation timezone defaults Agent relative-time note search', async t => {
  const f = fixture(t);
  grant(f, { scope: { kind: 'library' } });
  const recent = f.store.createRecord(f.user.id, { text: '合成 海边散步。', captured_at: new Date().toISOString() }, 'recent-time');
  const session = f.store.issueSession(f.user.id);
  const service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards,
    config: { ai: { enabled: false, input_budget: 36000 } } });
  const message = f.store.createMessage(f.user.id, { text: '最近7天 合成' }, 'time-question');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true,
    tool_session_hash: sha(session.token), dshClient: { timeZone: 'Asia/Shanghai' } });
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-time-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  assert.equal(JSON.parse(row.input).dsh_timezone, 'Asia/Shanghai');
  const signal = new AbortController().signal;
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: '最近7天 合成' }] });
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', signal);
  await runtime.accept(call('tormie_notes_search', { query: '最近7天 合成' }), '', signal);
  const [result] = runtime.state.requests.map(request => request.result);
  assert.equal(result.resolved_bounds.timezone, 'Asia/Shanghai');
  assert.ok(result.items.some(item => item.ref.record_id === recent.id));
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

test('rich batch results above the old budget reach the cloud intact and deleted batch sources block reuse', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const second = f.store.createRecord(f.user.id, { text: '😀 Synthetic Tormie evidence '.repeat(1200) }, 'rich-second');
  f.store.updateRecord(f.user.id, f.record.id, { text: '😀 Synthetic first evidence '.repeat(1200), expected_version: 1 }, 'rich-first');
  const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 96000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Read synthetic related evidence.' }, 'rich-cloud');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='rich-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Read synthetic evidence.' }] });
  await runtime.accept(call('search_tools', { query: 'notes read' }), '', new AbortController().signal);
  await runtime.accept(call('tormie_notes_read', { requests: [{ record_id: f.record.id, version: 2, length: 20000 }, { record_id: second.id, version: 1, length: 20000 }] }), '', new AbortController().signal);
  const request = runtime.state.requests[0];
  assert.equal(request.status, 'complete');
  assert.ok(Buffer.byteLength(JSON.stringify(request.result)) > 4000);
  assert.ok(Buffer.byteLength(JSON.stringify(request.result)) <= 10000);
  assert.ok(request.result.items[0].metadata.created_at);
  assert.ok(request.result.next_requests.length);
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), second.id);
  assert.throws(() => runtime.requestContext({ messages: [{ role: 'user', content: 'Continue.' }] }), error => error.status === 404);
});

test('real MCP and HTTP share fuzzy search, rich batch reads and a valid bounded envelope', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-rich-mcp-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const http = createServer(app.handle); await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => http.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-rich-mcp@example.invalid', 'synthetic-password');
  const record = app.store.createRecord(user.id, { text: '😀\\\" Tormie multilingual 工作 '.repeat(1300), meta: { timezone: 'Asia/Singapore' } }, 'rich-mcp-record');
  const token = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'] });
  const server = await createTormieMcp({ client: new TormieClient({ baseUrl: `http://127.0.0.1:${http.address().port}`, token: token.token }), requestedScopes: ['records:read'] });
  const client = new Client({ name: 'synthetic-rich-adapter', version: '1.0.0' });
  const [consumer, producer] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(producer), client.connect(consumer)]);
  const search = await client.callTool({ name: 'tormie_notes_search', arguments: { query: 'Tormei' } });
  assert.notEqual(search.isError, true);
  assert.equal(search.structuredContent.data.items[0].ref.record_id, record.id);
  assert.equal(search.structuredContent.data.items[0].match_kind, 'fuzzy');
  const call=async(name,args)=>{
    const result=await client.callTool({name,arguments:args});
    assert.notEqual(result.isError,true,JSON.stringify(result.content).slice(0,200));
    return result.structuredContent.data;
  };
  assert.equal((await call('tormie_notes_words',{term:'工作'})).stats.hits,1300);
  const candidates=await call('tormie_notes_word_cards',{term:'tormie'});
  assert.equal((await call('tormie_notes_read',candidates.items[0].read_args)).ref.record_id,record.id);
  assert.equal((await call('tormie_notes_word_links',{query:'工作'})).items[0].ref.record_id,record.id);
  const legacy = await client.callTool({ name: 'tormie_notes_search', arguments: { q: 'Tormie' } });
  assert.equal(legacy.structuredContent.data.records[0].id, record.id);
  const metadata = await client.callTool({ name: 'tormie_notes_read', arguments: { id: record.id, version: 1, metadata_only: true } });
  assert.equal(metadata.structuredContent.data.text, undefined);
  assert.equal(metadata.structuredContent.data.metadata.created_at, record.created_at);
  const forged = await client.callTool({ name: 'tormie_notes_read', arguments: { id: record.id, version: 1, source_hash: 'forged' } });
  assert.equal(forged.isError, true);
  const read = await client.callTool({ name: 'tormie_notes_read', arguments: { requests: [{ ...search.structuredContent.data.items[0].ref, length: 20000 }] } });
  assert.notEqual(read.isError, true);
  assert.ok(read.structuredContent.data.items[0].metadata.created_at);
  assert.ok(Buffer.byteLength(JSON.stringify(read.structuredContent.data)) > 4000);
  assert.ok(Buffer.byteLength(JSON.stringify(read)) <= 32768);
  assert.ok(read.structuredContent.data.next_requests[0].offset > 0);
});

test('cloud search can follow its cursor after persisting a tool turn without a record change', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 96000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Page synthetic evidence.' }, 'paging-cloud');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='paging-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Page synthetic evidence.' }] });
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
  await runtime.accept(call('tormie_notes_search', { query: 'synthetic', limit: 1 }), '', new AbortController().signal);
  const first = runtime.state.requests[0].result;
  assert.ok(first.next_cursor);
  await runtime.accept(call('tormie_notes_search', { query: 'synthetic', limit: 1, cursor: first.next_cursor }), '', new AbortController().signal);
  assert.equal(runtime.state.requests[1].status, 'complete');
  const second = runtime.state.requests[1].result;
  assert.notEqual(first.items[0].ref.record_id, second.items[0].ref.record_id);
  assert.equal(second.next_cursor, null);
});

test('card search pages give the model short handles and resolve them inside the run', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 96000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Read synthetic pages.' }, 'paging-handles');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='paging-handles-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Read synthetic pages.' }] });
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
  await runtime.accept(call('tormie_notes_search', { query: 'Synthetic', limit: 1 }), '', new AbortController().signal);
  const first = runtime.state.requests[0].result;
  assert.equal(first.next_cursor, 'page_1');
  const raw = runtime.state.card_cursors.handles.page_1;
  assert.ok(raw.length > 200);
  const turns = JSON.stringify(runtime.state.turns);
  assert.equal(turns.includes(raw), false);
  const toolTurn = runtime.state.turns.findLast(turn => turn.role === 'tool');
  assert.equal(JSON.parse(toolTurn.content).result.next_cursor, 'page_1');
  assert.equal(JSON.stringify(publicToolRequests(runtime.input)).includes(raw), false);
  await runtime.accept(call('tormie_notes_search', { query: 'Synthetic', limit: 1, cursor: first.next_cursor }), '', new AbortController().signal);
  const second = runtime.state.requests[1];
  assert.equal(second.status, 'complete');
  assert.equal(second.arguments.cursor, 'page_1', 'the ledger keeps the model-facing handle, not the raw cursor');
  assert.equal(second.result.next_cursor, null);
  assert.notEqual(first.items[0].ref.record_id, second.result.items[0].ref.record_id);
  assert.equal(JSON.stringify(publicToolRequests(runtime.input)).includes(raw), false);
  assert.equal(JSON.stringify(runtime.state.turns).includes(raw), false);
});

test('stale card cursors return corrective guidance to the model', async t => {
  const f = fixture(t); grant(f, { scope: { kind: 'library' } });
  const session = f.store.issueSession(f.user.id), service = new RunService({ store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards, config: { ai: { enabled: false, input_budget: 96000 } } });
  const message = f.store.createMessage(f.user.id, { text: 'Read synthetic pages.' }, 'paging-stale');
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease='paging-stale-lease' WHERE id=?").run(run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Read synthetic pages.' }] });
  await runtime.accept(call('search_tools', { query: 'notes search' }), '', new AbortController().signal);
  await runtime.accept(call('tormie_notes_search', { query: 'Synthetic', limit: 1 }), '', new AbortController().signal);
  const handle = runtime.state.requests[0].result.next_cursor;
  assert.equal(handle, 'page_1');
  await runtime.accept(call('tormie_notes_search', { query: 'Agent', limit: 1, cursor: handle }), '', new AbortController().signal);
  const stale = runtime.state.requests[1];
  assert.equal(stale.status, 'failed');
  assert.equal(stale.result.error.code, 'invalid_card_cursor');
  assert.match(stale.result.error.message, /cursor does not match/);
  assert.match(stale.result.error.hint, /omit cursor/i);
  assert.match(runtime.state.turns.at(-1).content, /omit cursor/i);
});

test('Agent word tools discover independent intents, preserve selected scope and fail closed on revocation',async t=>{
  const f=fixture(t);
  const tools=['tormie_notes_words','tormie_notes_word_cards','tormie_notes_word_links','tormie_notes_read'];
  grant(f,{tools});
  const user=f.user.id, frozen=f.cards.snapshot(user);
  for(const [i,intent] of ['笔记词频','哪些笔记提到了这个词','关联笔记'].entries()){
    assert.equal(f.cards.searchTools(user,'tormie',intent,1,frozen)[0]?.name,tools[i]);
  }
  const invoke=(name,args)=>f.cards.invokeTool({user,name,arguments:args,frozen});
  assert.equal((await invoke(tools[0],{term:'synthetic'})).stats.notes,1);
  const candidates=await invoke(tools[1],{term:'synthetic'});
  assert.equal(candidates.total,1);
  assert.equal((await invoke(tools[3],candidates.items[0].read_args)).text,f.record.text);
  f.cards.validateEvidence(user,'tormie',frozen,candidates);
  assert.equal((await invoke(tools[2],{query:'approval'})).total,1);
  const pending=invoke(tools[0],{term:'agent'});
  grant(f,{tools:[]});
  await assert.rejects(pending,e=>['card_tool_denied','tool_permission_changed'].includes(e.code));
});

test('Related notes uses the same earlier shared words as the Agent without starting a run',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-word-related-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}),startBackgroundWork:false});
  const http=createServer(app.handle);
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>http.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
  const user=app.store.createUser('synthetic-words@example.invalid','synthetic-password').id;
  const add=(text,month)=>app.store.createRecord(user,{text,captured_at:'2026-0'+month+'-01T00:00:00Z'},'word-'+month);
  const earlier=add('误刷。花园',1);
  const seed=add('误刷。旅行',2);
  add('误刷。散步',3);
  const token=app.store.issueSession(user).token;
  const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/v1/records/'+seed.id+'/related?version=1&coordinate=original_text',{headers:{Authorization:'Bearer '+token}});
  assert.equal(response.status,200);
  const {items}=await response.json();
  assert.equal(items[0].ref.record_id,earlier.id);
  assert.ok(items[0].matched_terms.includes('误刷'));
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
});

test('Main, card and search prioritize different tools but can reach every granted Notes operation',async t=>{
  const f=fixture(t),user=f.user.id;
  grant(f,{tools:CARD_TOOL_NAMES,allow_collection_save:true,scope:{kind:'library'}});
  const service=new RunService({store:f.store,agents:f.agents,connections:{searchTools:async()=>[]},cardTools:f.cards,
    config:{ai:{enabled:false,input_budget:96000,tool_namespaces:true}}});
  const message=f.store.createMessage(user,{text:'Consider this fragment.'},'catalog');
  const id=service.insert(user,{kind:'conversation',message_id:message.id,tools_authorized:true,include_space:true,
    space_sources_authorized:true,tool_session_hash:sha(f.store.issueSession(user).token)}).id;
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(id);
  const row=service.owned(user,id);
  for(const scene of ['chat','card','search']){
    const input=JSON.parse(row.input);
    if(scene==='card')input.card_reflection='start';
    if(scene==='search')Object.assign(input,{note_research:true,interactive_search:true});
    const runtime=new RunTools(service,row,input);
    const wire=runtime.prepareDshTools().map(t=>t.name);
    for(const name of ['search_tools','tormie_call_tool','tormie_notes_search','tormie_notes_read','tormie_notes_stats'])assert.ok(wire.includes(name),name);
    assert.equal(wire.includes('tormie_notes_related'),scene!=='chat');
    assert.equal(wire.includes('tormie_notes_on_date'),scene==='search');
    assert.ok(!wire.includes('tormie_notes_compare_versions') && !wire.includes('web_search'));
    runtime.checkBudget({messages:[{role:'user',content:message.text}]});
    const invoke=(name,args)=>runtime.invokeDshTool(name,args,new AbortController().signal);
    const discovered=[];
    for(const namespace of ['notes','analysis']){
      let offset=0;
      do{
        const page=await invoke('search_tools',{namespace,offset,limit:2});
        discovered.push(...page.tools.map(t=>t.name));
        offset=page.next_offset;
      }while(offset!==undefined);
    }
    assert.deepEqual(discovered.sort(),[...CARD_TOOL_NAMES].sort());
    const memory=await invoke('search_tools',{query:'tormie_memory_search'});
    assert.equal(memory.tools[0].name,'tormie_memory_search');
    const versions=await invoke('search_tools',{namespace:'notes',query:'比较版本',limit:1});
    assert.equal(versions.tools[0].name,'tormie_notes_compare_versions');
    const schema=await invoke('tormie_call_tool',{name:'tormie_notes_compare_versions',inspect_only:true});
    assert.deepEqual(versions.tools[0].parameters,schema.tool.parameters);
    assert.equal(runtime.state.requests.length,0);
  }
});

test('legacy discovery keeps core and newest schemas under pressure and can reopen older ones',async t=>{
  const f=fixture(t),user=f.user.id;
  grant(f,{tools:CARD_TOOL_NAMES,scope:{kind:'library'}});
  const config={ai:{enabled:false,input_budget:96000}};
  const service=new RunService({store:f.store,agents:f.agents,connections:{searchTools:async()=>[]},cardTools:f.cards,config});
  const message=f.store.createMessage(user,{text:'Inspect my notes.'},'legacy-pages');
  const id=service.insert(user,{kind:'conversation',message_id:message.id,tools_authorized:true,
    tool_session_hash:sha(f.store.issueSession(user).token)}).id;
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(id);
  const row=service.owned(user,id),runtime=new RunTools(service,row,JSON.parse(row.input));
  runtime.prepareCatalog();
  const context={messages:[{role:'user',content:message.text}]};
  runtime.checkBudget(context);
  const find=query=>runtime.accept([{id:randomUUID(),type:'function',function:{
    name:'search_tools',arguments:JSON.stringify({query,limit:1})}}],'',new AbortController().signal);
  const first='tormie_notes_compare_versions',second='tormie_notes_related';
  await find(first);
  await find(second);
  const metrics={};
  runtime.checkBudget(context,metrics);
  config.ai.input_budget=metrics.context_input_bytes-1;
  const names=()=>runtime.checkBudget(context).tools.map(t=>t.function.name);
  assert.ok(names().includes('tormie_notes_read') && names().includes(second) && !names().includes(first));
  await find(first);
  assert.ok(names().includes(first));
  assert.equal(runtime.state.requests.length,0);
});

test('cloud Agent can discover and compose word counts, earlier notes, matching cards and exact reads',async t=>{
  const f=fixture(t);
  const tools=['tormie_notes_words','tormie_notes_word_cards','tormie_notes_word_links','tormie_notes_read'];
  grant(f,{tools,scope:{kind:'library'}});
  const session=f.store.issueSession(f.user.id);
  const service=new RunService({store:f.store,agents:f.agents,connections:{searchTools:async()=>[]},cardTools:f.cards,
    config:{ai:{enabled:false,input_budget:96000}}});
  const message=f.store.createMessage(f.user.id,{text:'Which notes mention approval?'},'word-message');
  const run=service.insert(f.user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
  f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(run.id);
  const row=service.owned(f.user.id,run.id),runtime=new RunTools(service,row,JSON.parse(row.input));
  const direct=new RunTools(service,row,JSON.parse(row.input)).prepareDshTools().map(tool=>tool.name);
  for(const name of tools)assert.ok(direct.includes(name));
  assert.ok(!direct.includes('tormie_notes_search'));
  runtime.checkBudget({messages:[{role:'user',content:message.text}]});
  const call=async(name,args)=>{
    await runtime.accept([{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}],'',new AbortController().signal);
    return runtime.state.requests.at(-1)?.result;
  };
  await call('search_tools',{query:'tormie notes'});
  for(const name of tools)assert.ok(runtime.definitions().some(tool=>tool.function.name===name));
  assert.equal((await call(tools[0],{term:'approval'})).stats.notes,1);
  const {items}=await call(tools[1],{term:'approval'});
  assert.equal((await call(tools[2],{seed:items[0].ref})).total,0);
  assert.equal((await call(tools[3],items[0].read_args)).text,f.record.text);
});
