import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createPublicMcp} from '../../packages/public-cli/mcp.mjs';

const id = '616691e2-aa7b-46b4-9f23-49a02920c317';
const other = '73938b68-7ac2-40af-b95f-da8c4c2efb7f';
const env = {TORMIE_TOKEN: 'tmk_' + 'x'.repeat(43), TORMIE_EXPECTED_USER_ID: id};
const caps = {card_tools: true, shared_library: true, agent_space: true, external_note_actions: true,
  library_pages: true, exact_record_versions: true, library_collections: true, agent_markdown_workspace: true};
const grant = ['records:read', 'library:read', 'space:read', 'pages:read', 'records:write', 'library:write', 'pages:write', 'notes:propose'];

async function connect(t, requested, scopes = grant) {
  const calls = [];
  const state = {user: {id}, token: {kind: 'api', scopes}, flags: {...caps}, result: {}};
  const server = await createPublicMcp({
    env: {...env, TORMIE_MCP_SCOPES: requested.join(',')},
    fetchImpl: async (url, request) => {
      const target = new URL(url);
      assert.equal(target.origin, 'https://api.tormie.com');
      assert.equal(request.headers['X-Tormie-User-ID'], id);
      assert.equal(request.redirect, 'error');
      if (target.pathname.endsWith('/auth/session')) return Response.json({user: state.user, token: state.token});
      if (target.pathname.endsWith('/config')) return Response.json({capabilities: state.flags});
      calls.push({path: target.pathname, body: request.body && JSON.parse(request.body), key: request.headers['Idempotency-Key']});
      if (state.fail) throw new Error('synthetic private error');
      return Response.json(state.result);
    },
  });
  const client = new Client({name: 'synthetic-grants', version: '1'});
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(left), client.connect(right)]);
  return {state, calls, tools: async () => (await client.listTools()).tools, call: (name, args = {}) => client.callTool({name, arguments: args})};
}

test('public scope requests are explicit and cannot reinterpret a dedicated knowledge-only token', async () => {
  for (const scopes of ['', '*', 'records:read,unknown', 'knowledge:read,records:read']) {
    await assert.rejects(createPublicMcp({env: {...env, TORMIE_MCP_SCOPES: scopes},
      fetchImpl: () => assert.fail('Reject invalid host scope lists offline')}), {code: 'unsupported_scope'});
  }
  await assert.rejects(createPublicMcp({env: {...env, TORMIE_MCP_SCOPES: 'records:read'},
    fetchImpl: async () => Response.json({user: {id}, token: {kind: 'api', scopes: ['knowledge:read']}})}),
    {code: 'scoped_grant_required'});
});

test('read host ceilings, token ceilings and service availability are intersected and rechecked', async t => {
  const {state, tools, call, calls} = await connect(t, ['records:read', 'library:read', 'pages:read']);
  const initial = await tools();
  assert.ok(initial.some(item => item.name === 'tormie_page_list'));
  assert.ok(initial.every(item => item.annotations.readOnlyHint));
  assert.ok(!initial.some(item => item.name.includes('memory') || item.name === 'tormie_eval'));
  state.flags.library_pages = false;
  assert.equal((await call('tormie_page_list')).structuredContent.code, 'scope_denied');
  assert.ok(!(await tools()).some(item => item.name.startsWith('tormie_page_')));
  state.flags.library_pages = true;
  state.token.scopes = ['records:read'];
  const status = (await call('tormie_workspace_status')).structuredContent;
  assert.deepEqual(status.effective_scopes, ['records:read']);
  assert.ok(status.actions.every(action => !action.requires_user_authorization && !action.tool.includes('library')));
  assert.ok(!(await tools()).some(item => item.name.startsWith('tormie_library_')));
  state.user = {id: other};
  assert.equal((await call('tormie_notes_search', {query: 'Synthetic'})).structuredContent.code, 'workspace_mismatch');
  assert.equal(calls.length, 0);
  const limited = await connect(t, grant, ['records:read']);
  limited.state.token.scopes = grant;
  await limited.call('tormie_workspace_status');
  assert.ok((await limited.tools()).every(item => item.annotations.readOnlyHint));
});

