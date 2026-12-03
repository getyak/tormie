import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, copyFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readingRecord } from '../local-store.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Mac message-only bridge pins the account, preserves the receipt, and never falls back', { timeout: 20000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-message-only-host-'));
  const user = { id: randomUUID(), email: 'message-only@example.test' };
  const token = 'synthetic-message-only-session';
  const expires_at = new Date(Date.now() + 86400000).toISOString();
  const body = { id: randomUUID(), conversation_id: randomUUID(), text: 'Keep the synthetic text. 原文。', accept_while_replying: true };
  const key = randomUUID();
  const writes = [];
  let available = true;
  let child;
  const remote = http.createServer(async (req, res) => {
    const { method, url, headers } = req;
    const send = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (url === '/api/v1/config') return send(200, { auth: { providers: { email: true } }, capabilities: { message_only_chat: true } });
    if (url === '/api/v1/auth/email/login') return send(200, { user, access_token: token, expires_at });
    if (headers.authorization !== 'Bearer ' + token || headers['x-tormie-user-id'] !== user.id)
      return send(401, { error: { code: 'unauthorized' } });
    if (url === '/api/v1/auth/session') return send(200, { user, session: { expires_at } });
    if (url.startsWith('/api/v1/records')) return send(200, { records: [], total: 0 });
    if (url.startsWith('/api/v1/sync')) return send(200, { changes: [], cursor: '0', has_more: false });
    if (method === 'POST' && ['/api/v1/messages/message-only', '/api/v1/messages', '/api/v1/agent/run'].includes(url)) {
      const bytes = [];
      for await (const chunk of req) bytes.push(chunk);
      writes.push({ url, body: JSON.parse(Buffer.concat(bytes)), key: headers['idempotency-key'], owner: headers['x-tormie-user-id'],
        toolHeader: headers['x-tormie-chat-tools'] });
      if (url === '/api/v1/messages/message-only' && available) {
        return send(201, { message: { ...body, user_id: user.id }, run: { context_mode: 'message_only' } });
      }
    }
    return send(404, { error: { code: 'not_found' } });
  });
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const deadline = setTimeout(() => child.kill('SIGKILL'), 4000);
      try { await exited; } finally { clearTimeout(deadline); }
    }
    remote.closeAllConnections();
    await new Promise(resolve => remote.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  remote.listen(0, '127.0.0.1');
  await once(remote, 'listening');
  const vault = join(directory, 'vault');
  copyFileSync(join(here, 'fixture-vault.mjs'), vault);
  chmodSync(vault, 0o700);
  child = spawn(process.execPath, [join(here, '../server.mjs')], { env: {
    PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    PORT: '0', TORMIE_START_DEMO: '0', TORMIE_PROTO_DATA: join(directory, 'data'),
    TORMIE_PI_BIN: join(directory, 'unused-pi'), TORMIE_CODEX_BIN: join(directory, 'unused-codex'),
    TORMIE_CLAUDE_BIN: join(directory, 'unused-claude'), TORMIE_KEYCHAIN_HELPER: vault,
    TORMIE_FIXTURE_VAULT: join(directory, 'session.json'), TORMIE_SERVICE_URL: 'http://127.0.0.1:' + remote.address().port,
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.resume();
  const url = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', bytes => {
      output += bytes;
      const newline = output.indexOf('\n');
      if (newline !== -1) resolve(JSON.parse(output.slice(0, newline)).url);
    });
    child.once('error', reject);
  });
  const cookie = (await fetch(url)).headers.get('set-cookie').split(';')[0];
  const status = async () => (await (await fetch(url + '/api/account/status', { headers: { Cookie: cookie } })).json()).account;
  const request = (path, owner, { method = 'POST', input, epoch = owner.generation } = {}) => fetch(url + '/api/' + path, {
    method, headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', 'X-Tormie-Prototype': '1',
      'X-Tormie-Workspace': owner.workspaceKey, 'X-Tormie-Epoch': String(epoch), 'X-Tormie-Chat-Tools': '1', 'Idempotency-Key': key },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const signedOut = await status();
  const login = await request('account/login', signedOut, { input: { email: user.email, password: 'synthetic' } });
  assert.equal(login.status, 200);
  const owner = await status();
  const route = 'shared/messages/message-only';
  for (const attempt of [
    request(route, owner, { method: 'GET' }),
    request(route + '/extra', owner, { input: body }),
  ]) assert.equal((await attempt).status, 404);
  assert.equal((await request(route + '?mode=full', owner, { input: body })).status, 400);
  for (const input of [{ ...body, sources: [] }, { ...body, agent_id: randomUUID() }, { ...body, text: '   ' }])
    assert.equal((await request(route, owner, { input })).status, 400);
  assert.equal((await request(route, owner, { input: body, epoch: owner.generation - 1 })).status, 409);
  assert.deepEqual(writes, []);

  const accepted = await request(route, owner, { input: body });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).run.context_mode, 'message_only');
  available = false;
  const rejected = await request(route, owner, { input: body });
  assert.equal(rejected.status, 404);
  const exact = { url: '/api/v1/messages/message-only', body, key, owner: user.id, toolHeader: undefined };
  assert.deepEqual(writes, [exact, exact]);
});

