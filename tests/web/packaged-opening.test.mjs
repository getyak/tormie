import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {packageRuntime,verifyRuntime} from '../../scripts/ops/runtime-package.mjs';

test('packaged Web reopens from public assets and verifies a fresh session before reading Notes', async t=>{
  const temp=await mkdtemp(join(tmpdir(),'tormie-opening-')),destination=join(temp,'runtime');
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const packed=await packageRuntime({sourceRoot:process.cwd(),destination});
  assert.deepEqual(await verifyRuntime({directory:destination}),{verified:true,...packed});
  const optimized=join(destination,'apps/web/optimized');
  const assetsList=JSON.parse(await readFile(join(optimized,'assets.json'),'utf8'));
  const settings=assetsList.find(file=>/^account-settings-[a-f0-9]+\.css$/.test(file));
  const wave=assetsList.find(file=>/^wave-[a-f0-9]+\.webp$/.test(file));
  assert.ok(settings && wave);
  assert.ok((await readFile(join(optimized,settings),'utf8')).includes('/'+wave));
  const {createPreviewServer}=await import(pathToFileURL(join(destination,'scripts/serve.mjs')));
  const user={id:crypto.randomUUID(),email:'synthetic@example.invalid'};
  const note={id:crypto.randomUUID(),user_id:user.id,kind:'text',text:'Synthetic public shell check',version:1,captured_at:new Date().toISOString()};
  const workspace={capabilities:{desktop_application:true,shared_workspace:true},auth:{providers:{email:true}}};
  const reads=[],assets=[],errors=[];
  let signedIn=true;
  const server=createPreviewServer({application:{config:{},handle(req,res){
    const path=new URL(req.url,'http://localhost').pathname.slice('/api/v1/'.length);
    reads.push([path,req.headers['x-tormie-user-id']]);
    const body=path==='auth/session'?{user:signedIn?user:null,workspace}:path==='config'?workspace:
      path==='records'?{records:[note],total:1}:{agents:[],work:[]};
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(body));
  }}});
  server.on('request',req=>{if(!req.url.startsWith('/api/'))assets.push(req.url);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const html=await (await fetch(origin)).text();
  const css=html.match(/href="(\/notes-[a-f0-9]+\.css)"/)[1];
  assert.match((await fetch(origin+css)).headers.get('cache-control'),/public,.*immutable/);
  for(const path of ['/','/sw.js','/api/v1/config'])assert.match((await fetch(origin+path)).headers.get('cache-control'),/no-store/);
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.getByText(note.text,{exact:true}).first().waitFor();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  assert.deepEqual(reads.filter(([p])=>p==='records'),[['records',user.id]]);
  assert.equal(assets.some(url=>/^\/(account-settings|account-devices|editor-|vendor\/vditor)/.test(url)),false);
  await page.locator('#accountButton').click();
  await page.locator('[data-settings-section="capture"]').waitFor();
  assert.ok(assets.some(p=>p.startsWith('/account-settings-')));
  assert.ok(!assets.includes('/account-devices.css'));
  signedIn=false;
  assets.length=reads.length=0;
  await page.reload();
  await page.locator('#authForm').waitFor();
  assert.equal(await page.getByText(note.text,{exact:true}).count(),0);
  assert.equal(reads.filter(([p])=>p==='auth/session').length,1);
  assert.ok(!reads.some(([p])=>p==='records'));
  assert.deepEqual(assets.filter(url=>url==='/'||url.startsWith('/part-')||url.startsWith('/workspace-')||url===css),[]);
  const entries=await page.evaluate(async()=>Promise.all((await caches.keys()).map(async k=>(await(await caches.open(k)).keys()).map(r=>new URL(r.url).pathname))));
  assert.ok(entries.flat().includes(css));
  assert.ok(!entries.flat().some(path=>path.startsWith('/api/')));
  assert.deepEqual(errors,[]);
});

test('same-tab snapshots wait for identity, revalidate by revision, and retire after sign-out',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'tormie-speed-')),destination=join(temp,'runtime');
  t.after(()=>rm(temp,{recursive:true,force:true}));
  await packageRuntime({sourceRoot:process.cwd(),destination});
  const {createPreviewServer}=await import(pathToFileURL(join(destination,'scripts/serve.mjs')));
  const a={id:crypto.randomUUID(),email:'a@example.invalid'},b={id:crypto.randomUUID(),email:'b@example.invalid'};
  const session={expires_at:new Date(Date.now()+36e5).toISOString()};
  let confirmations=0,fullSessions=0;
  let user=a,revision='a'.repeat(64),authWait,pageWait,reads=[],assets=[];
  const note={id:crypto.randomUUID(),user_id:a.id,kind:'text',text:'Synthetic opening A',version:1,captured_at:new Date().toISOString()};
  const workspace={capabilities:{desktop_application:true,shared_workspace:true},auth:{providers:{email:true}}};
  const server=createPreviewServer({application:{config:{},async handle(req,res){
    const url=new URL(req.url,'http://localhost'),path=url.pathname.slice('/api/v1/'.length);
    let body={agents:[],work:[]};
    if(path==='auth/session'){
      await authWait?.promise;
      body=user?{user,session:{...session,realm:origin},workspace}:{user:null};
      const tag=createHash('sha256').update(JSON.stringify(body)).digest('hex');
      if(user && req.headers['x-tormie-if-session']===tag){
        confirmations++;
        return res.writeHead(204,{'X-Tormie-Session-Revision':tag,'Cache-Control':'private, no-store'}).end();
      }
      fullSessions++;
    }
    if(path==='config')body=workspace;
    if(path==='records'){
      const owner=req.headers['x-tormie-user-id'];
      const params=Object.fromEntries(url.searchParams);
      reads.push({owner,...params});
      if(!user||owner!==user.id)return res.writeHead(409,{'Content-Type':'application/json'}).end(JSON.stringify({error:{code:'user_context_mismatch'}}));
      await pageWait?.promise;
      body=params.if_revision===revision?{unchanged:true,notes_revision:revision}:
        {records:params.cursor?[]:[note],total:1,notes_revision:revision};
    }
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(body));
  }}});
  server.on('request',req=>{if(!req.url.startsWith('/api/'))assets.push(req.url);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{authWait?.resolve();pageWait?.resolve();server.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext(),page=await context.newPage(),errors=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  async function until(predicate){
    const deadline=Date.now()+10000;
    while(!await predicate()){
      if(Date.now()>deadline)throw Error('Expected storage state was not reached.');
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  }
  const snapshot=async count=>until(()=>page.evaluate(async expected=>{
    const db=await new Promise(resolve=>{const req=indexedDB.open('tormie-opening-v1');req.onsuccess=()=>resolve(req.result);});
    try{
      if(!db.objectStoreNames.contains('pages'))return false;
      const entries=await new Promise(resolve=>{const req=db.transaction('pages').objectStore('pages').getAll();req.onsuccess=()=>resolve(req.result);});
      return entries.length===expected&&entries.every(row=>row.bytes instanceof ArrayBuffer&&!new TextDecoder().decode(row.bytes).includes('Synthetic opening'));
    }finally{db.close();}
  },count));
  await page.goto(origin);
  await page.getByText(note.text,{exact:true}).first().waitFor();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await snapshot(1);
  assert.equal(reads[0].limit,'12');
  await until(()=>assets.some(url=>url.startsWith('/conversation-')));
  await until(()=>assets.some(url=>url.startsWith('/editor-index-')));
  // A fresh tab can start a bound read while its own session is pending.
  // Even a complete response must stay hidden until that session agrees.
  const sibling=await page.context().newPage();
  authWait=Promise.withResolvers();
  const siblingPage=sibling.waitForResponse(r=>r.url().includes('/api/v1/records?limit=12'),{timeout:10000});
  await sibling.goto(origin,{waitUntil:'commit'});
  await (await siblingPage).finished();
  assert.equal(reads.at(-1).owner,a.id);
  assert.equal(await sibling.locator('[data-record]').count(),0);
  authWait.resolve();
  await sibling.getByText(note.text,{exact:true}).first().waitFor();
  await sibling.close();
  authWait=Promise.withResolvers();pageWait=Promise.withResolvers();
  const req=page.waitForRequest(r=>r.url().includes('if_revision='));
  await page.reload({waitUntil:'commit'});await req;
  assert.equal(await page.locator('[data-record]').count(),0);
  authWait.resolve();
  await page.locator('[data-record]').first().waitFor();
  await page.waitForFunction(()=>performance.getEntriesByName('tormie:notes-frame').length===1);
  assert.equal(confirmations,1);
  assert.equal(reads.at(-1).if_revision,revision);
  assert.equal(reads.at(-1).owner,a.id);
  pageWait.resolve();
  await page.locator('[data-note-cache]').waitFor({state:'hidden'});
  await page.context().setOffline(true);
  await page.reload({waitUntil:'commit'});
  await page.getByRole('button',{name:'Read cached notes offline'}).click();
  await page.locator('[data-offline-reader] [data-record]').first().waitFor();
  assert.match(await page.locator('[data-offline-reader]').innerText(),/Synthetic opening A/);
  assert.equal(await page.locator('textarea,[contenteditable=true]').count(),0);
  user=b;revision='b'.repeat(64);
  Object.assign(note,{user_id:b.id,id:crypto.randomUUID(),text:'Synthetic opening B'});
  await page.context().setOffline(false);
  await page.getByText(note.text,{exact:true}).first().waitFor();
  assert.equal(await page.getByText('Synthetic opening A',{exact:true}).count(),0);
  await snapshot(1);
  // Simulate storage eviction between navigations. A matching session tag
  // alone cannot supply identity or Notes. Both must be read live again.
  await page.waitForFunction(()=>!!JSON.parse(sessionStorage.getItem('tormie.opening.tab.v1'))?.revision);
  await page.goto(origin+'/api/v1/config');
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase('tormie-opening-v1');
    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(request.error);
  }));
  const before={confirmations,fullSessions};
  await page.goto(origin);
  await page.getByText(note.text,{exact:true}).first().waitFor();
  assert.equal(confirmations,before.confirmations+1);
  assert.equal(fullSessions,before.fullSessions+1);
  assert.equal(reads.at(-1).owner,b.id);
  assert.equal(reads.at(-1).if_revision,undefined);
  await snapshot(1);
  // A remote sign-out can land after the speculative read but before
  // discovery completes. Discard even a successful, previously owned page.
  const signedOut=await context.newPage();
  authWait=Promise.withResolvers();
  const early=signedOut.waitForResponse(r=>r.url().includes('/api/v1/records?limit=12'),{timeout:10000});
  await signedOut.goto(origin,{waitUntil:'commit'});
  const initial=await early;
  await initial.finished();
  assert.equal(initial.status(),200);
  assert.equal(await signedOut.locator('[data-record]').count(),0);
  user=null;
  authWait.resolve();
  await signedOut.locator('#authForm').waitFor();
  assert.equal(await signedOut.locator('[data-record]').count(),0);
  await signedOut.close();
  await page.reload();
  await page.locator('#authForm').waitFor();
  await snapshot(0);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('tormie.opening.tab.v1')),null);
  assert.deepEqual(errors,[]);
});
