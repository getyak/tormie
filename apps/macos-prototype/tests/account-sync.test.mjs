import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AccountSync, normalizeRecord, mergeRemoteRecord } from '../account-sync.mjs';
import { ServiceError } from '../service-transport.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function settled(account) { for (let i = 0; i < 200; i++) { if (!account.syncing) return; await tick(); } throw new Error('Sync did not finish.'); }
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('legacy iOS audio transcripts retain their derived source coordinate', () => {
  const remote={id:randomUUID(),text:'Synthetic transcript',version:1,kind:'audio',meta:{source:'ios',transcript:{derived:true}}};
  assert.equal(normalizeRecord(remote).derivedTranscript,true);
  assert.equal(normalizeRecord(remote).sourceLayer,'derived_transcript');
  assert.equal(normalizeRecord({...remote,kind:'text'}).derivedTranscript,false);
  assert.equal(normalizeRecord({...remote,meta:{...remote.meta,text_layer:'original_text'}}).derivedTranscript,false);
  assert.equal(normalizeRecord({...remote,meta:{...remote.meta,text_layer:'original_text'}}).sourceLayer,'original_text');
  assert.equal(normalizeRecord({...remote,meta:{...remote.meta,text_layer:null}}).derivedTranscript,true);
  assert.equal(normalizeRecord({...remote,meta:{...remote.meta,text_layer:''}}).derivedTranscript,true);
  assert.equal(normalizeRecord({...remote,meta:{...remote.meta,text_layer:'malformed'}}).derivedTranscript,false);
  assert.equal(normalizeRecord({...remote,meta:{source:'ios',textLayer:'derived_transcript',transcript:{derived:true}}}).derivedTranscript,true);
});
class MemoryVault {
  constructor() { this.value = null; this.saves = []; this.failClear = false; this.reads = 0; }
  async read() { this.reads++; return structuredClone(this.value); }
  async save(value) { this.value = structuredClone(value); this.saves.push(value.user.email); }
  async clear() { if (this.failClear) throw new Error('Synthetic Keychain failure'); this.value = null; }
}
function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-account-')); const vault = options.vault || new MemoryVault();
  const users = { 'a@example.test': { id: randomUUID(), email: 'a@example.test' }, 'b@example.test': { id: randomUUID(), email: 'b@example.test' } };
  const states = new Map(Object.values(users).map(user => [user.id, { records: new Map(), changes: [], receipts: new Map(), inserts: 0 }]));
  const sessions = new Map(); const calls = []; let offline = false; let gateLogin; let gateProof; let loseAck = false; let rejectText; let activateCalls = [];
  const record = (user, text, version = 1, id = randomUUID()) => ({ id, user_id: user.id, text, version, kind: 'text', captured_at: '2026-11-09T02:00:00.000Z', created_at: '2026-11-09T02:00:00.000Z', updated_at: '2026-11-09T02:00:00.000Z', assets: [], tags: [] });
  const add = (user, value) => { const state = states.get(user.id); state.records.set(value.id, value); state.changes.push({ seq: state.changes.length + 1, entity: 'record', id: value.id, operation: 'upsert', data: structuredClone(value) }); };
  async function request(origin, path, input = {}) {
    calls.push({ path, owner: input.owner, receipt: input.receipt });
    if (offline && path !== 'config') throw new Error('Synthetic offline');
    if (path === 'config') return { auth: { providers: { email: true, apple: true, google: true } } };
    if (path.startsWith('auth/email/')) {
      const user = users[input.body.email.toLowerCase()]; if (!user) throw new ServiceError(401, 'unauthorized', 'No match');
      if (gateLogin?.email === user.email) { const gate = gateLogin; gateLogin = null; await gate.promise; }
      const token = 'fixture-token-' + randomUUID(); sessions.set(token, user);
      return { user, access_token: token, expires_at: new Date(Date.now() + 86400000).toISOString() };
    }
    if (path === 'auth/exchange') { const user = users['a@example.test']; const token = 'fixture-token-' + randomUUID(); sessions.set(token, user); return { user, access_token: token, expires_at: new Date(Date.now() + 86400000).toISOString() }; }
    const user = sessions.get(input.token); if (!user || input.owner !== user.id) throw new ServiceError(401, 'session_expired', 'Session expired');
    if (path === 'auth/session') { if (gateProof) { const gate = gateProof; gateProof = null; await gate.promise; } return { user, session: { expires_at: new Date(Date.now() + 86400000).toISOString() } }; }
    if (path === 'auth/logout') { sessions.delete(input.token); return { ok: true }; }
    const state = states.get(user.id);
    if (path === 'records' && input.method === 'POST') {
      if (input.body.text === rejectText) throw new ServiceError(400, 'invalid_record', 'Synthetic rejected original');
      if (state.receipts.has(input.receipt)) return { record: structuredClone(state.receipts.get(input.receipt)) };
      const value = record(user, input.body.text, 1, input.body.id); add(user, value); state.inserts++; state.receipts.set(input.receipt, value);
      if (loseAck) { loseAck = false; throw new Error('Synthetic lost acknowledgement'); }
      return { record: structuredClone(value) };
    }
    if (path.startsWith('records/') && input.method === 'PATCH') {
      const current = state.records.get(path.split('/')[1]);
      if (!current) throw new ServiceError(404, 'not_found', 'Synthetic removed original');
      if (current.version !== input.body.expected_version) throw new ServiceError(409, 'version_conflict', 'Changed');
      const value = { ...current, text: input.body.text, version: current.version + 1 }; add(user, value); return { record: structuredClone(value) };
    }
    if (path.startsWith('records?')) return { records: [...state.records.values()].map(value => structuredClone(value)), total: state.records.size, next_cursor: null };
    if (path.startsWith('sync?')) {
      const cursor = Number(new URL('http://fixture/' + path).searchParams.get('cursor'));
      const changes = state.changes.filter(change => change.seq > cursor); return { changes: structuredClone(changes), cursor: String(changes.at(-1)?.seq || cursor), has_more: false };
    }
    throw new Error('Unexpected fixture route: ' + path);
  }
  const account = new AccountSync({ directory, origin: 'http://127.0.0.1:34567', vault, request, activate: async value => { activateCalls.push(value); }, changed: () => {} });
  t.after(() => { account.close(); rmSync(directory, { recursive: true, force: true }); });
  return { account, users, states, record, add, vault, calls, directory, request,
    offline: value => { offline = value; }, reject: value => { rejectText = value; }, loseAck: () => { loseAck = true; },
    gateLogin: email => { const gate = deferred(); gateLogin = { email, ...gate }; return gate; },
    gateProof: () => { const gate = deferred(); gateProof = gate; return gate; }, activated: () => activateCalls };
}