test('recipient workspace tokens stay isolated, including mixed grants', async t => {
  const scopes = [...grant, 'agent-workspace:read', 'agent-workspace:propose'];
  const {state, tools, call, calls} = await connect(t, scopes, scopes);
  assert.deepEqual((await tools()).map(item => item.name).sort(), [
    'tormie_agent_workspace_context', 'tormie_agent_workspace_files', 'tormie_agent_workspace_proposals',
    'tormie_agent_workspace_propose', 'tormie_workspace_status',
  ]);
  const status = (await call('tormie_workspace_status')).structuredContent;
  assert.equal(status.workspace_only_credential, true);
  assert.deepEqual(status.effective_scopes, ['agent-workspace:read', 'agent-workspace:propose']);
  state.result = {proposal: {id: other, status: 'pending'}};
  const input = {changes: [{op: 'create', path: 'notes/test.md', content: 'Synthetic'}],
    base_revision: 2, rationale: 'Synthetic test', idempotency_key: 'proposal-1'};
  assert.equal((await call('tormie_agent_workspace_propose', input)).isError, true);
  assert.equal(calls.length, 0);
  const proposed = await call('tormie_agent_workspace_propose', {...input, approved: true});
  assert.equal(proposed.structuredContent.proposal.status, 'pending');
  assert.equal(calls[0].path, '/api/v1/agents/tormie/workspace/proposals');
  assert.equal(calls[0].body.approved, undefined);
  assert.equal(calls[0].key, 'proposal-1');
});

test('scoped writes require per-operation approval and a retry key, without accepting model or file arguments', async t => {
  const {tools, state, calls, call} = await connect(t, grant);
  const list = await tools();
  assert.ok(!list.some(tool => tool.name === 'tormie_eval' || tool.name === 'tormie_library_capture' || tool.name.includes('download')));
  for (const action of list.filter(tool => !tool.annotations.readOnlyHint)) {
    assert.ok(action.inputSchema.required.includes('idempotency_key'), action.name);
    assert.ok(action.inputSchema.required.includes('approved'), action.name);
  }
  const payload = {text: 'Synthetic', approved: true, idempotency_key: 'note-1'};
  for (const patch of [{approved: false}, {idempotency_key: ''}, {request_ai: true}, {file: 'synthetic.txt'}]) {
    assert.equal((await call('tormie_notes_create', {...payload, ...patch})).isError, true);
  }
  assert.equal(calls.length, 0);
  state.fail = true;
  const lost = await call('tormie_notes_create', payload);
  assert.equal(lost.structuredContent.write_outcome, 'unknown');
  assert.match(lost.structuredContent.retry, /same input/);
  assert.doesNotMatch(JSON.stringify(lost), /synthetic private error|tmk_/);
  assert.equal(calls[0].key, 'note-1');
  assert.equal(calls[0].body.approved, undefined);
  assert.equal(calls[0].body.request_ai, undefined);
});

