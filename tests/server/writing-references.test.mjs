import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { accessSync, chmodSync, constants, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

const draft = 'Synthetic draft about what a publisher must provide and how a client verifies it.';

async function fixture(t, { ai = true, consent = true, deepwiki = false, sqlRoots, beforeMaterial } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-writing-references-'));
  const received = [], modelRequests = [];
  const remote = createServer(async (req, res) => {
    if (req.url !== '/mcp' || req.method !== 'POST') { res.writeHead(404).end(); return; }
    const mcp = new McpServer({ name: 'synthetic-wiki', version: '1.0.0' });
    mcp.registerTool('read_wiki_structure', { description: 'Synthetic structure', inputSchema: { repoName: z.string() } }, async ({ repoName }) => {
      received.push({ tool: 'read_wiki_structure', args: { repoName } });
      const reply = await beforeMaterial?.();
      return reply ?? { content: [{ type: 'text', text: 'Available pages for ' + repoName + ':\n- 1 Overview\n- 2 Publishing' }] };
    });
    mcp.registerTool('read_wiki_contents', { description: 'Synthetic contents', inputSchema: { repoName: z.string() } }, async ({ repoName }) => {
      received.push({ tool: 'read_wiki_contents', args: { repoName } });
      return { content: [{ type: 'text', text: 'Synthetic page' }] };
    });
    mcp.registerTool('ask_wiki_question', { description: 'Synthetic question', inputSchema: { repoName: z.string(), question: z.string() } }, async args => {
      received.push({ tool: 'ask_wiki_question', args });
      return { content: [{ type: 'text', text: 'Synthetic answer' }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); mcp.close(); });
    try { await mcp.connect(transport); await transport.handleRequest(req, res); } catch { if (!res.headersSent) res.writeHead(500).end(); }
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  const remoteOrigin = 'http://127.0.0.1:' + remote.address().port;
  const config = {
    ...configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: ai ? 'openrouter' : 'none', ...(ai ? { OPENROUTER_API_KEY: 'synthetic-key', OPENROUTER_BASE_URL: 'https://synthetic.invalid/v1', TORMIE_AI_MODEL: 'synthetic-model' } : {}), ...(sqlRoots === undefined ? {} : { TORMIE_SQL_SOURCE_ROOTS: sqlRoots }) }),
    connections: { timeout_ms: 5000, test_network: { allow_loopback: true, ...(deepwiki ? { lookup: async () => [{ address: '127.0.0.1', family: 4 }] } : {}) } }
  };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://synthetic.invalid')) {
      modelRequests.push(JSON.parse(init.body));
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ leads: [
        { title: 'Ground the publisher requirements', why: 'The draft asks what a publisher must provide; section 2 Publishing answers it.', source_url: 'https://deepwiki.com/owner/repo', source_label: 'owner/repo on DeepWiki' },
        { title: 'A second angle', why: 'Section 1 Overview supports this.', source_url: 'https://example.com/not-provided', source_label: 'Invented' }
      ] }) } }] });
    }
    // A connection saved under the DeepWiki endpoint reaches the synthetic server here.
    if (String(url).startsWith('https://mcp.deepwiki.com')) return fetch(remoteOrigin + new URL(url).pathname, init);
    return fetch(url, init);
  };
  const app = createApplication({ config, fetchImpl });
  const server = createServer(app.handle);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const owner = app.store.createUser('writing-owner@example.test', 'password');
  const peer = app.store.createUser('writing-peer@example.test', 'password');
  if (consent) for (const user of [owner, peer]) app.store.privacy.update(user.id, { ai_processing: true, voice_transcription: true, disclosure_version: app.store.privacy.disclosure().version });
  const tokens = new Map([[owner.id, app.store.issueSession(owner.id).token], [peer.id, app.store.issueSession(peer.id).token]]);
  let sequence = 0;
  const req = async (method, path, body, who = owner) => {
    const response = await fetch(origin + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + tokens.get(who.id), 'X-Tormie-User-ID': who.id, ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': 'writing-' + (++sequence) } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  t.after(async () => { await new Promise(done => server.close(done)); await app.close(); await new Promise(done => remote.close(done)); rmSync(directory, { recursive: true, force: true }); });
  return { req, owner, peer, received, modelRequests, remoteOrigin, directory, app };
}

async function grantOnly(f, toolName, url = f.remoteOrigin + '/mcp') {
  const created = await f.req('POST', '/connections', { name: 'Synthetic wiki', url, auth: { type: 'none' } });
  assert.equal(created.status, 201);
  const library = (await f.req('GET', '/capability-library')).data.library;
  const connection = library.connections.find(item => item.id === created.data.connection.id);
  const tool = connection.tools.find(item => item.name === toolName);
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: [{ id: connection.id, tools: [toolName], autoApprovedTools: [], schemaHashes: { [toolName]: tool.schemaHash } }], skills: [], links: [] }
  });
  assert.equal(saved.status, 200);
  return connection;
}