test('an idle account poll does not rewrite the record cache or republish the workspace', async t => {
  const f = fixture(t);
  await f.account.login({ email: 'a@example.test', password: 'synthetic' });
  await settled(f.account);
  const store = f.account.store;
  let saves = 0, notifications = 0, checks = 0;
  const save = store.save.bind(store);
  store.save = () => { saves++; return save(); };
  f.account.changed = () => { notifications++; };
  f.account.checked = async (current, epoch) => {
    assert.equal(current, store);
    assert.equal(epoch, f.account.epoch);
    checks++;
  };
  const savedAt = store.data.cloudSync.lastSyncedAt;
  await f.account.synchronize();
  await f.account.synchronize();
  assert.equal(saves, 0, 'empty polls must not serialize and hash the full original collection');
  assert.equal(notifications, 0, 'empty polls must not reconstruct the native WebView');
  assert.equal(checks, 2, 'capability freshness must continue independently of record publication');
  assert.equal(store.data.cloudSync.lastSyncedAt, savedAt);
  const next = f.record(f.users['a@example.test'], 'Synthetic remote change');
  f.add(f.users['a@example.test'], next);
  await f.account.synchronize();
  assert.ok(saves > 0 && notifications > 0);
  const disk = JSON.parse(readFileSync(store.path, 'utf8'));
  assert.ok(disk.records.some(record => record.id === next.id));
  assert.equal(disk.cloudSync.cursor, '1');
});

test('an explicit sync waits for the existing same-account sync and its saved changes', async t => {
  const f=fixture(t), {account}=f;
  await account.login({email:'a@example.test',password:'synthetic'});
  await settled(account);
  const next=f.record(f.users['a@example.test'],'Synthetic refresh from another client');
  f.add(f.users['a@example.test'],next);
  const release=deferred(),entered=deferred();
  account.request=async(origin,path,input)=>{
    if(path.startsWith('sync?')){entered.resolve();await release.promise;}
    return f.request(origin,path,input);
  };
  const before=f.calls.filter(call=>call.path.startsWith('sync?')).length;
  const background=account.synchronize();
  await entered.promise;
  let completed=false;
  const manual=account.synchronize().then(()=>{completed=true;});
  await Promise.resolve();
  assert.equal(completed,false);
  release.resolve();
  await Promise.all([background,manual]);
  assert.equal(f.calls.filter(call=>call.path.startsWith('sync?')).length,before+1);
  assert.equal(account.store.data.records[0].id,next.id);
});