test('Memory uses CLI-compatible revisions and cursors, hides disabled or unavailable sources and preserves Unicode', async t => {
  const {state, call} = await connect(t, ['space:read', 'records:read']);
  const ref = {record_id: id, version: 2, coordinate: 'original_text', source_hash: 'f'.repeat(64)};
  const item = {id: 'synthetic', title: 'ＡＢＣ', enabled: true, source_available: true, text: '😀合成记忆',
    sources: [{...ref, quote: 'private quote'}]};
  state.result = {space: {version: 2, instructions: 'private instructions',
    memory: [item, {...item, id: 'another'}, {...item, id: 'disabled', enabled: false},
      {...item, id: 'missing', source_available: false}]}};
  const list = (await call('tormie_memory_search', {query: 'abc', limit: 1})).structuredContent;
  assert.equal(list.layer, 'curated_memory');
  assert.equal(list.total, 2);
  assert.equal(list.omitted_unavailable, 2);
  assert.equal(list.items[0].revision, createHash('sha256').update(JSON.stringify([item.id, item.title, item.text, item.sources])).digest('hex'));
  assert.deepEqual(list.items[0].sources, [ref]);
  assert.doesNotMatch(JSON.stringify(list), /private|missing|disabled/);
  const second = await call('tormie_memory_search', {query: 'abc', cursor: list.next_cursor});
  assert.equal(second.structuredContent.items[0].id, 'another');
  const read = (await call('tormie_memory_read', {...list.items[0].read_args, length: 1})).structuredContent;
  assert.equal(read.text, '😀');
  assert.equal(read.next_offset, 1);
  assert.deepEqual(read.sources, [ref]);
  item.text = 'Changed';
  assert.equal((await call('tormie_memory_read', list.items[0].read_args)).structuredContent.code, 'memory_revision_changed');
  assert.equal((await call('tormie_memory_search', {query: 'abc', cursor: list.next_cursor})).structuredContent.code, 'cursor_stale');
});

test('attachment inventory pins a note version and returns only projected metadata', async t => {
  const {state, call, calls} = await connect(t, ['records:read']);
  state.result = {record: {id, version: 3, text: 'private note',
    assets: [{id: other, filename: 'synthetic.txt', size_bytes: 42, path: 'private path', url: 'private URL'}, id]}};
  const args = {record_id: id, version: 3, limit: 1};
  const first = await call('tormie_attachments_list', args);
  assert.deepEqual(first.structuredContent.attachments, [{id: other, filename: 'synthetic.txt', size_bytes: 42}]);
  assert.doesNotMatch(JSON.stringify(first), /private/);
  assert.equal(calls[0].path, '/api/v1/records/' + id + '/versions/3');
  const second = await call('tormie_attachments_list', {...args, offset: first.structuredContent.next_offset});
  assert.deepEqual(second.structuredContent.attachments, [{id}]);
  assert.equal(second.structuredContent.next_offset, null);
  const absent = await call('tormie_attachments_list', {...args, version: 2});
  assert.equal(absent.structuredContent.code, 'source_identity_mismatch');
  state.result = {result: {items: ['a'.repeat(64 * 1024)]}};
  assert.equal((await call('tormie_notes_search')).structuredContent.code, 'output_budget_exceeded');
});

test('long multilingual Memory pages and chunks preserve exact continuation under the MCP byte cap', async t => {
  const {state, call} = await connect(t, ['space:read', 'records:read']);
  const text = '🦦'.repeat(3400) + 'marker' + '🌿'.repeat(2400);
  state.result = {space: {version: 5, memory: Array.from({length: 20}, (_, index) =>
    ({id: String(index), title: 'Synthetic', text, enabled: true, source_available: true}))}};
  const args = {query: 'marker', limit: 20};
  const items = [];
  do {
    const response = await call('tormie_memory_search', args);
    assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
    const page = response.structuredContent;
    assert.ok(page.items.length > 0 && page.items.length < 20);
    items.push(...page.items);
    args.cursor = page.next_cursor;
  } while (args.cursor);
  assert.deepEqual(items.map(item => item.id), state.result.space.memory.map(item => item.id));
  assert.match(items[0].preview, /marker/);
  assert.equal(items[0].preview, Array.from(text).slice(...items[0].range_codepoints).join(''));
  let combined = '', offset = 0;
  do {
    const response = await call('tormie_memory_read', {...items[0].read_args, offset, length: 6000});
    assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
    const chunk = response.structuredContent;
    assert.ok(chunk.text.length > 0);
    combined += chunk.text;
    offset = chunk.next_offset;
  } while (offset !== null);
  assert.equal(combined, text);
});
