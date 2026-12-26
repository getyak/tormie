import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TormieClient } from '../../packages/cli/client.mjs';
import { runCli } from '../fixtures/cli-before-rust/index.mjs';
import { runHarness } from '../fixtures/cli-before-rust/harness.mjs';
import { exportWorkspace } from '../fixtures/cli-before-rust/export.mjs';
import { importFlomo } from '../../packages/importer/index.mjs';

const exec = promisify(execFile);
// A contract fixture, deliberately distinct from the real gateway acceptance
// suite. This account and every source below are synthetic.
async function mockApi(t, { attestedHistory = false, dropFirstImportResponse = false, tokenScopes = ['records:read', 'messages:read'], run = null } = {}) {
  const notes = new Map(); const bySource = new Map(); const assets = new Map();
  const conversations = new Map(); const messages = []; const versions = new Map();
  const user = { id: randomUUID(), email: 'synthetic@example.invalid' };
  const requests = [];
  const receipts = new Map();
  let dropped = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace('/api/v1', '');
    const chunks = []; for await (const c of req) chunks.push(c);
    const bytes = Buffer.concat(chunks);
    const body = req.headers['content-type'] === 'application/json' && bytes.length ? JSON.parse(bytes) : {};
    requests.push({ path, query: url.searchParams.toString(), method: req.method, headers: req.headers, bytes: bytes.length });
    res.setHeader('Content-Type', 'application/json');
    const send = data => res.end(JSON.stringify(data));
    if (path === '/config') return send({ product: 'Tormie', api_version: '1', ...(attestedHistory?{capabilities:{message_evidence:true}}:{}) });
    if (path === '/auth/email/login') return send({ user, access_token: 'tms_synthetic_session', expires_at: '2099-01-01T00:00:00Z' });
    if (!req.headers.authorization?.startsWith('Bearer ')) { res.statusCode = 401; return send({ error: { code: 'unauthorized', message: 'private sentinel must not be reflected' } }); }
    if (path === '/auth/session') return send({ user, ...(req.headers.authorization.includes('tmk_') ? { token: { kind: 'api', scopes: tokenScopes, expires_at: '2099-01-01T00:00:00Z' } } : {}) });
    if (path === '/assets' && req.method === 'POST') {
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      assert.equal(sha256, req.headers['x-content-sha256']);
      const existing = [...assets.values()].find(a => a.sha256 === sha256);
      const asset = existing ?? { id: randomUUID(), sha256, filename: decodeURIComponent(req.headers['x-filename']), mime_type: req.headers['content-type'], size_bytes: bytes.length, body: bytes };
      assets.set(asset.id, asset);
      const { body: _, ...publicAsset } = asset;
      return send({ asset: publicAsset });
    }
    if (path.startsWith('/assets/') && req.method === 'GET') { const asset = assets.get(path.split('/').pop()); res.setHeader('Content-Type', asset.mime_type); return res.end(asset.body); }
    if (path === '/assets' && req.method === 'GET') {
      const referenced = new Set([...notes.values()].flatMap(record => (record.assets || []).map(asset => typeof asset === 'string' ? asset : asset.id)));
      return send({ assets: [...assets.values()].filter(asset => !referenced.has(asset.id)).map(({ body: _, ...asset }) => asset), next_cursor: null });
    }
    if (path === '/records/import') {
      const receipt = req.headers['idempotency-key'];
      if (receipts.has(receipt)) return send(receipts.get(receipt));
      let imported = 0; let duplicates = 0; const ids = [];
      assert.ok(body.records.length <= 100);
      for (const input of body.records) {
        if (bySource.has(input.meta.source_id)) { duplicates++; ids.push(bySource.get(input.meta.source_id)); continue; }
        const record = { ...input, id: randomUUID(), version: 1, user_id: user.id };
        notes.set(record.id, record); bySource.set(input.meta.source_id, record.id); ids.push(record.id); imported++;
      }
      const result = { imported, duplicates, record_ids: ids };
      receipts.set(receipt, result);
      if (dropFirstImportResponse && !dropped) { dropped = true; return res.destroy(); }
      return send(result);
    }
    if (path === '/records' && req.method === 'POST') { const record = { ...body, id: randomUUID(), version: 1, user_id: user.id }; notes.set(record.id, record); return send({ record }); }
    if (path.startsWith('/records/')) return send({ record: notes.get(path.split('/').pop()), versions: versions.get(path.split('/').pop()) || [] });
    if (path === '/records') {
      const q = url.searchParams.get('q'); const offset = Number(url.searchParams.get('cursor') || 0); const limit = Number(url.searchParams.get('limit') || 60);
      const records = [...notes.values()].filter(r => !q || r.text.includes(q));
      return send({ records: records.slice(offset, offset + limit), next_cursor: records.length > offset + limit ? String(offset + limit) : null, total: records.length });
    }
    if (path === '/conversations' && req.method === 'POST') { const conversation = { id: randomUUID(), title: body.title ?? 'With Tormie' }; conversations.set(conversation.id, conversation); return send({ conversation }); }
    if (path === '/conversations') return send({ conversations: [...conversations.values()] });
    if (path.startsWith('/runs/') && run) return send({ run });
    if (['/messages', '/agent/run'].includes(path) && req.method === 'POST') { const message = { ...body, id: randomUUID(), role: 'user' }; messages.push(message); return send({ message, run: { id: randomUUID(), status: path === '/agent/run' ? 'pending' : 'not_requested' } }); }
    if (path === '/messages') {
      const list = messages.filter(m => m.conversation_id === url.searchParams.get('conversation_id'));
      const offset = Number(url.searchParams.get('cursor') || 0); const limit = Number(url.searchParams.get('limit') || 60);
      return send({ messages: list.slice(offset, offset + limit).map(m=>attestedHistory&&url.searchParams.get('view')==='model_evidence'?{...m,evidence_state:'eligible'}:m), next_cursor: list.length > offset + limit ? String(offset + limit) : null });
    }
    if (path === '/sync') return send({ changes: [], cursor: '0', has_more: false });
    res.statusCode = 404; send({ error: { code: 'not_found' } });
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done); }));
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, notes, assets, requests, messages, conversations, versions };
}