test('late login and one-use callback cannot resurrect a signed-out/replaced account', async t => {
  const f = fixture(t); await f.account.start();
  const gate = f.gateLogin('a@example.test'); const old = f.account.login({ email: 'a@example.test', password: 'synthetic' }); await tick();
  await f.account.signOut(); gate.resolve(); await assert.rejects(old); assert.equal(f.account.status, 'signed_out'); assert.equal(f.vault.value, null);
  const gate2 = f.gateLogin('a@example.test'); const stale = f.account.login({ email: 'a@example.test', password: 'synthetic' }); await tick();
  await f.account.login({ email: 'b@example.test', password: 'synthetic' }); gate2.resolve(); await assert.rejects(stale); await settled(f.account);
  assert.equal(f.account.session.user.email, 'b@example.test'); assert.equal(f.vault.value.user.email, 'b@example.test');
  await f.account.signOut(); await f.account.discover();
  const first = await f.account.oauthStart('apple'); const second = await f.account.oauthStart('google');
  await assert.rejects(f.account.oauthExchange({ attempt: first.attempt, code: 'fixture-code' }));
  await f.account.oauthCancel(second.attempt); await assert.rejects(f.account.oauthExchange({ attempt: second.attempt, code: 'fixture-code' })); assert.equal(f.account.status, 'signed_out');
});

test('latest bootstrap and sync replay preserve newer versions, exact originals and account cursor', async t => {
  const f = fixture(t); const user = f.users['a@example.test']; const original = f.record(user, '  Original\n\nline\u2028separator  ', 1); f.add(user, original);
  f.add(user, { ...original, text: 'Explicit version three', version: 3 });
  await f.account.login({ email: user.email, password: 'synthetic' }); await settled(f.account);
  const store = f.account.store; assert.equal(store.data.records.length, 1); assert.equal(store.data.records[0].version, 3); assert.equal(store.data.records[0].text, 'Explicit version three');
  assert.equal(store.data.cloudSync.cursor, '2'); assert.equal(store.data.runs.length, 0); assert.equal(store.data.agents.length, 0);
  assert.ok(!f.calls.some(call => /feedback|voice|agent\/run/.test(call.path)));
  const serialized = readFileSync(store.path, 'utf8'); assert.ok(!serialized.includes('fixture-token-')); assert.ok(!readFileSync(join(f.directory, 'account-state.json'), 'utf8').includes('synthetic'));
});

test('outbox is owner-bound and lost acknowledgements replay one stable creation', async t => {
  const f = fixture(t); const a = f.users['a@example.test'];
  await f.account.login({ email: a.email, password: 'synthetic' }); await settled(f.account); const aStore = f.account.store;
  f.offline(true); const record = { id: randomUUID(), text: 'Local original kept exactly.\n#Home Projects/Tormie', tags: ['#Home Projects/Tormie'], version: 1, versions: [], createdAt: '2026-11-09T03:00:00Z' }; aStore.data.records.push(record); f.account.queueCapture(record); await settled(f.account);
  assert.equal(aStore.data.outbox.length, 1);
  assert.deepEqual(aStore.data.outbox[0].payload.tags, record.tags);
  await f.account.signOut();
  f.offline(false); await f.account.login({ email: 'b@example.test', password: 'synthetic' }); await settled(f.account);
  assert.equal(f.account.store.data.records.length, 0); assert.equal(f.states.get(f.users['b@example.test'].id).inserts, 0);
  await f.account.signOut(); f.loseAck(); await f.account.login({ email: a.email, password: 'synthetic' }); await settled(f.account);
  assert.equal(f.account.store.data.outbox.length, 1); await f.account.synchronize(); await settled(f.account);
  assert.equal(f.account.store.data.outbox.length, 0); assert.equal(f.states.get(a.id).inserts, 1); assert.equal(f.account.store.data.records[0].text, record.text);
  const writes = f.calls.filter(call => call.path === 'records' && call.receipt); assert.equal(new Set(writes.map(call => call.receipt)).size, 1); assert.ok(writes.every(call => call.owner === a.id));
});

test('conflicts retain a separate draft until the person explicitly saves another version', async t => {
  const f = fixture(t); const user = f.users['a@example.test']; const value = f.record(user, 'Version one'); f.add(user, value);
  await f.account.login({ email: user.email, password: 'synthetic' }); await settled(f.account);
  const local = f.account.store.data.records[0];
  f.add(user, { ...value, text: 'A remote edit', version: 2 });
  f.account.queueEdit(local, 'My unsent edit'); await settled(f.account);
  const current = f.account.store.data.records[0]; assert.equal(current.text, 'A remote edit'); assert.equal(current.pendingEdit.text, 'My unsent edit'); assert.equal(current.pendingEdit.status, 'conflict');
  assert.equal(f.states.get(user.id).records.get(value.id).text, 'A remote edit');
  f.account.resolveEdit(current, current.pendingEdit.text, 2); await settled(f.account);
  assert.equal(f.account.store.data.records[0].version, 3); assert.equal(f.account.store.data.records[0].text, 'My unsent edit'); assert.equal(f.account.store.data.outbox.length, 0);
  assert.equal(f.account.store.data.editHistory[0].text, 'My unsent edit');
});

