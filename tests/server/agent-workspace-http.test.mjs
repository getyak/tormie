import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';
import { ApiError, TormieClient } from '../../packages/cli/client.mjs';
import { invokeCodex, runWorkspaceTurn } from '../../scripts/tormie-workspace-codex.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const prefix = '/agents/tormie/workspace';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-workspace-http-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const owner = app.store.createUser('workspace-owner@example.invalid', randomUUID()).id;
  const other = app.store.createUser('workspace-peer@example.invalid', randomUUID()).id;
  const session = app.store.issueSession(owner).token;
  const request = async (path, { token = session, user = owner, method = 'GET', body, key = randomUUID() } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'X-Tormie-User-ID': user, 'Idempotency-Key': key,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, ...(await response.json()) };
  };
  return { app, request, owner, other, directory, sessionHash: app.store.authenticate(session).hash, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('a recipient reads only authorized workspace files and cannot approve its own change', async t => {
  const { app, request, owner, other } = await fixture(t);
  const start = await request(prefix);
  assert.equal(start.status, 200);
  const source = start.workspace.files.find(file => file.path === 'SOUL.md');
  const privateProfile = start.workspace.files.find(file => file.path === 'USER.md');
  const edited = await request(prefix, { method: 'PATCH', body: { expected_revision: start.workspace.revision, changes: [
    { op: 'replace', path: source.path, base_hash: source.hash, content: 'Synthetic tone one' },
    { op: 'replace', path: privateProfile.path, base_hash: privateProfile.hash, content: 'Synthetic private detail' }
  ] } });
  assert.equal(edited.status, 200);
  const key = randomUUID();
  const body = { name: 'Synthetic recipient', read_paths: ['SOUL.md'], propose_paths: ['SOUL.md'], allow_sources: false };
  const issued = await request(prefix + '/grants', { method: 'POST', body, key });
  assert.equal(issued.status, 201);
  assert.match(issued.token, /^tmk_/);
  const replay = await request(prefix + '/grants', { method: 'POST', body, key });
  assert.equal(replay.status, 409);
  assert.equal(replay.token, undefined);
  const { token, grant } = issued;
  const context = await request(prefix + '/context', { token });
  assert.equal(context.status, 200);
  assert.match(JSON.stringify(context), /Synthetic tone one/);
  assert.doesNotMatch(JSON.stringify(context), /Synthetic private detail/);
  assert.equal((await request(prefix + '/files?path=USER.md', { token })).status, 404);
  assert.equal((await request(prefix + '/export', { token })).status, 403);
  const custom = app.agents.create(owner, { name: 'Another synthetic Agent' }, randomUUID());
  assert.equal((await request(`/agents/${custom.id}/workspace/context`, { token })).status, 404);
  const legacy = app.store.issueSession(owner, { kind: 'api', scopes: ['space:read'] }).token;
  assert.equal((await request(prefix + '/context', { token: legacy })).status, 403);
  const otherToken = app.store.issueSession(other).token;
  assert.equal((await request(`/agents/${custom.id}/workspace`, { token: otherToken, user: other })).status, 404);

  const current = edited.workspace.files.find(file => file.path === 'SOUL.md');
  const submitted = await request(prefix + '/proposals', { token, method: 'POST', body: {
    base_revision: edited.workspace.revision, rationale: 'A synthetic revision', changes: [{ op: 'replace', path: current.path,
      base_hash: current.hash, content: 'Synthetic tone two' }]
  } });
  assert.equal(submitted.status, 201);
  const reviewPath = prefix + '/proposals/' + submitted.proposal.id + '/review';
  const review = { action: 'approve', expected_revision: edited.workspace.revision, proposal_version: submitted.proposal.version };
  assert.equal((await request(reviewPath, { token, method: 'POST', body: review })).status, 403);
  assert.doesNotMatch(JSON.stringify(await request(prefix + '/context', { token })), /Synthetic tone two/);
  assert.equal((await request(reviewPath, { method: 'POST', body: review })).status, 200);
  assert.match(JSON.stringify(await request(prefix + '/context', { token })), /Synthetic tone two/);
  assert.equal((await request(prefix + '/grants/' + grant.id, { method: 'DELETE' })).status, 200);
  assert.equal((await request(prefix + '/context', { token })).status, 401);
});

test('standalone Codex reloads the workspace and proposes an owner-approved revision',
  { skip: process.env.TORMIE_TEST_STANDALONE_CODEX !== '1', timeout: 570_000 }, async t => {
    const { request, owner, baseUrl } = await fixture(t);
    const saveSoul = async content => {
      const { workspace } = await request(prefix);
      const file = workspace.files.find(file => file.path === 'SOUL.md');
      const result = await request(prefix, { method: 'PATCH', body: { expected_revision: workspace.revision,
        changes: [{ op: 'replace', path: file.path, base_hash: file.hash, content }] } });
      assert.equal(result.status, 200);
      return result.workspace.revision;
    };
    const firstRevision = await saveSoul('The current synthetic verification marker is NORTH_CANDLE_A.');
    const issued = await request(prefix + '/grants', { method: 'POST', body: {
      name: 'Standalone Codex acceptance', read_paths: ['SOUL.md'], propose_paths: ['SOUL.md']
    } });
    assert.equal(issued.status, 201);
    const client = new TormieClient({ baseUrl, token: issued.token, expectedUserId: owner });
    const invoke = prompt => invokeCodex(prompt, { model: process.env.TORMIE_TEST_CODEX_MODEL });
    const first = await runWorkspaceTurn({ client, invoke, request: {
      question: 'Read the current synthetic verification marker from SOUL.md. Set answer to exactly that marker without punctuation.'
    } });
    assert.equal(first.revision, firstRevision);
    assert.equal(first.answer.trim(), 'NORTH_CANDLE_A');

    const secondRevision = await saveSoul('The current synthetic verification marker is NORTH_CANDLE_B.');
    const second = await runWorkspaceTurn({ client, invoke, request: { history: first.history, proposal_path: 'SOUL.md',
      idempotency_key: randomUUID(), question: 'Set answer to exactly the current marker from SOUL.md. I request a proposal to replace the contents of SOUL.md with this single line: The current synthetic verification marker is NORTH_CANDLE_C. Include this exact line and a brief rationale in proposal.'
    } });
    assert.equal(second.revision, secondRevision);
    assert.equal(second.answer.trim(), 'NORTH_CANDLE_B');
    assert.equal(second.proposal?.status, 'pending');
    const pending = await client.agentWorkspaceContext('tormie');
    assert.equal(pending.revision, secondRevision);
    assert.doesNotMatch(pending.instructions, /NORTH_CANDLE_C/);
    const submitted = (await request(prefix + '/proposals')).proposals.find(proposal => proposal.id === second.proposal.id);
    assert.match(submitted.changes[0].content, /NORTH_CANDLE_C/);
    const apply = await request(`${prefix}/proposals/${second.proposal.id}/review`, { method: 'POST', body: {
      action: 'approve', expected_revision: secondRevision, proposal_version: second.proposal.version
    } });
    assert.equal(apply.status, 200);
    const third = await runWorkspaceTurn({ client, invoke, request: { history: second.history,
      question: 'Read the current approved verification marker from SOUL.md and set answer to exactly that marker without punctuation.' } });
    assert.equal(third.revision, apply.workspace.revision);
    assert.equal(third.answer.trim(), 'NORTH_CANDLE_C');
    assert.equal((await request(`${prefix}/grants/${issued.grant.id}`, { method: 'DELETE' })).status, 200);
    await assert.rejects(client.agentWorkspaceContext('tormie'), error => error instanceof ApiError && error.status === 401);
  });

test('proposal-only access cannot enumerate files, source data or owner proposals', async t => {
  const { request } = await fixture(t);
  const issued = await request(prefix + '/grants', { method: 'POST', body: {
    name: 'Synthetic blog writer', read_paths: [], propose_paths: ['blogs/*']
  } });
  assert.equal(issued.status, 201);
  const { token } = issued;
  assert.equal((await request(prefix + '/context', { token })).status, 403);
  assert.equal((await request(prefix + '/files', { token })).status, 403);
  const base = (await request(prefix)).workspace.revision;
  const change = { base_revision: base, rationale: 'A synthetic draft',
    changes: [{ op: 'create', path: 'SOUL.md', content: 'outside the grant' }] };
  assert.equal((await request(prefix + '/proposals', { token, method: 'POST', body: change })).status, 403);
  change.changes[0].path = 'blogs/draft.md';
  const proposal = await request(prefix + '/proposals', { token, method: 'POST', body: change });
  assert.equal(proposal.status, 201);
  assert.equal((await request(prefix + '/proposals', { token })).proposals.length, 1);
  assert.equal((await request(prefix)).workspace.files.some(file => file.path === 'blogs/draft.md'), false);
});

test('MCP advertises only the granted workspace tools and keeps drafts pending', async t => {
  const { request, owner, baseUrl } = await fixture(t);
  const initial = await request(prefix);
  const issued = await request(prefix + '/grants', { method: 'POST', body: {
    name: 'Synthetic MCP', read_paths: ['SOUL.md'], propose_paths: ['blogs/']
  } });
  assert.equal(issued.status, 201);
  const api = new TormieClient({ baseUrl, token: issued.token, expectedUserId: owner });
  const server = await createTormieMcp({ client: api, requestedScopes: ['agent-workspace:read', 'agent-workspace:propose', 'records:read'] });
  const consumer = new Client({ name: 'synthetic-workspace', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await consumer.connect(clientSide);
  t.after(async () => { await consumer.close(); await server.close(); });
  const tools = new Set((await consumer.listTools()).tools.map(tool => tool.name));
  assert.ok(tools.has('tormie_agent_workspace_context'));
  assert.ok(tools.has('tormie_agent_workspace_propose'));
  assert.equal(tools.has('tormie_notes_list'), false);
  const call = (name, args) => consumer.callTool({ name, arguments: args });
  const current = await call('tormie_agent_workspace_context', {});
  assert.equal(current.isError, undefined);
  assert.equal(current.structuredContent.data.revision, initial.workspace.revision);
  const draft = await call('tormie_agent_workspace_propose', { idempotency_key: randomUUID(), base_revision: initial.workspace.revision,
    rationale: 'Synthetic document', changes: [{ op: 'create', path: 'blogs/synthetic.md', content: 'Draft' }] });
  assert.equal(draft.structuredContent.data.proposal.status, 'pending');
  assert.equal((await request(prefix)).workspace.revision, initial.workspace.revision);
  await request(prefix + '/grants/' + issued.grant.id, { method: 'DELETE' });
  const denied = await call('tormie_agent_workspace_context', {});
  assert.equal(denied.isError, true);
});

test('a new recipient cannot retrieve deleted files from a previous workspace revision', async t => {
  const { request } = await fixture(t);
  const get = await request(prefix);
  const path = 'blogs/retired.md';
  const created = await request(prefix, { method: 'PATCH', body: { expected_revision: get.workspace.revision,
    changes: [{ op: 'create', path, content: 'Retired synthetic draft' }] } });
  const old = created.workspace.files.find(file => file.path === path);
  const deleted = await request(prefix, { method: 'PATCH', body: { expected_revision: created.workspace.revision,
    changes: [{ op: 'delete', path, base_hash: old.hash }] } });
  assert.equal(deleted.status, 200);
  const grant = await request(prefix + '/grants', { method: 'POST', body: { name: 'New recipient', read_paths: ['blogs/'] } });
  assert.equal(grant.status, 201);
  const attempt = `${prefix}/files?path=${encodeURIComponent(path)}&revision=${created.workspace.revision}`;
  assert.equal((await request(attempt, { token: grant.token })).status, 409);
  assert.equal((await request(attempt)).file.content, 'Retired synthetic draft');
});

test('journal export and external reads fail closed for a revoked inherited reply source', async t => {
  const { app, request, owner } = await fixture(t);
  const initial = (await request(prefix)).workspace;
  assert.equal((await request(prefix + '/settings', { method: 'PATCH', body: {
    expected_revision: initial.revision, auto_journal: true
  } })).status, 200);
  const source = app.store.createRecord(owner, { text: 'Synthetic inherited note' }, randomUUID());
  const [ref] = app.store.validateSources(owner, [{ record_id: source.id, version: source.version }]);
  const message = app.store.insertMessage(owner, { text: 'Synthetic derived reply' }, 'assistant');
  const run = randomUUID();
  app.store.db.prepare(`INSERT INTO runs(id,user_id,conversation_id,kind,message_id,input,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?, 'complete',?,?)`).run(run, owner, message.conversation_id, 'conversation', message.id,
    JSON.stringify({ context_sources: [ref], memory_manifest: [], capability_provenance_version: 1 }), message.created_at, message.created_at);
  const path = 'memory/2026-11-29.md';
  app.store.transaction(() => app.workspace.appendJournal(owner, 'tormie', {
    date: '2026-11-29', run_id: run, message_id: message.id, text: 'Synthetic derived journal'
  }));
  const grant = await request(prefix + '/grants', { method: 'POST', body: {
    name: 'Authorized journal recipient', read_paths: ['memory/'], allow_sources: true
  } });
  const read = () => request(`${prefix}/files?path=${encodeURIComponent(path)}`, { token: grant.token });
  const search = () => request(`${prefix}/files?query=${encodeURIComponent('derived journal')}`, { token: grant.token });
  assert.match((await read()).file.content, /Synthetic derived journal/);
  assert.deepEqual((await search()).files.map(file => file.path), [path]);
  app.store.deleteRecord(owner, source.id, {}, randomUUID());
  assert.doesNotMatch((await read()).file.content, /Synthetic derived journal/);
  assert.deepEqual((await search()).files, []);
  assert.doesNotMatch((await request(prefix + '/export')).archive.files.find(file => file.path === path).content, /Synthetic derived journal/);
});

test('legacy interactive Mac settings edit the managed Markdown without opening a device command', async t => {
  const { app, request, owner, sessionHash } = await fixture(t);
  const host = randomUUID(), local = randomUUID();
  const register = (revision, prompt) => app.agentTools.registerHost(owner, sessionHash, { host_id: host, name: 'Synthetic Mac',
    agents: [{ id: local, name: 'Device name', kind: 'codex', revision, enabled: true, ready: true, busy: false,
      settings: { schema_version: 1, prompt, model: 'Synthetic model' } }] });
  register(1, 'Initial device instructions');
  const { id: agent } = app.remoteChat.list(owner)[0];
  const base = `/agents/${agent}`;
  const enroll = await request(base + '/workspace/enroll', { method: 'POST', body: { prompt: 'Initial managed instructions' } });
  assert.equal(enroll.status, 200);
  const settings = await request(base + '/space');
  assert.equal(settings.space.prompt, 'Initial managed instructions');
  const draft = { ...settings.space, expected_version: settings.space.version,
    profile: { ...settings.space.profile, name: 'Managed name' }, prompt: 'Managed instructions' };
  const key = randomUUID();
  assert.equal((await request(base + '/space', { method: 'PUT', body: draft, key })).status, 200);
  assert.equal((await request(base + '/space', { method: 'PUT', body: draft, key })).status, 200);
  register(2, 'Later device instructions');
  const updated = await request(base + '/space');
  assert.equal(updated.space.profile.name, 'Managed name');
  assert.equal(updated.space.prompt, 'Managed instructions');
  assert.equal(app.store.db.prepare('SELECT COUNT(*) count FROM remote_agent_settings_commands').get().count, 0);
});

test('the built Rust CLI reads only approved workspace paths and creates a pending proposal',
  { skip: !process.env.TORMIE_TEST_RUST_WORKSPACE_CLI }, async t => {
    const { request, owner, directory, baseUrl } = await fixture(t);
    const issued = await request(prefix + '/grants', { method: 'POST', body: {
      name: 'Standalone Tormie CLI contract', read_paths: ['SOUL.md'], propose_paths: ['blogs/']
    } });
    assert.equal(issued.status, 201);
    const env = { TORMIE_API_URL: baseUrl, TORMIE_EXPECTED_USER_ID: owner, TORMIE_TOKEN: issued.token };
    const cli = async (...args) => JSON.parse((await promisify(execFile)(process.env.TORMIE_TEST_RUST_WORKSPACE_CLI,
      ['agent', 'workspace', ...args], { env, timeout: 10_000, maxBuffer: 65_536 })).stdout);
    const current = await cli('context');
    const listed = await cli('files');
    assert.deepEqual(listed.files.map(file => file.path), ['SOUL.md']);
    assert.equal(listed.revision, current.revision);
    assert.deepEqual((await cli('files', '--query', 'synthetic')).files, []);
    const path = join(directory, 'proposal.json');
    await writeFile(path, JSON.stringify({ base_revision: current.revision, rationale: 'A synthetic draft',
      changes: [{ op: 'create', path: 'blogs/cli.md', content: 'Unapproved CLI output' }] }), { mode: 0o600 });
    const proposed = await cli('propose', '--file', path, '--idempotency-key', randomUUID());
    assert.equal(proposed.proposal.status, 'pending');
    assert.equal((await cli('proposals')).proposals[0].id, proposed.proposal.id);
    assert.equal((await request(prefix)).workspace.files.some(file => file.path === 'blogs/cli.md'), false);
  });

test('workspace MCP pages source quotes authorized through legacy Memory and excludes them for other grants', async t => {
  const { app, request, owner, baseUrl } = await fixture(t);
  const sources = Array.from({length: 4}, (_, index) => {
    const note = app.store.createRecord(owner, {text: '合'.repeat(1320) + index}, randomUUID());
    return { record_id: note.id, version: note.version, quote: note.text };
  });
  const {space} = await request('/agent-space');
  const entry = { id: randomUUID(), title: 'Synthetic', text: 'Short synthetic memory', enabled: true, sources };
  const saved = await request('/agent-space', { method: 'PUT', body: {
    ...space, expected_version: space.version, memory: [entry]
  } });
  assert.equal(saved.status, 200);
  for (const allow_sources of [true, false]) {
    const {token} = await request(prefix + '/grants', { method: 'POST', body: {
      name: 'Synthetic recipient', read_paths: ['MEMORY.md'], propose_paths: [], allow_sources
    } });
    const api = new TormieClient({baseUrl, token, expectedUserId: owner});
    const context = await api.agentWorkspaceContext('tormie');
    const server = await createTormieMcp({client: api, requestedScopes: ['agent-workspace:read']});
    const consumer = new Client({name: 'synthetic-source-reader', version: '1'});
    const [left, right] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await consumer.close(); await server.close(); });
    await Promise.all([server.connect(left), consumer.connect(right)]);
    const read = args => consumer.callTool({name: 'tormie_agent_workspace_context', arguments: args});
    const first = (await read({})).structuredContent.data;
    if (!allow_sources) {
      assert.deepEqual(first, context);
      assert.deepEqual(first.manifest.source_refs, []);
      assert.equal(first.data, '');
      continue;
    }
    assert.deepEqual(context.manifest.source_refs.map(ref => ref.quote), sources.map(ref => ref.quote));
    assert.ok(first.next_cursor);
    const second = (await read({cursor: first.next_cursor})).structuredContent.data;
    assert.equal(second.next_cursor, null);
    assert.deepEqual([...first.manifest.source_refs, ...second.manifest.source_refs], context.manifest.source_refs);
  }
});

test('automatic journal persists each eligible reply with real history and never repeats a completed run', async t => {
  const {app,owner,sessionHash} = await fixture(t);
  const {store,runs,workspace} = app;
  grantSyntheticProcessing(app,owner);
  const agent = 'tormie';
  const conversation_id = app.agents.sharedConversation(owner).id;
  const current = () => workspace.snapshot(owner,agent);
  const enable = auto_journal => workspace.settings(owner,agent,{
    auto_journal,expected_revision:current().revision
  },randomUUID());
  const reply = n => {
    const message = store.createMessage(owner,{text:'Synthetic question '+n,conversation_id},randomUUID());
    const run = runs.insert(owner,{kind:'conversation',agent_id:agent,conversation_id,message_id:message.id,
      include_space:true,include_onboarding:true,include_workspace:true,space_sources_authorized:true,
      tools_authorized:true,tool_session_hash:sessionHash});
    store.db.prepare("UPDATE runs SET status='running',lease='synthetic-journal' WHERE id=?").run(run.id);
    const row = runs.owned(owner,run.id), input = JSON.parse(row.input);
    const context = runs.context(row,input);
    if(n===2) assert.match(JSON.stringify(context.messages),/Synthetic answer 1/);
    const text = 'Synthetic answer '+n;
    runs.complete(row,input,text,{});
    const result = runs.get(owner,run.id);
    assert.equal(result.status,'complete');
    return {date:input.workspace_selection.journal_date,run_id:run.id,message_id:result.message_id,text};
  };
  enable(true);
  reply(1);
  const second = reply(2);
  const journal = () => current().files.filter(f=>f.path.startsWith('memory/')).map(f=>f.content).join('\n');
  assert.match(journal(),/Synthetic answer 1/);
  assert.match(journal(),/Synthetic answer 2/);
  assert.equal(workspace.appendJournal(owner,agent,second),null);
  enable(false);
  reply(3);
  assert.equal(store.db.prepare('SELECT count(*) n FROM agent_workspace_journal WHERE user_id=?').get(owner).n,2);
  assert.doesNotMatch(journal(),/Synthetic answer 3/);
  assert.equal(workspace.snapshot(owner,agent,undefined,{allowSources:false}).files
    .filter(f=>f.path.startsWith('memory/')).every(f=>!f.content),true);
});