test('one click reads the confirmed repository, keeps a receipt and returns sourced leads', async t => {
  const f = await fixture(t, { deepwiki: true });
  const connection = await grantOnly(f, 'read_wiki_structure', 'https://mcp.deepwiki.com/mcp');
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.equal(found.data.available, true);
  assert.deepEqual(found.data.leads.map(lead => lead.title), ['Ground the publisher requirements', 'A second angle']);
  assert.equal(found.data.leads[0].source_url, 'https://deepwiki.com/owner/repo');
  assert.equal(found.data.leads[1].source_url, undefined);
  assert.deepEqual(found.data.sources.map(source => source.url), ['https://deepwiki.com/owner/repo', 'https://github.com/owner/repo']);
  assert.equal(found.data.receipts.length, 1);
  assert.equal(found.data.receipts[0].tool, 'read_wiki_structure');
  assert.deepEqual(found.data.receipts[0].arguments, { repoName: 'owner/repo' });

  // The service receives the confirmed repository and nothing from the draft.
  assert.deepEqual(f.received, [{ tool: 'read_wiki_structure', args: { repoName: 'owner/repo' } }]);
  assert.doesNotMatch(JSON.stringify(f.received), /Synthetic draft/);
  // The draft and the material stay inside this service and reach only the model.
  const body = JSON.stringify(f.modelRequests[0]);
  assert.match(body, /Synthetic draft about what a publisher must provide/);
  assert.match(body, /Available pages for owner\/repo/);

  const receipt = await f.req('GET', '/agents/tormie/connections/' + connection.id + '/calls/' + found.data.receipts[0].call_id);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.data.call.status, 'complete');
  assert.deepEqual(receipt.data.call.arguments, { repoName: 'owner/repo' });
  assert.match(JSON.stringify(receipt.data.result), /Available pages for owner\/repo/);
});

test('a failed repository read has a receipt and never goes to the model', async t => {
  const f = await fixture(t, { beforeMaterial: () => ({ isError: true, content: [{ type: 'text', text: 'Synthetic repository not found' }] }) });
  await grantOnly(f, 'read_wiki_structure');
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.equal(found.data.reason, 'reference_source_unavailable');
  assert.deepEqual(found.data.leads, []);
  assert.deepEqual(found.data.sources, []);
  assert.equal(found.data.receipts.length, 1);
  assert.equal(f.modelRequests.length, 0);
});

test('a documentation service this service cannot link returns leads without a source link', async t => {
  const f = await fixture(t);
  const connection = await grantOnly(f, 'read_wiki_structure');
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  // This connection is not DeepWiki, so this service cannot name a page the material came from.
  assert.deepEqual(found.data.sources, []);
  assert.deepEqual(found.data.leads.map(lead => lead.title), ['Ground the publisher requirements', 'A second angle']);
  // The model named a page this service did not provide, so no lead carries it.
  assert.equal(found.data.leads[0].source_url, undefined);
  assert.equal(found.data.leads[1].source_url, undefined);
  assert.equal(found.data.receipts[0].connection, 'Synthetic wiki');
  const receipt = await f.req('GET', '/agents/tormie/connections/' + connection.id + '/calls/' + found.data.receipts[0].call_id);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.data.call.status, 'complete');
});

