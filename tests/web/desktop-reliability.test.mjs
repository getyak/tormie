import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {AccountSync} from '../../apps/macos-prototype/account-sync.mjs';
import {LocalStore} from '../../apps/macos-prototype/local-store.mjs';
import {TormieAPI} from '../../apps/web/api.mjs';
import {WorkspaceDelivery} from '../../apps/web/workspace-delivery.mjs';
import {WorkspaceDrafts} from '../../apps/web/workspace-drafts.mjs';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {createPreviewServer, closePreviewServer} from '../../scripts/serve.mjs';

function mac(t) {
  const directory = mkdtempSync(join(tmpdir(), 'mac-sync-eval-'));
  const owner = crypto.randomUUID();
  const store = new LocalStore(directory);
  Object.assign(store.data, {owner: {id: owner}, outbox: [], cloudSync: {cursor:'0', ready:true}});
  store.save();
  const account = new AccountSync({directory, origin:'http://127.0.0.1:9', changed() {}, activate:async () => {}});
  Object.assign(account, {session:{user:{id:owner}}, store, status:'signed_in', configuration:{}});
  t.after(() => { account.close(); rmSync(directory, {recursive:true, force:true}); });
  const record = {id:crypto.randomUUID(), user_id:owner, text:'Synthetic peer note', created_at:new Date().toISOString(), version:1};
  const change = {entity:'record', id:record.id, operation:'upsert', seq:7, data:record};
  return {account, store, change, reopen:() => new LocalStore(directory).data};
}

test('MAC-01 retry a failed page commit from the last durable cursor, including gaps', async t => {
  const {account, store, change, reopen} = mac(t);
  const cursors = [];
  account.signedInRequest = async path => {
    const cursor = new URL(path, account.origin).searchParams.get('cursor');
    cursors.push(cursor);
    return {changes:cursor === '0' ? [change] : [], cursor:'7', has_more:false};
  };
  const save = store.save.bind(store);
  store.save = () => { throw new Error('Synthetic full disk'); };
  await account.synchronize();
  assert.equal(store.data.cloudSync.cursor, '0');
  assert.equal(reopen().cloudSync.cursor, '0');
  assert.notEqual(account.syncStatus, 'synced');
  store.save = save;
  await account.synchronize();
  await account.synchronize();
  assert.deepEqual(cursors, ['0','0','7']);
  assert.equal(reopen().cloudSync.cursor, '7');
  assert.deepEqual(reopen().records.map(r => r.id), [change.id]);
});

test('MAC-02 reject cursor jumps, duplicate/reversed events and mismatched originals before merge', async t => {
  const {account, store, change, reopen} = mac(t);
  for (const changes of [[], [change,change], [change,{...change,seq:3}], [{...change,seq:5}],
                         [{...change,id:crypto.randomUUID()}]]) {
    account.signedInRequest = async () => ({changes, cursor:'7', has_more:false});
    await account.synchronize();
    assert.equal(store.data.cloudSync.cursor, '0');
    assert.equal(reopen().cloudSync.cursor, '0');
    assert.equal(store.data.records.length, 0);
    assert.notEqual(account.syncStatus, 'synced');
  }
});

test('MAC-03 a capture 503 does not suppress pulls or retire the original', async t => {
  const {account, store, change, reopen} = mac(t);
  const id = crypto.randomUUID(), receipt = crypto.randomUUID(), keys = [];
  store.data.outbox = [{id, recordId:id, kind:'create', payload:{id,text:'Synthetic queued note'}, receipt, status:'pending'}];
  store.save();
  let reads = 0;
  account.signedInRequest = async (path, options) => {
    if (path.startsWith('sync?')) return {changes:++reads === 1 ? [change] : [], cursor:'7', has_more:false};
    keys.push(options.receipt);
    throw Object.assign(new Error('Synthetic outage'), {status:503});
  };
  for (let i=0;i<3;i++) await account.synchronize();
  assert.equal(reads, 3);
  assert.deepEqual(keys, [receipt,receipt,receipt]);
  assert.equal(reopen().records[0].id, change.id);
  assert.equal(reopen().outbox[0].receipt, receipt);
  assert.notEqual(account.syncStatus, 'synced');
});