test('CLI shares scoped API semantics, stable write keys and private error redaction', async t => {
  const api = await mockApi(t); const client = new TormieClient({ baseUrl: api.baseUrl, token: 'tms_synthetic_session' });
  const result = await runCli(['notes', 'create', '--text', 'Synthetic contract note.', '--idempotency-key', 'synthetic-key'], { client });
  assert.equal((await client.note(result.record.id)).record.text, 'Synthetic contract note.');
  assert.equal((await runCli(['notes', 'search', '--q', 'contract'], { client })).total, 1);
  assert.equal(api.requests.find(r => r.method === 'POST').headers['idempotency-key'], 'synthetic-key');
  const signedOut = new TormieClient({ baseUrl: api.baseUrl, token: '' });
  await assert.rejects(signedOut.notes(), error => error.status === 401 && !error.message.includes('private sentinel'));
  assert.throws(() => new TormieClient({ baseUrl: 'http://external.example.invalid' }), /HTTPS/);
  assert.throws(() => new TormieClient({ baseUrl: 'https://user:secret@example.invalid' }), /without credentials/);
  const report = await runHarness(client, { write: true });
  assert.equal(report.ok, true); assert.equal(report.providerCompletionVerified, false);
});
test('client does not forward bearer credentials through redirects', async t => {
  const api = await mockApi(t);
  let mode;
  const client = new TormieClient({ baseUrl: api.baseUrl, token: 'synthetic_secret', fetchImpl: async (_url, options) => { mode = options.redirect; throw new Error('private synthetic credential'); } });
  await assert.rejects(client.notes(), /connection_failed/);
  assert.equal(mode, 'error');
});
test('synthetic ZIP import stages hashed media, preserves duplicates, retries and exports originals', async t => {
  const api = await mockApi(t, { dropFirstImportResponse: true }); const client = new TormieClient({ baseUrl: api.baseUrl, token: 'tms_synthetic_session' });
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'tormie-agent-import-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const zip = join(dir, 'synthetic.zip');
  await exec('python3', ['-c', `
import zipfile,sys
m='<div class="memo"><div class="time">2026-09-03 18:42:33</div><div class="content"><p>Synthetic import #test</p></div><div class="files"><img src="files/test.png"></div></div>'
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('synthetic/export.html','<html><body>'+m+m+'</body></html>')
 z.writestr('synthetic/files/test.png',b'synthetic-image')
`, zip]);
  const dry = await importFlomo(client, zip);
  assert.equal(dry.dryRun, true); assert.equal(api.notes.size, 0);
  const options = { dryRun: false, batchSize: 1, privateRoot: join(dir, '.private', 'import') };
  const first = await importFlomo(client, zip, options);
  assert.equal(first.imported, 2); assert.equal(first.uploadedMedia, 1); assert.equal(first.inventory.duplicateRecords, 1);
  const again = await importFlomo(client, zip, options);
  assert.equal(again.imported, 0); assert.equal(again.duplicates, 2); assert.equal(api.notes.size, 2);
  for (const record of api.notes.values()) {
    assert.equal(record.meta.original_html, '<p>Synthetic import #test</p>');
    assert.equal(record.captured_at, '2026-09-03T18:42:33+08:00');
    assert.equal(record.assets.length, 1); assert.equal(record.meta.timezone_inferred, true);
  }
  const output = join(dir, '.private', 'export');
  const exported = await exportWorkspace(client, output);
  assert.equal(exported.records, 2); assert.equal(exported.assets, 1);
  const contents = await readFile(join(output, 'records.jsonl'), 'utf8');
  assert.equal(contents.trim().split('\n').length, 2);
  assert.match(contents, /original_html/);
  assert.ok(api.requests.filter(r => r.path === '/records/import').every(r => r.headers['idempotency-key']));
  const importRequests = api.requests.filter(r => r.path === '/records/import');
  assert.equal(importRequests[0].headers['idempotency-key'], importRequests[1].headers['idempotency-key']);
  assert.notEqual(importRequests[0].headers['idempotency-key'], importRequests[3].headers['idempotency-key']);
});
test('MCP stdio negotiates official protocol and advertises only the verified scope intersection', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const api = await mockApi(t);
  const dir = await mkdtemp(join(tmpdir(), 'tormie-mcp-link-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const linkedEntry = join(dir, 'mcp-entry.mjs'); await symlink(resolve('packages/mcp/index.mjs'), linkedEntry);
  const transport = new StdioClientTransport({ command: process.execPath, args: [linkedEntry], env: { ...process.env, TORMIE_API_URL: api.baseUrl, TORMIE_TOKEN: 'tmk_synthetic_scoped', TORMIE_MCP_SCOPES: 'records:read,messages:read,records:write,agent:run' }, stderr: 'pipe' });
  const client = new Client({ name: 'tormie-synthetic-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some(tool => tool.name === 'tormie_notes_list'));
  assert.ok(!tools.some(tool => tool.name.endsWith('_create') || tool.name === 'tormie_agent_run'));
  const result = await client.callTool({ name: 'tormie_notes_list', arguments: { limit: 1 } });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.data.records.length, 0);
  const forbidden = await client.callTool({ name: 'tormie_notes_create', arguments: { text: 'Synthetic unauthorized write' } });
  assert.equal(forbidden.isError, true);
  assert.equal(api.notes.size, 0);
});
test('CLI entry executes through the deployment symlink', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tormie-cli-link-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'cli-entry.mjs'); await symlink(resolve('tests/fixtures/cli-before-rust/index.mjs'), entry);
  const result = await exec(process.execPath, [entry, '--help']);
  assert.match(result.stdout, /Tormie CLI/); assert.match(result.stdout, /import flomo/);
});
test('private export retains orphan originals after optional ASR failure', async t => {
  const api = await mockApi(t); const client = new TormieClient({ baseUrl: api.baseUrl, token: 'tms_synthetic_session' });
  const bytes = Buffer.from('Synthetic original audio retained after ASR failure.');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const uploaded = await client.request('/assets', { method: 'POST', binary: bytes, headers: { 'Content-Type': 'audio/mp4', 'X-Filename': encodeURIComponent('synthetic-recording.m4a'), 'X-Content-SHA256': sha256 } });
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'tormie-export-orphan-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, '.private', 'export'); const result = await exportWorkspace(client, output);
  assert.equal(result.records, 0); assert.equal(result.assets, 1); assert.equal(result.unattached_assets, 1);
  assert.deepEqual(await readFile(join(output, 'assets', uploaded.asset.id)), bytes);
  const inventory = JSON.parse(await readFile(join(output, 'unattached-assets.json'), 'utf8'));
  assert.equal(inventory[0].sha256, sha256);
});
test('export explicitly rejects legacy string or incomplete asset references without a success manifest', async t => {
  const api = await mockApi(t); const client = new TormieClient({ baseUrl: api.baseUrl, token: 'tms_synthetic_session' });
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'tormie-export-invalid-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [index, assets] of ['legacy-string-id', { id: randomUUID(), size_bytes: 3, filename: 'synthetic', mime_type: 'audio/mp4' }].entries()) {
    api.notes.clear(); const id = randomUUID(); api.notes.set(id, { id, text: 'Synthetic record with invalid legacy asset.', assets: [assets] });
    const output = join(dir, '.private', `invalid-${index}`);
    await assert.rejects(exportWorkspace(client, output), /canonical asset metadata/);
    await assert.rejects(readFile(join(output, 'manifest.json')), error => error.code === 'ENOENT');
  }
});
test('MCP agent advertisement requires read and write message scopes and source schemas require records read', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  for (const grants of [['agent:run', 'messages:read'], ['agent:run', 'messages:read', 'messages:write']]) {
    const api = await mockApi(t, { tokenScopes: grants });
    const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('packages/mcp/index.mjs')], env: { ...process.env, TORMIE_API_URL: api.baseUrl, TORMIE_TOKEN: 'tmk_synthetic_scoped', TORMIE_MCP_SCOPES: 'records:read,messages:read,messages:write,agent:run' }, stderr: 'pipe' });
    const client = new Client({ name: 'synthetic-scope-test', version: '1.0.0' }); t.after(() => client.close());
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.equal(tools.some(tool => tool.name === 'tormie_agent_run'), grants.includes('messages:write'));
    assert.ok(tools.some(tool => tool.name === 'tormie_runs_read'));
    if (grants.includes('messages:write')) {
      const result = await client.callTool({ name: 'tormie_messages_create', arguments: { text: 'Synthetic source scope check.', sources: [{ record_id: randomUUID(), version: 1, quote: 'Synthetic quote.' }], idempotency_key: 'synthetic-source-scope' } });
      assert.equal(result.isError, true);
      assert.ok(!api.requests.some(request => request.path === '/messages' && request.method === 'POST'));
    }
  }
});
test('MCP run polling never reuses unvalidated reply or error text through a broader upstream token', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const run={id:randomUUID(),conversation_id:randomUUID(),message_id:randomUUID(),status:'complete',kind:'conversation',attempt:1,
    partial_text:'SYNTHETIC_PRIVATE_HISTORY_FROM_REVOKED_MEMORY',error:{code:'synthetic_failure',message:'SYNTHETIC_PRIVATE_PROVIDER_ERROR',retryable:false}};
  for(const scopes of ['agent:run','agent:run,messages:read,records:read,space:read']){
    const api=await mockApi(t,{run,tokenScopes:['agent:run','messages:read','records:read','space:read']});
    const transport=new StdioClientTransport({command:process.execPath,args:[resolve('packages/mcp/index.mjs')],env:{...process.env,TORMIE_API_URL:api.baseUrl,TORMIE_TOKEN:'tmk_synthetic_scoped',TORMIE_MCP_SCOPES:scopes},stderr:'pipe'});
    const client=new Client({name:'synthetic-run-evidence',version:'1.0.0'});t.after(()=>client.close());await client.connect(transport);
    const result=await client.callTool({name:'tormie_runs_read',arguments:{id:run.id}});
    assert.equal(result.isError,undefined);
    assert.doesNotMatch(JSON.stringify(result),/SYNTHETIC_PRIVATE_/);
    const data=result.structuredContent.data;
    assert.equal(data.run.status,'complete');assert.equal(data.run.message_id,run.message_id);
    assert.equal(data.run.partial_text,'');assert.equal(data.run.partial_text_available,false);
    assert.equal(data.run.conversation_id,run.conversation_id);
  }
});
test('MCP bounds multilingual originals and version reads with reachable code-point chunks and actual cursors', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const api = await mockApi(t);
  const id = randomUUID(); const original = 'Synthetic 你好🌍🧭\n'.repeat(41943);
  assert.ok(Buffer.byteLength(original) >= 1024 * 1024 - 100);
  const prior = 'Synthetic older version 早期🦦'.repeat(1000);
  const record = { id, version: 2, text: original, kind: 'text', captured_at: '2026-10-30T00:00:00Z', tags: ['synthetic/long'], assets: [], meta: { source: 'flomo', source_id: 'synthetic-long', source_hash: createHash('sha256').update(original).digest('hex'), original_html: '<p>SYNTHETIC_RAW_HTML_MUST_NOT_ESCAPE</p>' } };
  api.notes.set(id, record); api.versions.set(id, [{ ...record, version: 1, text: prior }, record]);
  for (let n = 0; n < 24; n++) { const small = randomUUID(); api.notes.set(small, { ...record, id: small, text: `Synthetic small record ${n}.`, version: 1 }); }
  const emojiId = randomUUID(); api.notes.set(emojiId, { ...record, id: emojiId, text: '🦦'.repeat(20000) });
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('packages/mcp/index.mjs')], env: { ...process.env, TORMIE_API_URL: api.baseUrl, TORMIE_TOKEN: 'tmk_synthetic_context', TORMIE_MCP_SCOPES: 'records:read,messages:read' }, stderr: 'pipe' });
  const client = new Client({ name: 'synthetic-context-budget', version: '1.0.0' }); t.after(() => client.close()); await client.connect(transport);
  const call = async (name, args) => { const result = await client.callTool({ name, arguments: args }); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 32 * 1024); return result; };
  const list = await call('tormie_notes_list', { limit: 60 });
  assert.equal(list.isError, undefined); assert.equal(list.structuredContent.data.records.length, 20); assert.equal(list.structuredContent.data.next_cursor, '20');
  assert.ok(Array.from(list.structuredContent.data.records[0].text).length <= 240);
  assert.ok(!JSON.stringify(list).includes('SYNTHETIC_RAW_HTML_MUST_NOT_ESCAPE'));
  assert.equal(new URLSearchParams(api.requests.find(request => request.path === '/records').query).get('limit'), '20');
  const first = (await call('tormie_notes_read', { id, max_chars: 6000 })).structuredContent.data.record;
  assert.equal(first.text, Array.from(original).slice(0, first.next_offset).join(''));
  assert.ok(first.text_truncated && first.next_offset > 0); assert.equal(first.version, 2); assert.equal(first.meta.source_id, 'synthetic-long');
  const next = (await call('tormie_notes_read', { id, offset: first.next_offset, max_chars: 6000 })).structuredContent.data.record;
  assert.equal(next.offset, first.next_offset);
  assert.equal(next.text, Array.from(original).slice(next.offset, next.next_offset).join(''));
  assert.ok(!next.text.includes('\ufffd'));
  const old = (await call('tormie_notes_read', { id, version: 1, offset: 10, max_chars: 40 })).structuredContent.data.record;
  assert.equal(old.version, 1); assert.equal(old.text, Array.from(prior).slice(10, 50).join('')); assert.equal(old.next_offset, 50);
  const end = (await call('tormie_notes_read', { id, offset: Array.from(original).length - 10, max_chars: 100 })).structuredContent.data.record;
  assert.equal(end.next_offset, null); assert.equal(Array.from(end.text).length, 10);
  const emoji = (await call('tormie_notes_read', { id: emojiId, max_chars: 6000 })).structuredContent.data.record;
  assert.ok(emoji.next_offset > 0 && emoji.next_offset < 6000);
  assert.equal(emoji.text, '🦦'.repeat(emoji.next_offset));
  const smallId = list.structuredContent.data.records[1].id;
  const small = (await call('tormie_notes_read', { id: smallId })).structuredContent.data.record;
  assert.equal(small.text, api.notes.get(smallId).text); assert.equal(small.text_truncated, false);
  assert.equal(api.notes.get(id).text, original); assert.equal(api.versions.get(id)[0].text, prior);
});
test('MCP write acknowledgements stay successful for large originals and message previews bound every tool result', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const scopes = ['records:read', 'records:write', 'messages:read', 'messages:write', 'agent:run'];
  const api = await mockApi(t, { tokenScopes: scopes, attestedHistory:true });
  const conversation = randomUUID();
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('packages/mcp/index.mjs')], env: { ...process.env, TORMIE_API_URL: api.baseUrl, TORMIE_TOKEN: 'tmk_synthetic_context', TORMIE_MCP_SCOPES: scopes.join(',') }, stderr: 'pipe' });
  const client = new Client({ name: 'synthetic-write-budget', version: '1.0.0' }); t.after(() => client.close()); await client.connect(transport);
  const call = async (name, args) => { const result = await client.callTool({ name, arguments: args }); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 32 * 1024); return result; };
  const longText = 'Synthetic original 你好🦦'.repeat(4000);
  const saved = await call('tormie_notes_create', { text: longText, idempotency_key: 'synthetic-large-original' });
  assert.equal(saved.isError, undefined); assert.equal(saved.structuredContent.data.saved, true);
  const note = saved.structuredContent.data.record; assert.equal(api.notes.get(note.id).text, longText); assert.equal(note.version, 1); assert.ok(note.text_truncated);
  const accepted = await call('tormie_agent_run', { text: longText, conversation_id: conversation, idempotency_key: 'synthetic-large-agent' });
  assert.equal(accepted.isError, undefined); assert.ok(accepted.structuredContent.data.accepted); assert.equal(accepted.structuredContent.data.run.status, 'pending');
  assert.equal(api.messages[0].text, longText);
  for (let n = 0; n < 11; n++) api.messages.push({ id: randomUUID(), conversation_id: conversation, text: 'Synthetic preview ' + 'x'.repeat(3000), role: 'user', sources: [{ record_id: note.id, version: 1, quote: 'Synthetic quote ' + 'x'.repeat(1000) }] });
  const messages = await call('tormie_messages_list', { conversation_id: conversation, limit: 100 });
  assert.equal(messages.isError, undefined); assert.equal(messages.structuredContent.data.messages.length, 10); assert.equal(messages.structuredContent.data.next_cursor, '10');
  assert.ok(messages.structuredContent.data.messages.every(message => Array.from(message.text).length <= 1000 && message.text_truncated));
  assert.ok(messages.structuredContent.data.messages[1].sources[0].quote_truncated);
  assert.equal(new URLSearchParams(api.requests.find(request => request.path === '/messages' && request.method === 'GET').query).get('limit'), '10');
  for (let n = 0; n < 200; n++) api.conversations.set(randomUUID(), { id: randomUUID(), title: 'Synthetic ' + 'x'.repeat(200), updated_at: '2026-10-30T00:00:00Z' });
  const overflow = await call('tormie_conversations_list', {});
  assert.equal(overflow.isError, true); assert.match(overflow.content[0].text, /32 KiB.*Reduce/);
});