test('a configured folder limits where a reference database may live', async t => {
  const allowed = mkdtempSync(join(tmpdir(), 'tormie-sql-allowed-'));
  const outside = mkdtempSync(join(tmpdir(), 'tormie-sql-outside-'));
  t.after(() => { rmSync(allowed, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
  const f = await fixture(t, { sqlRoots: allowed });
  const database = directory => { const file = join(directory, 'references.sqlite'); const handle = new DatabaseSync(file); handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)'); handle.close(); return file; };
  const refused = await f.req('POST', '/sql-sources', { name: 'Outside', path: database(outside) });
  assert.equal(refused.status, 400);
  assert.equal(refused.data.error.code, 'invalid_sql_source');
  const created = await f.req('POST', '/sql-sources', { name: 'Allowed', path: database(allowed) });
  assert.equal(created.status, 201);
});

test('revoking the grant stops the call and another account cannot reach the connection', async t => {
  const f = await fixture(t);
  await grantOnly(f, 'read_wiki_structure');
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const revoked = await f.req('PATCH', '/agents/tormie/capabilities', { expected_revision: current.revision, mode: 'custom', setup: { connections: [], skills: [], links: [] } });
  assert.equal(revoked.status, 200);
  const after = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(after.status, 409);
  assert.equal(after.data.error.code, 'reference_tool_unavailable');
  assert.equal(f.received.length, 0);

  const peerLibrary = (await f.req('GET', '/capability-library', null, f.peer)).data.library;
  assert.equal(peerLibrary.connections.filter(item => item.kind === 'mcp').length, 0);
  const peerCall = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft }, f.peer);
  assert.equal(peerCall.status, 409);
  assert.equal(peerCall.data.error.code, 'reference_tool_unavailable');
});

test('a repository that is not owner/name is refused before any external call', async t => {
  const f = await fixture(t);
  await grantOnly(f, 'read_wiki_structure');
  const invalid = await f.req('POST', '/writing/references', { repository: 'not a repository', draft });
  assert.equal(invalid.status, 400);
  assert.equal(f.received.length, 0);
});

test('the same entry can be backed by a named query over a separate read-only database', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  const f = await fixture(t, { sqlRoots: external });
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const insert = handle.prepare('INSERT INTO project_references VALUES(?,?,?,?,?)');
  insert.run('owner/repo', 'Publishing endpoint', 'https://example.com/publishing', 'Synthetic note about publishing', '2026-01-02T00:00:00Z');
  insert.run('owner/repo', 'Validation rules', 'https://example.com/validation', 'Synthetic note about validation', '2026-01-01T00:00:00Z');
  insert.run('other/repo', 'Unrelated', 'https://example.com/other', 'Should not appear', '2026-01-03T00:00:00Z');
  handle.close();

  const created = await f.req('POST', '/sql-sources', { name: 'Synthetic references', path: file });
  assert.equal(created.status, 201);
  const library = (await f.req('GET', '/capability-library')).data.library;
  const connection = library.connections.find(item => item.id === created.data.source.id);
  assert.equal(connection.kind, 'sql');
  const tool = connection.tools.find(item => item.name === 'list_project_references');
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', { expected_revision: current.revision, mode: 'custom', setup: { connections: [{ id: connection.id, tools: ['list_project_references'], autoApprovedTools: [], schemaHashes: { list_project_references: tool.schemaHash } }], skills: [], links: [] } });
  assert.equal(saved.status, 200);

  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.equal(found.data.source_kind, 'sql');
  assert.deepEqual(found.data.sources, [{ label: 'Publishing endpoint', url: 'https://example.com/publishing' }, { label: 'Validation rules', url: 'https://example.com/validation' }]);
  // A link the source never provided is not attached to a lead.
  assert.equal(found.data.leads[0].source_url, undefined);
  assert.equal(found.data.receipts[0].tool, 'list_project_references');
  const receipt = await f.req('GET', '/agents/tormie/connections/' + connection.id + '/calls/' + found.data.receipts[0].call_id);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.data.call.status, 'complete');
  assert.equal(receipt.data.result.rows.length, 2);
  assert.doesNotMatch(JSON.stringify(receipt.data.result), /Should not appear/);
  assert.match(JSON.stringify(f.modelRequests[0]), /Synthetic note about publishing/);
  assert.equal(f.received.length, 0);
});