test('MAC-04 a foreign delete or mismatched detail cannot commit a cursor', async t => {
  const {account, store, change, reopen} = mac(t);
  let removals = 0;
  account.removed = async () => { removals++; };
  for (const event of [
    {...change, operation:'delete', data:{id:change.id, user_id:crypto.randomUUID()}},
    {...change, data:{id:change.id}},
  ]) {
    account.signedInRequest = async path => path.startsWith('sync?')
      ? {changes:[event], cursor:'7', has_more:false}
      : {record:{...change.data, id:crypto.randomUUID()}};
    await account.synchronize();
    assert.equal(removals, 0);
    assert.equal(store.data.records.length, 0);
    assert.equal(store.data.cloudSync.cursor, '0');
    assert.equal(reopen().cloudSync.cursor, '0');
    assert.notEqual(account.syncStatus, 'synced');
  }
});

function desktop(t, request) {
  let queue;
  const identity = {origin:'https://synthetic.invalid', userId:crypto.randomUUID(), generation:1};
  const getIdentity = () => identity;
  const drafts = new WorkspaceDrafts({getIdentity, adapter:{
    read:async () => structuredClone(queue), save:async (_, value) => { queue = structuredClone(value); }
  }});
  const make = () => {
    const delivery = WorkspaceDelivery({getIdentity,drafts,request});
    t.after(() => delivery.dispose());
    return delivery;
  };
  return {make, identity};
}

test('DESK-01 retained copies preserve media and do not compete for active slots', async t => {
  let calls = 0;
  const {make} = desktop(t, async () => {
    calls++;
    throw Object.assign(new Error('Synthetic rejection'), {status:422});
  });
  const delivery = make();
  for (let i=0;i<100;i++) {
    const item = await delivery.enqueueMessage({body:{conversation_id:crypto.randomUUID(),text:'Synthetic '+i},
      media:i ? [] : [{blob:new Blob(['synthetic original'], {type:'audio/wav'}),filename:'synthetic.wav'}]});
    await delivery.flushMessages(item.id);
    await delivery.withdraw(item.id);
  }
  await delivery.enqueueRecord({body:{text:'Synthetic new note'}});
  await delivery.flush();
  const items = await delivery.list();
  assert.equal(calls, 101);
  assert.equal(items.filter(item => item.status === 'withdrawn').length, 100);
  assert.equal(await items[0].media[0].blob.text(), 'synthetic original');
});

test('DESK-02 concurrent drains honor backoff and stop at conflict', async t => {
  let calls = 0;
  const {make} = desktop(t, async () => {
    calls++;
    throw Object.assign(new Error('Synthetic error'), {status:calls === 1 ? 503 : 409, retryAfterMs:5000});
  });
  const a = make(), b = make();
  const item = await a.enqueueRecord({body:{text:'Synthetic queued record'}});
  const start = Date.now();
  await Promise.all([a.flush(),b.flush()]);
  assert.equal(calls, 1);
  assert.ok((await a.list())[0].retryAt >= start + 5000);
  await b.retry(item.id);
  await b.flush();
  await a.flush();
  assert.equal(calls, 2);
  assert.equal((await a.list())[0].error.permanent, true);
});

test('DESK-03 delayed retries cannot cross a session generation', async t => {
  const callbacks = [];
  t.mock.method(globalThis, 'setTimeout', (task, delay) => { callbacks.push({task, delay}); return 1; });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  let calls = 0;
  const {make,identity} = desktop(t, async () => {
    calls++;
    throw Object.assign(new Error('Synthetic 503'), {status:503});
  });
  const delivery = make();
  await delivery.enqueueRecord({body:{text:'Synthetic first owner'}});
  await delivery.flush();
  assert.equal(callbacks.length, 1);
  assert.ok(callbacks[0].delay > 0);
  identity.generation++;
  callbacks[0].task();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
});