test('a second offline edit replaces the same pending draft instead of asking to finish syncing', async t => {
  const f = fixture(t); const user = f.users['a@example.test']; const value = f.record(user, 'Original words'); f.add(user, value);
  await f.account.login({ email: user.email, password: 'synthetic' }); await settled(f.account);
  f.offline(true);
  const record = f.account.store.data.records[0];
  f.account.queueEdit(record, 'First offline edit', { capturePlace: { place_text: 'Synthetic place' } }); await settled(f.account);
  assert.equal(record.pendingEdit.text, 'First offline edit');
  assert.equal(f.account.store.data.outbox.length, 1);
  f.account.queueEdit(record, 'Second offline edit'); await settled(f.account);
  assert.equal(record.pendingEdit.text, 'Second offline edit');
  assert.equal(record.pendingEdit.capturePlace.place_text, 'Synthetic place');
  assert.equal(f.account.store.data.outbox.length, 1);
  assert.equal(f.account.store.data.outbox[0].payload.text, 'Second offline edit');
  assert.equal(f.account.store.data.outbox[0].payload.capture_place.place_text, 'Synthetic place');
  assert.equal(record.pendingEdit.status, 'pending');
  f.offline(false);
  await f.account.synchronize(); await settled(f.account);
  assert.equal(f.account.store.data.outbox.length, 0);
  assert.equal(f.account.store.data.records[0].text, 'Second offline edit');
  assert.equal(f.account.store.data.records[0].version, 2);
  assert.equal(f.account.store.data.records[0].pendingEdit, undefined);
});

test('offline restoration uses only a verified unexpired owner; sign-out stays durable if Keychain clear fails', async t => {
  const f = fixture(t); const user = f.users['a@example.test']; f.add(user, f.record(user, 'Synthetic cached original'));
  await f.account.login({ email: user.email, password: 'synthetic' }); await settled(f.account); f.account.close(); f.offline(true);
  const restored = new AccountSync({ directory: f.directory, origin: f.account.origin, vault: f.vault, request: f.request, activate: async () => {}, changed: () => {} });
  t.after(() => restored.close()); await restored.start(); await settled(restored);
  assert.equal(restored.status, 'signed_in'); assert.equal(restored.syncStatus, 'offline'); assert.equal(restored.store.data.records[0].text, 'Synthetic cached original');
  f.vault.failClear = true; await restored.signOut(); const reads = f.vault.reads;
  const next = new AccountSync({ directory: f.directory, origin: f.account.origin, vault: f.vault, request: f.request, activate: async () => {}, changed: () => {} }); t.after(() => next.close());
  await next.start(); assert.equal(next.status, 'signed_out'); assert.equal(f.vault.reads, reads); assert.equal(next.store, null);
});


test('a permanently rejected capture never blocks unrelated sync and can be explicitly recovered without losing its original', async t => {
  const f = fixture(t); const user = f.users['a@example.test'];
  await f.account.login({email:user.email,password:'synthetic'}); await settled(f.account);
  const make = text => ({id:randomUUID(),text,version:1,versions:[],createdAt:new Date().toISOString()});
  f.reject('Synthetic invalid original'); const rejected = make('Synthetic invalid original');
  f.account.store.data.records.push(rejected); f.account.queueCapture(rejected); await settled(f.account);
  assert.equal(f.account.public().needsReview,1); assert.equal(rejected.syncState,'conflict');
  const allowed = make('Another valid original'); f.account.store.data.records.push(allowed); f.account.queueCapture(allowed); await settled(f.account);
  f.add(user,f.record(user,'A change from another device')); await f.account.synchronize();
  assert.equal(f.account.syncStatus,'synced'); assert.equal(f.states.get(user.id).inserts,1); assert.ok(f.account.store.data.records.some(r=>r.text==='A change from another device'));
  const replacement = f.account.recoverAsNew(rejected,'Explicitly repaired original'); await settled(f.account);
  assert.notEqual(replacement.id,rejected.id); assert.equal(rejected.text,'Synthetic invalid original');
  assert.equal(f.account.store.data.outboxHistory[0].payload.text,'Synthetic invalid original');
  assert.equal(f.account.store.data.outboxHistory[0].replacementId,replacement.id); assert.equal(f.account.public().needsReview,0);
  assert.equal(f.states.get(user.id).inserts,2); assert.equal(f.account.store.data.runs.length,0);
});