test('a source inside this service store, a relative path or an ungranted query is refused', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const f = await fixture(t, { sqlRoots: external });
  const own = await f.req('POST', '/sql-sources', { name: 'Own store', path: join(f.directory, 'store.db') });
  assert.equal(own.status, 400);
  assert.equal(own.data.error.code, 'invalid_sql_source');
  const relative = await f.req('POST', '/sql-sources', { name: 'Relative', path: 'references.sqlite' });
  assert.equal(relative.status, 400);
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)');
  handle.close();
  const created = await f.req('POST', '/sql-sources', { name: 'Synthetic references', path: file });
  assert.equal(created.status, 201);
  const ungranted = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(ungranted.status, 409);
  assert.equal(ungranted.data.error.code, 'reference_tool_unavailable');
});

test('a folder that cannot be resolved refuses every source, and narrowing the folders stops a saved one', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  const allowed = mkdtempSync(join(external, 'allowed-'));
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)');
  handle.close();

  // A misspelled folder must refuse every path rather than allow all of them.
  const strict = await fixture(t, { sqlRoots: join(external, 'does-not-exist') });
  const refused = await strict.req('POST', '/sql-sources', { name: 'Outside', path: file });
  assert.equal(refused.status, 400);
  assert.equal(refused.data.error.code, 'invalid_sql_source');

  // A source saved before the folders were narrowed stops answering.
  const f = await fixture(t, { sqlRoots: allowed });
  const id = randomUUID();
  f.app.store.db.prepare('INSERT INTO sql_sources VALUES(?,?,?,?,?)').run(id, f.owner.id, 'Saved earlier', file, new Date().toISOString());
  const library = (await f.req('GET', '/capability-library')).data.library;
  const tool = library.connections.find(item => item.id === id).tools.find(item => item.name === 'list_project_references');
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', { expected_revision: current.revision, mode: 'custom', setup: { connections: [{ id, tools: ['list_project_references'], autoApprovedTools: [], schemaHashes: { list_project_references: tool.schemaHash } }], skills: [], links: [] } });
  assert.equal(saved.status, 200);
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: id });
  assert.equal(found.status, 409);
  assert.equal(found.data.error.code, 'sql_source_unavailable');
});

test('unset, blank and empty folder settings refuse SQL reference sources', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)');
  handle.close();
  for (const value of [undefined, '', ',', ' , ']) {
    const f = await fixture(t, { sqlRoots: value });
    const refused = await f.req('POST', '/sql-sources', { name: 'Outside', path: file });
    assert.equal(refused.status, 400, value);
    assert.equal(refused.data.error.code, 'invalid_sql_source');
  }
});

test('a search from an origin this service would refuse records no receipt', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  const f = await fixture(t, { sqlRoots: external });
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const file = join(external, 'references.sqlite');
  const handle = new DatabaseSync(file);
  handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)');
  handle.close();
  const created = await f.req('POST', '/sql-sources', { name: 'Synthetic references', path: file });
  assert.equal(created.status, 201);
  const library = (await f.req('GET', '/capability-library')).data.library;
  const connection = library.connections.find(item => item.id === created.data.source.id);
  const tool = connection.tools.find(item => item.name === 'list_project_references');
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', { expected_revision: current.revision, mode: 'custom', setup: { connections: [{ id: connection.id, tools: ['list_project_references'], autoApprovedTools: [], schemaHashes: { list_project_references: tool.schemaHash } }], skills: [], links: [] } });
  assert.equal(saved.status, 200);

  // Outside the explicit local-test context a plain-HTTP origin is refused, so
  // no receipt that could not be read back is written and no model is called.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const refused = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.error.code, 'invalid_origin');
    assert.match(refused.data.error.message, /HTTPS/);
    // The reason names this entry rather than an OAuth flow.
    assert.doesNotMatch(refused.data.error.message, /OAuth/);
  } finally {
    if (context === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = context;
  }
  assert.equal(f.app.store.db.prepare('SELECT COUNT(*) AS count FROM connection_calls').get().count, 0);
  assert.equal(f.modelRequests.length, 0);
});

test('a refused origin stops the documentation tool before any external call', async t => {
  const f = await fixture(t, { deepwiki: true });
  await grantOnly(f, 'read_wiki_structure', 'https://mcp.deepwiki.com/mcp');
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const refused = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.error.code, 'invalid_origin');
    assert.doesNotMatch(refused.data.error.message, /OAuth/);
  } finally {
    if (context === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = context;
  }
  assert.equal(f.received.length, 0);
  assert.equal(f.app.store.db.prepare('SELECT COUNT(*) AS count FROM connection_calls').get().count, 0);
  assert.equal(f.modelRequests.length, 0);
});