test('DESK-04 Notes and Chat keep independent retry deadlines', async t => {
  const timers = new Map();
  t.mock.method(globalThis, 'setTimeout', (task, delay) => { timers.set(task, delay); return task; });
  t.mock.method(globalThis, 'clearTimeout', task => timers.delete(task));
  const {make} = desktop(t, async () => {
    throw Object.assign(new Error('Synthetic outage'), {status:503, retryAfterMs:5000});
  });
  const delivery = make();
  await delivery.enqueueRecord({body:{text:'Synthetic pending note'}});
  await delivery.enqueueMessage({body:{conversation_id:crypto.randomUUID(), text:'Synthetic pending message'}, automaticRetry:true});
  await delivery.flush();
  assert.equal(timers.size, 2);
  assert.ok(Math.max(...timers.values()) > 4000);
  delivery.dispose();
  assert.equal(timers.size, 0);
});

test('WEB-01 foreground Notes recovers from a 503 with one stable request and no reload', {timeout:45000}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'web-sync-eval-'));
  const app = createApplication({config:configuration({TORMIE_DATA_DIR:directory, TORMIE_AI_PROVIDER:'none'})});
  const server = createPreviewServer({application:app});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => { await closePreviewServer(server,app); rmSync(directory,{recursive:true,force:true}); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const email = 'recovery@example.invalid', password = 'synthetic-password';
  const response = await fetch(origin+'/api/v1/auth/email/register', {method:'POST',
    headers:{'Content-Type':'application/json', Origin:origin}, body:JSON.stringify({email,password})});
  assert.equal(response.status,201);
  const {user} = await response.json();
  app.onboarding.save(user.id,{expected_version:app.onboarding.get(user.id).version,status:'skipped',step:'finish'},'synthetic-'+user.id);
  const browser = await chromium.launch({headless:true, channel:process.env.TORMIE_EVAL_CHROME_CHANNEL});
  t.after(() => browser.close());
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#authEmail').fill(email);
  await page.locator('#authPassword').fill(password);
  await page.locator('#authSubmit').click();
  await page.locator('[data-card-nav="records"]').waitFor();
  const attempts = [];
  const endpoint = /\/api\/v1\/(library\/captures|records)$/;
  await page.route(endpoint, route => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    attempts.push({key:req.headers()['idempotency-key'], body:req.postData()});
    if (attempts.length === 1) return route.fulfill({status:503,json:{error:{message:'Synthetic outage'}}});
    return route.continue();
  });
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
  const editor = page.getByRole('textbox',{name:'New record',exact:true});
  await editor.click();
  await page.keyboard.insertText('Synthetic foreground retry');
  const saved = page.waitForResponse(r => endpoint.test(r.url()) && r.request().method() === 'POST' && r.ok());
  await page.locator('[data-capture-save]').click();
  const result = await (await saved).json();
  await page.waitForFunction(async userId => {
    const {WorkspaceDrafts} = await import('/workspace-drafts.mjs');
    const queue = await new WorkspaceDrafts({userId}).read('workspace-delivery-v1');
    return queue?.items.length === 0;
  }, user.id);
  assert.equal(attempts.length,2);
  assert.ok(attempts[0].key);
  assert.deepEqual(attempts[1],attempts[0]);
  const sent = JSON.parse(attempts[0].body);
  assert.equal(sent.text.trim(), 'Synthetic foreground retry');
  assert.equal(result.record.text, sent.text);
  assert.equal(result.record.id, sent.id);
});

test('WEB-02 the HTTP adapter honors Retry-After seconds and dates only when valid', async t => {
  const api = new TormieAPI();
  api.bindUser(crypto.randomUUID());
  const now = Date.UTC(2026,11,20);
  t.mock.method(Date, 'now', () => now);
  let header;
  t.mock.method(globalThis, 'fetch', async () => Response.json({error:{message:'Synthetic backoff'}},
    {status:429,headers:{'Retry-After':header}}));
  for (const [value, delay] of [['17',17000], [new Date(now+23000).toUTCString(),23000],
      ['invalid',undefined], [new Date(now-1000).toUTCString(),undefined]]) {
    header = value;
    await assert.rejects(api.request('/records'), error => error.status === 429 && error.retryAfterMs === delay);
  }
});