test('a remote deletion retains an offline edit and permits an explicit new card without resurrecting the removed identity', async t => {
  const f=fixture(t); const user=f.users['a@example.test']; const original=f.record(user,'Original before removal');f.add(user,original);
  await f.account.login({email:user.email,password:'synthetic'}); await settled(f.account);
  f.offline(true); f.account.queueEdit(f.account.store.data.records[0],'My separate offline edit'); await settled(f.account);
  const remote=f.states.get(user.id);remote.records.delete(original.id);remote.changes.push({seq:remote.changes.length+1,entity:'record',operation:'delete',id:original.id,data:{deleted_at:new Date().toISOString()}});
  f.offline(false);await f.account.synchronize();
  const kept=f.account.store.data.records.find(r=>r.id===original.id);assert.equal(kept.text,original.text);assert.equal(kept.remoteDeleted,true);assert.equal(kept.pendingEdit.text,'My separate offline edit');
  const recovered=f.account.recoverAsNew(kept,kept.pendingEdit.text);await settled(f.account);
  assert.notEqual(recovered.id,original.id);assert.equal(remote.records.has(original.id),false);assert.equal(remote.records.get(recovered.id).text,'My separate offline edit');
  assert.equal(f.account.store.data.outboxHistory[0].payload.text,'My separate offline edit');assert.equal(f.account.store.data.runs.length,0);
});

test('record fidelity preserves all source metadata and immutable revision snapshots', async t => {
  const f=fixture(t), user=f.users['a@example.test'];
  const first={...f.record(user,'  Original\n'),meta:{source:'synthetic',capture_context:{timezone:'Asia/Singapore'},viewing_copy:{derived:true,asset_id:randomUUID()}},assets:[{id:randomUUID(),filename:'原图.png',sha256:'ab'}]};
  f.add(user,first);await f.account.login({email:user.email,password:'synthetic'});await settled(f.account);
  let value=f.account.store.data.records[0];assert.deepEqual(value.meta,first.meta);assert.equal(value.user_id,user.id);assert.equal(value.captured_at,first.captured_at);
  f.add(user,{...first,text:'new',version:2,meta:{source:'synthetic',edited:true}});await f.account.synchronize();
  value=f.account.store.data.records[0];assert.equal(value.versions[0].text,first.text);assert.deepEqual(value.versions[0].meta,first.meta);assert.deepEqual(value.versions[0].assets,first.assets);
});

test('verified cache activates before slow proof, then null session revokes authority', async t => {
  const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);f.account.close();
  const gate=deferred();let activated=false;
  const restored=new AccountSync({directory:f.directory,origin:f.account.origin,vault:f.vault,activate:async store=>{activated=!!store;},changed:()=>{},request:async(origin,path,options)=>path==='auth/session'?gate.promise:f.request(origin,path,options)});t.after(()=>restored.close());
  const starting=restored.start();await tick();assert.equal(activated,true);assert.equal(restored.status,'signed_in');
  gate.resolve({user:null});await starting;await tick();assert.equal(restored.status,'signed_out');assert.equal(restored.store,null);assert.equal(f.vault.value,null);
});

test('daily proof persists renewed expiry without rotating bearer and coalesces parallel requests', async t => {
  const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);
  f.account.session.verifiedAt=new Date(Date.now()-86400001).toISOString();const token=f.account.session.token;
  const original=f.account.request,expiry=new Date(Date.now()+400*86400000).toISOString();let proofs=0;
  f.account.request=async(origin,path,options)=>{if(path==='auth/session'){proofs++;return {user:f.account.session.user,session:{expires_at:expiry}};}return original(origin,path,options);};
  await Promise.all([f.account.signedInRequest('records?limit=1'),f.account.signedInRequest('records?limit=2')]);
  assert.equal(proofs,1);assert.equal(f.vault.value.expiresAt,expiry);assert.equal(f.vault.value.token,token);
  await f.account.signedInRequest('records?limit=3');assert.equal(proofs,1);
});

