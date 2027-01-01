import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createPublicMcp} from '../../packages/public-cli/mcp.mjs';
import {withLocalTimeZone} from '../../packages/mcp/knowledge-tools.mjs';
import {localTimeZone} from '../../apps/web/retrieval-time.mjs';

const id = '616691e2-aa7b-46b4-9f23-49a02920c317';
const other = '73938b68-7ac2-40af-b95f-da8c4c2efb7f';
const env = {TORMIE_TOKEN: 'tmk_' + 'x'.repeat(43), TORMIE_EXPECTED_USER_ID: id};
const caps = {card_tools: true, shared_library: true, agent_space: true, external_note_actions: true,
  library_pages: true, exact_record_versions: true, library_collections: true, agent_markdown_workspace: true};
const grant = ['records:read', 'library:read', 'space:read', 'pages:read', 'records:write', 'library:write', 'pages:write', 'notes:propose'];

async function connect(t, requested, scopes = grant, extraCaps = {}) {
  const calls = [];
  const state = {user: {id}, token: {kind: 'api', scopes}, flags: {...caps, ...extraCaps}, result: {}};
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
      return Response.json(typeof state.result === 'function' ? state.result(target) : state.result);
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

test('Memory search falls back to shared local concepts only when direct matching misses', async t => {
  const {state, call} = await connect(t, ['space:read', 'records:read']);
  const base = {enabled: true, source_available: true};
  state.result = {space: {version: 3, memory: [
    {...base, id: 'budget', title: '伦敦搬家', text: '整理房租、预算和押金清单。'},
    {...base, id: 'other', title: '猫咪', text: '预约宠物疫苗。'},
  ]}};
  const concept = (await call('tormie_memory_search', {query: 'budgeting'})).structuredContent;
  assert.deepEqual(concept.items.map(item => item.id), ['budget']);
  assert.equal(concept.items[0].preview, '整理房租、预算和押金清单。');
  assert.deepEqual(concept.items[0].range_codepoints, [0, 13]);
  assert.equal((await call('tormie_memory_search', {query: 'budgeting coffee'})).structuredContent.total, 0);
  const direct = (await call('tormie_memory_search', {query: '预算'})).structuredContent;
  assert.deepEqual(direct.items.map(item => item.id), ['budget']);
});

test('MCP retrieval tools attach the local IANA timezone only when the caller omitted one', async t => {
  const zone = localTimeZone();
  assert.deepEqual(withLocalTimeZone('tormie_notes_search', {query: '昨天 预算'}), {query: '昨天 预算', filters: {timezone: zone}});
  assert.deepEqual(withLocalTimeZone('tormie_notes_search', {query: '昨天', filters: {tags: ['#a']}}), {query: '昨天', filters: {tags: ['#a'], timezone: zone}});
  const explicit = {query: '昨天', filters: {timezone: 'Asia/Tokyo'}};
  assert.equal(withLocalTimeZone('tormie_notes_search', explicit), explicit);
  assert.deepEqual(withLocalTimeZone('tormie_conversations_search', {query: '昨天'}), {query: '昨天', timezone: zone});
  assert.deepEqual(withLocalTimeZone('tormie_library_recall', {question: '昨天'}), {question: '昨天', timezone: zone});
  assert.deepEqual(withLocalTimeZone('tormie_notes_on_date', {date: '2026-12-25'}), {date: '2026-12-25', timezone: zone});
  const {state, call, calls} = await connect(t, ['records:read'], grant);
  state.result = {result: {items: []}};
  await call('tormie_notes_search', {query: '昨天 预算'});
  assert.deepEqual(calls.at(-1).body.arguments.filters, {timezone: zone});
});

test('Memory search delegates People alias matching to a supporting service without exposing its directory', async t => {
  const {state, call, calls} = await connect(t, ['space:read', 'records:read'], grant, {memory_search_aliases: true});
  const base = {enabled: true, source_available: true};
  state.result = target => target.pathname.endsWith('/space/memory/search')
    ? {matched_ids: ['person']}
    : {space: {version: 4, memory: [
      {...base, id: 'person', title: '朋友', text: '林知秋喜欢桂花茶。'},
      {...base, id: 'other', title: '猫咪', text: '预约宠物疫苗。'},
    ]}};
  const found = (await call('tormie_memory_search', {query: '小秋'})).structuredContent;
  assert.deepEqual(found.items.map(item => item.id), ['person']);
  const search = calls.find(item => item.path.endsWith('/agents/tormie/space/memory/search'));
  assert.deepEqual(search.body, {query: '小秋'});
  assert.equal(found.total, 1);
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

test('100 workspace proposal receipts remain reachable as bounded pages in both MCP distributions', async t => {
  const {createTormieMcp} = await import('../../packages/mcp/index.mjs');
  const scopes = ['agent-workspace:propose'];
  const receipts = Array.from({length: 100}, (_, index) => ({
    id: '367b8328-bbe2-492a-b718-' + String(index).padStart(12, '0'), status: 'approved', version: 2, revision: 100 - index,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:10:00.000Z',
  }));
  const host = await connect(t, scopes, scopes);
  host.state.result = {proposals: receipts};
  let reads = 0;
  const server = await createTormieMcp({requestedScopes: scopes, client: {
    token: env.TORMIE_TOKEN, session: async () => ({user: {id}, token: {kind: 'api', scopes}}),
    config: async () => ({capabilities: caps}),
    agentWorkspaceProposals: async agent => { assert.equal(agent, 'tormie'); reads++; return {proposals: receipts}; },
  }});
  const client = new Client({name: 'synthetic-proposals', version: '1'});
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(left), client.connect(right)]);
  const name = 'tormie_agent_workspace_proposals';
  for (const api of [host, {tools: async () => (await client.listTools()).tools,
    call: (name, args) => client.callTool({name, arguments: args})}]) {
    const tools = await api.tools();
    const seen = [];
    let offset = 0, pages = 0;
    do {
      const response = await api.call(name, offset ? {offset} : {});
      assert.ok(!response.isError);
      assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
      const page = response.structuredContent.data ?? response.structuredContent;
      assert.equal(page.total_proposals, receipts.length);
      assert.equal(page.offset, seen.length);
      assert.ok(page.proposals.length > 0 && page.proposals.length < 100);
      seen.push(...page.proposals);
      offset = page.next_offset;
      if (offset !== null) assert.equal(offset, seen.length);
      assert.ok(++pages <= 100);
    } while (offset !== null);
    assert.deepEqual(seen, receipts);
    assert.equal(api === host ? host.calls.length : reads, pages);
    const {properties} = tools.find(tool => tool.name === name).inputSchema;
    assert.equal(properties.offset.minimum, 0);
    assert.equal(properties.limit.maximum, 100);
    const result = await api.call(name, {offset: 3, limit: 2});
    const small = result.structuredContent.data ?? result.structuredContent;
    assert.deepEqual(small.proposals, receipts.slice(3, 5));
    assert.equal(small.next_offset, 5);
  }
});

test('workspace file listings shrink actual service pages and preserve revision-bound continuations', async t => {
  const scopes = ['agent-workspace:read'];
  const {state, tools, call} = await connect(t, scopes, scopes);
  const name = 'tormie_agent_workspace_files';
  assert.ok((await tools()).find(tool => tool.name === name).inputSchema.properties.limit);
  const files = Array.from({length: 35}, (_, index) => ({
    path: 'memory/' + '合成'.repeat(110) + index + '.md', revision: 3, bytes: 2, hash: 'f'.repeat(64),
  }));
  const limits = [];
  state.result = target => {
    const offset = Number(target.searchParams.get('offset'));
    const limit = Number(target.searchParams.get('limit'));
    if (offset) assert.equal(target.searchParams.get('revision'), '3');
    limits.push(limit);
    return {revision: 3, files: files.slice(offset, offset + limit), next_offset: offset + limit < files.length ? offset + limit : null};
  };
  const seen = [];
  let args = {};
  do {
    const response = await call(name, args);
    assert.equal(response.isError, undefined);
    assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
    const page = response.structuredContent;
    assert.ok(page.files.length);
    seen.push(...page.files);
    args = {offset: page.next_offset, revision: page.revision};
    if (args.offset !== null) assert.equal(args.offset, seen.length);
  } while (args.offset !== null);
  assert.deepEqual(limits.slice(0, 2), [24, 12]);
  assert.deepEqual(seen, files);
});

test('oversized workspace context pages authorized evidence without changing instructions or data', async t => {
  const scopes = ['agent-workspace:read'];
  const {state, tools, call, calls} = await connect(t, scopes, scopes);
  const name = 'tormie_agent_workspace_context';
  assert.equal((await tools()).find(tool => tool.name === name).inputSchema.properties.cursor.type, 'string');
  const ref = {record_id: id, version: 1, coordinate: 'original_text', source_hash: 'f'.repeat(64), kind: 'text'};
  const refs = Array.from({length: 100}, (_, index) => ({
    ...ref, version: index + 1, quote: index < 4 ? '合'.repeat(1320) + index : '',
  }));
  state.result = {revision: 7, instructions: 'Approved guidance', data: 'Synthetic quoted memory',
    manifest: {grant: other, source_refs: refs}};
  const seen = [];
  let cursor, first, pages = 0;
  do {
    const response = await call(name, cursor ? {cursor} : {});
    assert.equal(response.isError, undefined);
    assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
    const page = response.structuredContent;
    assert.equal(page.instructions, state.result.instructions);
    assert.equal(page.data, state.result.data);
    assert.equal(page.source_offset, seen.length);
    assert.equal(page.total_source_refs, refs.length);
    assert.ok(page.manifest.source_refs.length > 0);
    seen.push(...page.manifest.source_refs);
    cursor = page.next_cursor;
    if (!pages) first = cursor;
    assert.ok(++pages <= refs.length);
  } while (cursor !== null);
  assert.ok(pages > 1);
  assert.equal(calls.length, pages);
  assert.deepEqual(seen, refs);
  // A source may become unavailable without a change to the workspace revision.
  state.result.manifest.source_refs = [ref];
  assert.equal((await call(name, {cursor: first})).structuredContent.code, 'cursor_stale');
  assert.deepEqual((await call(name)).structuredContent, state.result);
});

test('a single oversized escaped quote retains its exact coordinates and reports the omission', async t => {
  const scopes = ['agent-workspace:read'];
  const {state, call} = await connect(t, scopes, scopes);
  const ref = {record_id: id, version: 3, coordinate: 'derived_transcript', source_hash: 'f'.repeat(64)};
  const quote = ('"'.repeat(95) + '😀').repeat(40);
  state.result = {revision: 7, instructions: 'A'.repeat(2400), data: 'B'.repeat(3000),
    manifest: {source_refs: [{...ref, quote}, {...ref, version: 4, quote: 'short'}]}};
  const name = 'tormie_agent_workspace_context';
  const response = await call(name);
  assert.equal(response.isError, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 32768);
  const page = response.structuredContent;
  assert.equal(page.instructions, state.result.instructions);
  assert.equal(page.data, state.result.data);
  assert.deepEqual(page.manifest.source_refs, [{...ref, quote_omitted: true}]);
  assert.match(page.next_action, /owner/i);
  const last = (await call(name, {cursor: page.next_cursor})).structuredContent;
  assert.deepEqual(last.manifest.source_refs, state.result.manifest.source_refs.slice(1));
  assert.equal(last.next_cursor, null);
});