test('old capability document and raw message page preserve cursors while withholding unverifiable history',async t=>{
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
 const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
 const api=await mockApi(t,{tokenScopes:['messages:read','records:read','space:read']});
 const cid=randomUUID();
 for(let i=0;i<3;i++)api.messages.push({id:randomUUID(),conversation_id:cid,role:'assistant',sources:[{quote:'Synthetic private source'}],text:'Synthetic private feedback'});
 const sdk=new Client({name:'old-service',version:'1'});t.after(()=>sdk.close());
 await sdk.connect(new StdioClientTransport({command:process.execPath,args:[resolve('packages/mcp/index.mjs')],env:{...process.env,TORMIE_API_URL:api.baseUrl,TORMIE_TOKEN:'tmk_synthetic',TORMIE_MCP_SCOPES:'messages:read'},stderr:'pipe'}));
 const result=await sdk.callTool({name:'tormie_messages_list',arguments:{conversation_id:cid,limit:2}});
 assert.doesNotMatch(JSON.stringify(result),/Synthetic private/);
 const page=result.structuredContent.data;assert.deepEqual(page.messages.map(m=>m.id),api.messages.slice(0,2).map(m=>m.id));
 assert.equal(page.next_cursor,'2');assert.ok(page.messages.every(m=>m.evidence_state==='unavailable'&&m.sources.length===0));
});