test('mismatch, revoked proof, expired cache and late renewal never restore another account', async t => {
 for(const mode of ['mismatch','revoked','expired','late']) {
  const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);
  if(mode==='expired') {f.account.close();f.vault.value.expiresAt='2000-01-01T00:00:00Z';const restored=new AccountSync({directory:f.directory,origin:f.account.origin,vault:f.vault,request:f.request,activate:async()=>{},changed:()=>{}});t.after(()=>restored.close());await restored.start();assert.equal(restored.status,'signed_out');continue;}
  f.account.session.verifiedAt='2000-01-01T00:00:00Z';const gate=deferred(),request=f.account.request;
  f.account.request=async(origin,path,options)=>path==='auth/session'?(mode==='late'?gate.promise:mode==='mismatch'?{user:f.users['b@example.test']}:{user:null}):request(origin,path,options);
  const pending=f.account.signedInRequest('records?limit=1');
  if(mode==='late'){await tick();await f.account.signOut();gate.resolve({user:f.users['a@example.test'],session:{expires_at:new Date(Date.now()+400*86400000).toISOString()}});}
  await assert.rejects(pending);assert.equal(f.account.status,'signed_out');assert.equal(f.vault.value,null);assert.equal(f.account.store,null);
 }
});

test('direct auth-session null response revokes even inside daily verification interval',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);const original=f.account.request;
 f.account.request=async(origin,path,options)=>path==='auth/session'?{user:null}:original(origin,path,options);
 await assert.rejects(f.account.signedInRequest('auth/session'));assert.equal(f.account.status,'signed_out');
});

test('a cache without a verified email cannot grant offline authority',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);f.account.close();delete f.vault.value.verifiedEmail;delete f.vault.value.user.email;f.offline(true);
 const restored=new AccountSync({directory:f.directory,origin:f.account.origin,vault:f.vault,request:f.request,activate:async()=>{},changed:()=>{}});t.after(()=>restored.close());await restored.start();assert.equal(restored.status,'signed_out');assert.equal(restored.store,null);
});

test('logout wins an in-flight Keychain expiry save and a stale 401 cannot sign out the replacement owner',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);f.account.session.verifiedAt='2000-01-01T00:00:00Z';
 const gate=deferred(),arrived=deferred(),save=f.vault.save.bind(f.vault);let delay=true;
 f.vault.save=async value=>{if(delay){delay=false;arrived.resolve();await gate.promise;}await save(value);};
 const pending=f.account.signedInRequest('records?limit=1');await arrived.promise;const logout=f.account.signOut();gate.resolve();await logout;await assert.rejects(pending);assert.equal(f.vault.value,null);
 await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);const request=f.account.request,stale=deferred(),started=deferred();
 f.account.request=async(origin,path,options)=>{if(path==='records?limit=1'){started.resolve();return stale.promise;}return request(origin,path,options);};
 const old=f.account.signedInRequest('records?limit=1');await started.promise;await f.account.login({email:'b@example.test',password:'synthetic'});stale.resolve(Promise.reject(new ServiceError(401,'session_expired','Synthetic stale rejection')));await assert.rejects(old);assert.equal(f.account.session.user.email,'b@example.test');assert.equal(f.vault.value.user.email,'b@example.test');
});

test('verified cache restoration does not wait for a redundant Keychain write',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);f.account.close();f.offline(true);const gate=deferred();f.vault.save=async()=>gate.promise;
 const restored=new AccountSync({directory:f.directory,origin:f.account.origin,vault:f.vault,request:f.request,activate:async()=>{},changed:()=>{}});t.after(()=>restored.close());const started=restored.start();await tick();const status=restored.status;gate.resolve();await started;assert.equal(status,'signed_in');
});

test('logout at verification await boundary cannot dispatch the old account request',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);
 const original=f.account.verifySession.bind(f.account);let replaced=false;
 f.account.verifySession=async(...args)=>{await original(...args);if(!replaced){replaced=true;await f.account.signOut();}};
 const count=f.calls.filter(call=>call.path==='records?limit=1').length;
 await assert.rejects(f.account.signedInRequest('records?limit=1'));
 assert.equal(f.calls.filter(call=>call.path==='records?limit=1').length,count);
});
test('an open offline workspace loses active authority when its verified expiry passes',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);const store=f.account.store;f.offline(true);f.account.session.expiresAt='2000-01-01T00:00:00Z';
 await f.account.synchronize();assert.equal(f.account.status,'signed_out');assert.equal(f.account.store,null);assert.ok(store.data.owner);assert.equal(f.vault.value,null);
});
test('forced same-session verification refreshes linked-provider metadata without rotating token',async t=>{
 const f=fixture(t);await f.account.login({email:'a@example.test',password:'synthetic'});await settled(f.account);const token=f.account.session.token,request=f.account.request;
 f.account.request=async(origin,path,options)=>path==='auth/session'?{user:{...f.account.session.user,providers:['email','google']},session:{expires_at:f.account.session.expiresAt}}:request(origin,path,options);
 await f.account.verifySession(f.account.epoch,true);assert.deepEqual(f.account.public().user.providers,['email','google']);assert.deepEqual(f.vault.value.user.providers,['email','google']);assert.equal(f.account.session.token,token);
});