test('delayed bodies, same-owner relogin and stale readers cannot cross a workspace lease; Pi trials use a new explicit example', { timeout: 25000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-http-account-'));
  const user = { id: randomUUID(), email: 'fixture@example.test' }; const token = 'fixture-local-token';
  const seed = { id: randomUUID(), user_id: user.id, text: 'Never use this existing fixture record as an Agent trial.', version: 1, kind: 'text', captured_at: '2026-11-09T00:00:00Z', created_at: '2026-11-09T00:00:00Z', assets: [], tags: [] };
  const records = [seed];let blockExample=false,release,generated=0,memory=[],spaceReads=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const remote = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk; const input = body ? JSON.parse(body) : {};
    const path = new URL(req.url, 'http://fixture').pathname; let result;
    if (path.endsWith('/config')) result = { auth: { providers: { email: true } } };
    else if (path.endsWith('/auth/email/login')) result = { user, access_token: token, expires_at: new Date(Date.now() + 86400000).toISOString() };
    else if (req.headers.authorization !== 'Bearer ' + token || req.headers['x-tormie-user-id'] !== user.id) { res.writeHead(401); res.end(JSON.stringify({ error: { code: 'unauthorized' } })); return; }
    else if (path.endsWith('/auth/session')) result = { user, session: { expires_at: new Date(Date.now() + 86400000).toISOString() } };
    else if(path.endsWith('/agents/tormie'))result={agent:{id:'tormie',name:'Tormie'}};
    else if(path.endsWith('/agents/tormie/space')){spaceReads++;result={space:{version:1,profile:{name:'Tormie'},skills:[],memory},runtime:{configured:true}};}
    else if(path.endsWith('/feedback')||path.endsWith('/messages')){generated++;res.writeHead(409);res.end('{}');return;}
    else if (path.endsWith('/auth/logout')) result = { ok: true };
    else if (path.endsWith('/records') && req.method === 'POST') { if(blockExample)await gate;const record = { ...seed, id: input.id, text: input.text, meta: input.meta }; records.push(record); result = { record }; }
    else if (path.endsWith('/records')) result = { records, total: records.length };
    else if (path.endsWith('/sync')) result = { changes: [], cursor: '0', has_more: false };
    else { res.writeHead(404); res.end('{}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result));
  });
  remote.listen(0, '127.0.0.1'); await once(remote, 'listening');
  const fakePi = join(directory, 'pi'); const fakeVault = join(directory, 'vault');
  copyFileSync(join(here, 'fake-pi.mjs'), fakePi); copyFileSync(join(here, 'fixture-vault.mjs'), fakeVault); chmodSync(fakePi, 0o700); chmodSync(fakeVault, 0o700);
  const child = spawn(process.execPath, [join(here, '../server.mjs')], { env: { ...process.env, PORT: '0', TORMIE_START_DEMO: '1', TORMIE_PROTO_DATA: join(directory, 'data'), TORMIE_PI_BIN: fakePi, TORMIE_KEYCHAIN_HELPER: fakeVault, TORMIE_FIXTURE_VAULT: join(directory, 'fake-session.json'), TORMIE_SERVICE_URL: 'http://127.0.0.1:' + remote.address().port }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), pause(4500)]); await new Promise(resolve => remote.close(resolve)); rmSync(directory, { recursive: true, force: true }); });
  const url = await new Promise(resolve => { let data = ''; child.stdout.on('data', bytes => { data += bytes; if (data.includes('\n')) resolve(JSON.parse(data.split('\n')[0]).url); }); });
  const initial = await fetch(url); const cookie = initial.headers.get('set-cookie').split(';')[0];
  async function status() { return (await fetch(url + '/api/account/status', { headers: { Cookie: cookie } })).json(); }
  async function request(path, body, context, method = body ? 'POST' : 'GET') {
    const current = context || (await status()).account;
    const response = await fetch(url + '/api/' + path, { method, headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', 'X-Tormie-Prototype': '1', 'X-Tormie-Workspace': current.workspaceKey, 'X-Tormie-Epoch': String(current.generation) }, body: body ? JSON.stringify(body) : undefined }); return { status: response.status, value: await response.json() };
  }
  async function waitState(predicate) { for (let i = 0; i < 160; i++) { const r = await request('state'); if (predicate(r.value)) return r.value; await pause(20); } throw new Error('State did not finish'); }
  async function delayed(context, options={}) {
    const payload = JSON.stringify(options.body||{ text: 'Old workspace request must not be saved.', receipt: randomUUID(), reception: 'none' });
    let begin; const ready = new Promise(resolve => { begin = resolve; });
    let finish; const done = new Promise(resolve => { finish = resolve; });
    const req = http.request(url + '/api/' + (options.path||'records'), { method: options.method||'POST', headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Expect: '100-continue', 'X-Tormie-Prototype': '1', 'X-Tormie-Workspace': context.workspaceKey, 'X-Tormie-Epoch': String(context.generation) } }, response => { let data = ''; response.on('data', bytes => { data += bytes; }); response.on('end', () => finish({ status: response.statusCode, data: JSON.parse(data) })); });
    req.on('continue', () => { req.write(payload.slice(0, 1)); begin(); }); req.flushHeaders(); await ready;
    return { resume: () => { req.end(payload.slice(1)); return done; } };
  }
  await waitState(state => state.account.status === 'demo' && state.host.connected);
  const demo = (await status()).account; const oldDemo = await delayed(demo);
  const login = await request('account/login', { email: user.email, password: 'synthetic' }, demo); assert.equal(login.status, 200);
  assert.equal((await oldDemo.resume()).status, 409);
  const current = await waitState(state => state.account.status === 'signed_in' && state.account.syncStatus === 'synced');
  assert.equal(current.records.length, 1); assert.equal(current.records[0].id, seed.id);
  const oldOwner = current.account; const sameOwnerRequest = await delayed(oldOwner);
  const preference=await request('preferences',{replyLanguage:'zh-Hans'},oldOwner,'PATCH');assert.equal(preference.status,200);assert.equal(preference.value.runs.length,0);
  const oldPreference=await delayed(oldOwner,{path:'preferences',method:'PATCH',body:{replyLanguage:'en'}});
  await request('account/logout', {}, oldOwner); const signedOut = (await status()).account;
  await request('account/login', { email: user.email, password: 'synthetic' }, signedOut);
  assert.equal((await sameOwnerRequest.resume()).status, 409);
  assert.equal((await oldPreference.resume()).status,409);
  assert.equal((await request('state', undefined, oldOwner)).status, 409);
  const oldEvents = await fetch(url + '/api/events?workspace=' + encodeURIComponent(oldOwner.workspaceKey) + '&epoch=' + oldOwner.generation, { headers: { Cookie: cookie } }); assert.equal(oldEvents.status, 409);
  const reopened=await waitState(state => state.account.status === 'signed_in' && state.account.syncStatus === 'synced');assert.equal(reopened.preferences.replyLanguage,'zh-Hans');
  const agent = await request('agents', { name: 'Fixture Pi', tools: ['read', 'write'] }); assert.equal(agent.status, 200);
  const stale = await request('records/' + seed.id + '/invite', {agentId:agent.value.agentId,receipt:'stale-view',expectedVersion:0});
  assert.equal(stale.status,409); assert.equal((await request('state')).value.runs.length,0);
  const selected = await request('records/view',{query:'',searchLimit:60,earlierLimit:0,selectedId:seed.id});
  assert.equal(selected.value.selected.version,seed.version); assert.equal(selected.value.selected.text,seed.text);
  const trial = await request('agents/' + agent.value.agentId + '/try', {}); assert.equal(trial.status, 200);
  assert.notEqual(trial.value.recordId, seed.id);
  const sample = trial.value.state.records.find(record => record.id === trial.value.recordId); assert.equal(sample.text, readingRecord); assert.equal(sample.synthetic, true);
  const thread = trial.value.state.threads.find(thread => thread.id === trial.value.threadId); assert.equal(thread.originalText, readingRecord);
  assert.equal(records.filter(record => record.text === 'Old workspace request must not be saved.').length, 0);
  const tormie=await waitState(s=>s.agents.some(a=>a.id==='tormie'&&a.accountSetup?.status==='ready'));
  const reads=spaceReads;
  blockExample=true;memory=[{id:'m',enabled:true}];
  const example=await request('agents/tormie/try',{},tormie.account);
  assert.equal(example.status,200);
  try{await waitState(s=>s.runs.find(r=>r.id===example.value.runId)?.status==='failed');}finally{release();}
  assert.equal(generated,0);assert.ok(spaceReads>reads);
  const acknowledged=await waitState(s=>s.records.find(r=>r.id===example.value.recordId)?.syncState==='synced');
  assert.ok(acknowledged.records.find(r=>r.id===example.value.recordId).localDemo);
  assert.equal(records.filter(r=>r.id===example.value.recordId).length,1);
  assert.match(acknowledged.runs.find(r=>r.id===example.value.runId).error,/without saved Memory/);

});