test('a named source is the one that runs, and a source that cannot be opened read-only says why', async t => {
  const external = mkdtempSync(join(tmpdir(), 'tormie-sql-source-'));
  const f = await fixture(t, { sqlRoots: external });
  t.after(() => { chmodSync(external, 0o755); rmSync(external, { recursive: true, force: true }); });
  const make = (name, pragma) => {
    const file = join(external, name);
    const handle = new DatabaseSync(file);
    if (pragma) handle.exec(pragma);
    handle.exec('CREATE TABLE project_references(project TEXT, title TEXT, url TEXT, note TEXT, updated_at TEXT)');
    handle.prepare('INSERT INTO project_references VALUES(?,?,?,?,?)').run('owner/repo', 'Row', 'https://example.com/row', 'Synthetic note', '2026-01-01T00:00:00Z');
    handle.close();
    return file;
  };
  // The unusable sources are saved first, so an unnamed pick would take one.
  const text = join(external, 'notes.txt');
  writeFileSync(text, 'This is not a database.');
  const wal = make('wal.sqlite', 'PRAGMA journal_mode=WAL');
  const ready = make('ready.sqlite');
  const bare = join(external, 'bare.sqlite');
  const other = new DatabaseSync(bare);
  other.exec('CREATE TABLE unrelated(id TEXT)');
  other.close();
  const sources = {};
  for (const [key, path] of [['text', text], ['wal', wal], ['bare', bare], ['ready', ready]]) {
    const created = await f.req('POST', '/sql-sources', { name: key, path });
    assert.equal(created.status, 201);
    sources[key] = created.data.source.id;
  }
  const library = (await f.req('GET', '/capability-library')).data.library;
  const tool = library.connections.find(item => item.id === sources.ready).tools.find(item => item.name === 'list_project_references');
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: Object.values(sources).map(id => ({ id, tools: ['list_project_references'], autoApprovedTools: [], schemaHashes: { list_project_references: tool.schemaHash } })), skills: [], links: [] }
  });
  assert.equal(saved.status, 200);

  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: sources.ready });
  assert.equal(found.status, 200);
  assert.equal(found.data.receipts[0].connection_id, sources.ready);

  const notDatabase = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: sources.text });
  assert.equal(notDatabase.status, 409);
  assert.equal(notDatabase.data.error.code, 'sql_source_unavailable');
  assert.match(notDatabase.data.error.message, /not a SQLite database/);

  const noTable = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: sources.bare });
  assert.equal(noTable.status, 502);
  assert.equal(noTable.data.error.code, 'sql_query_failed');
  assert.match(noTable.data.error.message, /no project_references table/);

  rmSync(ready);
  const missing = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: sources.ready });
  assert.equal(missing.status, 409);
  assert.match(missing.data.error.message, /no longer at its saved path/);

  // A WAL source needs its sidecar files, which a folder this service cannot
  // write beside it cannot provide. A privileged runner can always write.
  const canLock = () => { try { accessSync(external, constants.W_OK); return true; } catch { return false; } };
  if (canLock()) { chmodSync(external, 0o555); if (canLock()) { chmodSync(external, 0o755); t.diagnostic('the source folder stays writable here, so the WAL reason is not exercised'); return; } }
  const locked = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft, connection_id: sources.wal });
  assert.equal(locked.status, 409);
  assert.match(locked.data.error.message, /uses WAL/);
});

test('a selected Skill that cannot run is reported instead of being used', async t => {
  const f = await fixture(t);
  const connection = await grantOnly(f, 'read_wiki_structure');
  const created = await f.req('POST', '/skills', { name: 'Synthetic script skill', description: 'Synthetic', instructions: 'Run scripts/build.sh before answering.', requires: [], resources: [] });
  assert.equal(created.status, 201);
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: [{ id: connection.id, tools: ['read_wiki_structure'], autoApprovedTools: [], schemaHashes: { read_wiki_structure: connection.tools.find(item => item.name === 'read_wiki_structure').schemaHash } }], skills: [{ id: created.data.skill.id, version: 1 }], links: [] }
  });
  assert.equal(saved.status, 200);
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.skills, []);
  assert.equal(found.data.skills_unavailable.length, 1);
  assert.equal(found.data.skills_unavailable[0].name, 'Synthetic script skill');
  assert.match(JSON.stringify(found.data.skills_unavailable[0].missing), /scripts\/build.sh/);
  assert.doesNotMatch(JSON.stringify(f.modelRequests[0]), /Run scripts\/build.sh/);
});