test('same-version voice progress updates without a stale page rolling it back',async()=>{
 const {mergeRemoteRecord}=await import('../account-sync.mjs');
 const id='10000000-0000-4000-8000-000000000001',user='20000000-0000-4000-8000-000000000001';
 const base={id,user_id:user,text:'Synthetic caption',version:2,kind:'audio',created_at:'2026-11-11T00:00:00Z',voice_processing:{id:'synthetic-job',status:'queued',updated_at:'2026-11-11T00:00:01Z'}};
 const store={data:{owner:{id:user},records:[],outbox:[]}};mergeRemoteRecord(store,base,1);mergeRemoteRecord(store,{...base,voice_processing:{...base.voice_processing,status:'processing',updated_at:'2026-11-11T00:00:02Z'}},2);
 assert.equal(store.data.records[0].voice_processing.status,'processing');mergeRemoteRecord(store,base);assert.equal(store.data.records[0].voice_processing.status,'processing');assert.equal(store.data.records[0].version,2);assert.equal(store.data.records[0].versions.length,0);mergeRemoteRecord(store,{...base,voice_processing:{...base.voice_processing,status:'failed',updated_at:'2026-11-11T00:00:03Z'}},3);mergeRemoteRecord(store,{...base,voice_processing:{...base.voice_processing,status:'processing',updated_at:'2026-11-11T00:00:03Z'}});assert.equal(store.data.records[0].voice_processing.status,'failed');
});

test('T-11 a retry supersedes an older failure and undo clears both jobs',()=>{
 const id=randomUUID(),user=randomUUID(),updated_at='2026-12-01T12:00:00Z';
 const store={data:{owner:{id:user},records:[],outbox:[]}};
 const original={id,user_id:user,text:'Synthetic',version:2,kind:'audio',updated_at};
 const job={id:randomUUID(),record_id:id,expected_version:2,status:'failed',attempt:1,updated_at};
 const retry={...job,id:randomUUID(),status:'processing',attempt:2};
 mergeRemoteRecord(store,{...original,voice_processing:job},1);
 mergeRemoteRecord(store,{...original,voice_processing:retry},2);
 mergeRemoteRecord(store,{...original,voice_processing:job});
 assert.deepEqual(store.data.records[0].voice_processing,retry);
 store.data.records[0].pendingEdit={text:'Unpublished caption'};
 mergeRemoteRecord(store,{...original,updated_at:'2026-12-01T12:01:00Z'},3);
 mergeRemoteRecord(store,{...original,voice_processing:retry});
 const [record]=store.data.records;
 assert.equal(record.voice_processing,undefined);
 assert.equal(record.pendingEdit.text,'Unpublished caption');
 assert.equal(record.cloudSeq,3);
});

test('local Try provenance survives cloud replacements and is never inferred from another synced example',()=>{
 const local=randomUUID(),synced=randomUUID(),store={data:{records:[{id:local,text:'Local trial',version:1,localDemo:true,synthetic:true,cloud:true,syncState:'pending'}]}};
 const source={text:'Example',version:1,meta:{source:'macos-example'},captured_at:new Date().toISOString()};
 mergeRemoteRecord(store,{...source,id:local});mergeRemoteRecord(store,{...source,id:local,version:2});
 mergeRemoteRecord(store,{...source,id:synced,localDemo:true});
 assert.equal(store.data.records[0].id,local);assert.equal(store.data.records[0].localDemo,true);assert.equal(store.data.records[0].syncState,'synced');
 assert.equal(store.data.records[1].id,synced);assert.equal(store.data.records[1].synthetic,true);assert.equal(store.data.records[1].localDemo,undefined);
});

test('an edited recording retries consent against its acknowledged note version and original',async t=>{
  const {account}=fixture(t);
  await account.login({email:'a@example.test',password:'synthetic'});
  await settled(account);
  const store=account.store,epoch=account.epoch;
  const recordId=randomUUID(), assetId=randomUUID(), receipt=randomUUID();
  store.data.noteEditTranscriptions={[receipt]:{recordId,version:2,assetIds:[assetId]}};
  const attempts=[];
  account.signedInRequest=async (path,options)=>{
    attempts.push({path,options});
    if(attempts.length===1)throw new ServiceError(403,'voice_consent_required','Synthetic consent is missing.');
    return {};
  };
  await account.flushEditTranscriptions(store,epoch);
  assert.ok(store.data.noteEditTranscriptions[receipt]);
  await account.flushEditTranscriptions(store,epoch);
  const expected={path:'records/'+recordId+'/transcription',options:{method:'POST',body:{expected_version:2,asset_ids:[assetId]},requireUnrestored:true,receipt:'edit-transcription-'+receipt}};
  assert.deepEqual(attempts,[expected,expected]);
  assert.deepEqual(store.data.noteEditTranscriptions,{});
  const expected_updated_at='2026-12-25T05:16:26.024Z', second=randomUUID();
  store.data.noteEditTranscriptions={[second]:{recordId,version:2,expected_updated_at,assetIds:[assetId]}};
  await account.flushEditTranscriptions(store,epoch);
  assert.deepEqual(attempts[2].options,{method:'POST',body:{expected_version:2,asset_ids:[assetId],expected_updated_at},
    receipt:'edit-transcription-'+second});
});

test('only a fresh reviewed capture carries the task intent through the durable Mac outbox',async t=>{
  const f=fixture(t),account=f.account;
  await account.start();await account.login({email:'a@example.test',password:'synthetic'});await settled(account);
  const note=()=>({id:randomUUID(),text:'Synthetic original',createdAt:new Date().toISOString(),version:1});
  account.queueCapture(note(),'macos',true,{deferSync:true,taskCapture:'new'});
  account.queueCapture(note(),'macos',true,{deferSync:true,taskCapture:'digest'});
  account.queueCapture(note(),'macos',false,{deferSync:true});
  assert.deepEqual(account.store.data.outbox.map(x=>x.payload.task_capture),['new','digest',undefined]);
});

test('Mac keeps confirmed Library shortcuts per account and rediscovers them after a failed startup read', async t => {
  const f = fixture(t);
  const caps = {desktop_application:true,shared_library:true,library_pages:true,note_words:true};
  const respond = (origin,path,options) => path === 'config' ? {capabilities:caps} : f.request(origin,path,options);
  f.account.request = respond;
  await f.account.discover();
  await f.account.login({email:'a@example.test',password:'synthetic'});
  await settled(f.account);
  f.account.close();

  const retry = deferred();
  let attempts = 0;
  const restored = new AccountSync({
    directory:f.directory, origin:f.account.origin, vault:f.vault,
    changed:()=>{}, activate:async()=>{},
    request:async(origin,path,options)=>{
      if (path !== 'config') return f.request(origin,path,options);
      if (++attempts === 1) throw new Error('Synthetic startup disconnect');
      if (attempts === 2) return retry.promise;
      return {capabilities:{}};
    },
  });
  t.after(()=>restored.close());
  await restored.start();
  await tick();
  await settled(restored);
  assert.equal(attempts,2);
  assert.equal(restored.public().capabilities.note_words,true);
  assert.equal(restored.public().capabilities.library_pages,true);
  await restored.synchronize();
  assert.equal(attempts,2,'no duplicate requests during recovery');
  retry.resolve({capabilities:caps});
  await tick();
  assert.equal(restored.configuration.capabilities.note_words,true);
  await restored.discover();
  assert.equal(restored.public().capabilities.note_words,undefined);
  assert.equal(restored.store.data.offlineCapabilities.library_pages,undefined);
});

test('synced derived attachment text reaches offline records and deletion removes it', async t => {
  const f = fixture(t), user = f.users['a@example.test'], assetId = randomUUID();
  const note = { ...f.record(user, '材料附件'), assets: [{ id: assetId, filename: 'report.pdf', mime_type: 'application/pdf' }] };
  const state = f.states.get(user.id);
  state.changes.push({ seq: state.changes.length + 1, entity: 'asset_text', id: assetId, operation: 'upsert',
    data: { asset_id: assetId, user_id: user.id, provider: 'pdf-text', text: 'Synthetic 蓝莓预算报告' } });
  f.add(user, note);
  await f.account.login({ email: user.email, password: 'synthetic' });
  await settled(f.account);
  const store = f.account.store;
  assert.equal(store.data.assetTexts[assetId].text, 'Synthetic 蓝莓预算报告');
  assert.equal(store.data.records.find(record => record.id === note.id).assets[0].derived_text, 'Synthetic 蓝莓预算报告');
  const { searchRecords } = await import('../../web/mac-note-search-model.mjs');
  assert.deepEqual(searchRecords(store.data.records, { query: '蓝莓' }).map(record => record.id), [note.id]);
  state.changes.push({ seq: state.changes.length + 1, entity: 'asset_text', id: assetId, operation: 'delete',
    data: { asset_id: assetId, user_id: user.id } });
  await f.account.synchronize();
  await settled(f.account);
  assert.equal(store.data.assetTexts[assetId], undefined);
  assert.equal('derived_text' in store.data.records.find(record => record.id === note.id).assets[0], false);
  assert.deepEqual(searchRecords(store.data.records, { query: '蓝莓' }), []);
});