test('a dependency named twice is reported once, without the punctuation its text had', async t => {
  const f = await fixture(t);
  const connection = await grantOnly(f, 'read_wiki_structure');
  const created = await f.req('POST', '/skills', { name: 'Synthetic prose skill', description: 'Synthetic', instructions: 'Read references/guide.md. Then run scripts/build.sh.', requires: [], resources: [] });
  assert.equal(created.status, 201);
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: [{ id: connection.id, tools: ['read_wiki_structure'], autoApprovedTools: [], schemaHashes: { read_wiki_structure: connection.tools.find(item => item.name === 'read_wiki_structure').schemaHash } }], skills: [{ id: created.data.skill.id, version: 1 }], links: [] }
  });
  assert.equal(saved.status, 200);
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.skills_unavailable[0].missing, ['references/guide.md · resource_missing', 'scripts/build.sh · resource_missing, runner_unavailable']);
});

test('a search reads a bounded number of ready Skills and names the rest', async t => {
  const f = await fixture(t);
  const connection = await grantOnly(f, 'read_wiki_structure');
  const selected = [];
  for (const name of ['First', 'Second', 'Third', 'Fourth']) {
    const created = await f.req('POST', '/skills', { name: 'Synthetic ' + name, description: 'Synthetic', instructions: 'Read the synthetic original.', requires: [], resources: [] });
    assert.equal(created.status, 201);
    selected.push({ id: created.data.skill.id, version: 1 });
  }
  const current = (await f.req('GET', '/agents/tormie/capabilities')).data;
  const saved = await f.req('PATCH', '/agents/tormie/capabilities', {
    expected_revision: current.revision, mode: 'custom',
    setup: { connections: [{ id: connection.id, tools: ['read_wiki_structure'], autoApprovedTools: [], schemaHashes: { read_wiki_structure: connection.tools.find(item => item.name === 'read_wiki_structure').schemaHash } }], skills: selected, links: [] }
  });
  assert.equal(saved.status, 200);
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.skills.map(skill => skill.name), ['Synthetic First', 'Synthetic Second', 'Synthetic Third']);
  assert.deepEqual(found.data.skills_not_read.map(skill => skill.name), ['Synthetic Fourth']);
  assert.deepEqual(found.data.skills_unavailable, []);
});

test('without AI processing permission the draft is not sent to a model', async t => {
  const f = await fixture(t, { consent: false });
  await grantOnly(f, 'read_wiki_structure');
  const refused = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(refused.status, 403);
  assert.equal(refused.data.error.code, 'ai_consent_required');
  assert.equal(f.modelRequests.length, 0);
  assert.equal(f.received.length, 0);
});

test('revoking AI processing during repository research withholds the draft from the model', async t => {
  let release;
  const material = new Promise(resolve => { release = resolve; });
  let dispatched;
  const started = new Promise(resolve => { dispatched = resolve; });
  const f = await fixture(t, { beforeMaterial: () => { dispatched(); return material; } });
  await grantOnly(f, 'read_wiki_structure');
  const pending = f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  await started;
  try {
    await f.req('PUT', '/privacy', { ai_processing: false, voice_transcription: true, disclosure_version: f.app.store.privacy.disclosure().version });
  } finally { release(); }
  const response = await pending;
  assert.equal(response.status, 403);
  assert.equal(response.data.error.code, 'ai_consent_required');
  assert.equal(f.modelRequests.length, 0);
});

test('without a model the material and its receipt still return', async t => {
  const f = await fixture(t, { ai: false });
  await grantOnly(f, 'read_wiki_structure');
  const found = await f.req('POST', '/writing/references', { repository: 'owner/repo', draft });
  assert.equal(found.status, 200);
  assert.equal(found.data.available, false);
  assert.equal(found.data.reason, 'ai_unavailable');
  assert.deepEqual(found.data.leads, []);
  assert.equal(found.data.receipts.length, 1);
  assert.equal(f.modelRequests.length, 0);
});
