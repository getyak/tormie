import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import {MovingDayState} from '../onboarding-state.mjs';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
async function fixture(t,engine,{reducedMotion='no-preference',webgl=true,signedOut=false}={}){
 const root=mkdtempSync(join(tmpdir(),'tormie-paper-'));
 const remote=http.createServer((_q,r)=>{r.writeHead(200,{'Content-Type':'application/json'});r.end(JSON.stringify({auth:{providers:{email:true}},capabilities:{}}));});remote.listen(0,'127.0.0.1');await once(remote,'listening');
 new MovingDayState(root);
 localArchive(root);
 // A restored local workspace skips the welcome. Only the signed-out
 // entry exercises the automatic theatre and its completion request.
 if(signedOut)writeFileSync(join(root,'account-state.json'),JSON.stringify({mode:'signed_out',requiresSignIn:true}));
 const child=spawn(process.execPath,['apps/macos-prototype/server.mjs'],{env:{...process.env,TORMIE_PROTO_DATA:root,TORMIE_SERVICE_URL:'http://127.0.0.1:'+remote.address().port,TORMIE_PI_BIN:'/missing/pi',TORMIE_CODEX_BIN:'/missing/codex',TORMIE_CLAUDE_BIN:'/missing/claude'},stdio:['ignore','pipe','pipe']});
 let ready='';const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Local fixture did not start')),10000);child.stdout.on('data',b=>{ready+=b;const line=ready.split('\n').find(l=>l.startsWith('{"ready":true'));if(line){clearTimeout(timer);resolve(JSON.parse(line).url);}});child.once('exit',()=>{clearTimeout(timer);reject(new Error('Local fixture exited'));});});
 const browser=await engine.launch({headless:true,...(engine===chromium&&!webgl?{args:['--disable-webgl']}:{} )});
 const page=await browser.newPage({viewport:{width:1180,height:820},reducedMotion});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 t.after(async()=>{await browser.close();child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,4500))]);await new Promise(r=>remote.close(r));rmSync(root,{recursive:true,force:true});});
 return {page,errors,url,root};
}
for(const engine of [chromium,webkit]){
 test(engine.name()+': real first-open theatre continues automatically without saving or sending',{timeout:25000},async t=>{
  const f=await fixture(t,engine,{signedOut:true});
  const mutations=[];f.page.on('request',r=>{if(r.method()==='POST')mutations.push(new URL(r.url()).pathname);});
  await f.page.goto(f.url+'/?native=1');await f.page.locator('.moving-day').waitFor();await f.page.locator('.moving-day').waitFor({state:'detached',timeout:10000});
  assert.deepEqual(mutations.filter(x=>!['/api/account/moving-day','/api/records/view'].includes(x)),[]);
  assert.equal(JSON.parse(readFileSync(join(f.root,'moving-day.json'),'utf8')).status,'complete');
  const notes=JSON.parse(readFileSync(join(f.root,'workspace.json'),'utf8')).records;assert.equal(notes.length,3);
  await f.page.reload();await f.page.locator('.journal-login').waitFor();assert.equal(await f.page.locator('.moving-day').count(),0);
  assert.deepEqual(f.errors,[]);
 });
}
test('Three.js replay is local, finite, inspectable and disposed on return',{timeout:25000},async t=>{
 const f=await fixture(t,chromium,{signedOut:true});
 await f.page.goto(f.url+'/?native=1');await f.page.locator('.moving-day').waitFor();await f.page.locator('.moving-day').waitFor({state:'detached',timeout:10000});
 await f.page.evaluate(()=>window.dispatchEvent(new Event('tormie-replay-welcome')));
 await f.page.locator('.moving-day-art[data-renderer="three"] canvas').waitFor();await f.page.getByRole('button',{name:'Back to my desk',exact:true}).waitFor();
 const canvas=await f.page.locator('.moving-day-art canvas').boundingBox();assert(canvas.width>200&&canvas.height>200);
 assert.equal(await f.page.evaluate(()=>performance.getEntriesByType('resource').filter(x=>/three\.(?:core|module)\.mjs/.test(x.name)).every(x=>new URL(x.name).origin===location.origin)),true);
 await f.page.getByRole('button',{name:'Back to my desk',exact:true}).click();assert.equal(await f.page.locator('.moving-day canvas').count(),0);assert.deepEqual(f.errors,[]);
});
test('Reduce Motion and missing WebGL keep the desk immediately usable',{timeout:25000},async t=>{
 const f=await fixture(t,chromium,{reducedMotion:'reduce',webgl:false});
 await f.page.goto(f.url+'/?native=1');await f.page.waitForFunction(()=>document.querySelector('.shell')&&!document.querySelector('.moving-day'));await f.page.locator('.common-desktop-root [data-capture-rest]').click();await f.page.getByRole('textbox',{name:'New record',exact:true}).waitFor();assert.equal(await f.page.locator('.moving-day').count(),0);assert.deepEqual(f.errors,[]);
});

test('preparing an update keeps the local draft and defers during composition or active work',{timeout:35000},async t=>{
 const f=await fixture(t,chromium,{reducedMotion:'reduce',webgl:false});
 let activeRuns=0;
 await f.page.route('**/api/lifecycle/inventory',route=>route.fulfill({json:{activeRuns,pendingReceipts:0,pendingUploads:2}}));
 await f.page.goto(f.url+'/?native=1');
 await f.page.waitForFunction(()=>document.querySelector('.shell')&&!document.querySelector('.moving-day'));
 await f.page.locator('.common-desktop-root [data-capture-rest]').click();
 const editor=f.page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('Synthetic text to keep during update');
 await editor.dispatchEvent('compositionstart');
 assert.equal(await f.page.evaluate(()=>window.tormiePrepareForUpdate()),false);
 await editor.dispatchEvent('compositionend');
 activeRuns=1;
 assert.equal(await f.page.evaluate(()=>window.tormiePrepareForUpdate()),false);
 assert.equal(await f.page.locator('#app').evaluate(root=>root.inert),false);
 activeRuns=0;
 assert.equal(await f.page.evaluate(()=>window.tormiePrepareForUpdate()),true);
 assert.equal(await f.page.locator('#app').evaluate(root=>root.inert),true);
 await f.page.evaluate(()=>window.tormieReleaseUpdateDesk());
 assert.equal(await f.page.locator('#app').evaluate(root=>root.inert),false);
 await f.page.reload();
 await f.page.locator('[data-desktop-capture][data-capture-ready]').waitFor({state:'attached'});
 if(!await editor.isVisible())await f.page.locator('[data-capture-rest]').click();
 assert.equal((await editor.innerText()).trim(),'Synthetic text to keep during update');
 assert.deepEqual(f.errors,[]);
});

for(const outcome of ['conflict','pending']){
 test('welcome releases the workspace when saving is '+outcome,{timeout:20000},async t=>{
  const f=await fixture(t,webkit,{signedOut:true});
  let resume;
  const waiting=new Promise(resolve=>{resume=resolve;});
  await f.page.route('**/api/account/moving-day',async route=>{
   if(outcome==='pending')await waiting;
   await route.fulfill({status:409,json:{code:'workspace_changed'}}).catch(()=>{});
  });
  try{
   const sent=f.page.waitForRequest('**/api/account/moving-day');
   await f.page.goto(f.url+'/?native=1');
   if(outcome==='pending')await f.page.getByRole('button',{name:'Continue',exact:true}).click();
   await sent;
   await f.page.locator('.moving-day').waitFor({state:'detached',timeout:2000});
   assert.equal(await f.page.locator('#app').evaluate(el=>el.inert),false);
   await f.page.locator('[data-action="open-local-archive"]').click();
   await f.page.locator('.common-desktop-root [data-capture-rest]').click();
   await f.page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic draft');
   assert.deepEqual(f.errors,[]);
  }finally{resume();}
 });
}

test('a restored account releases the welcome before the scene settles',async t=>{
 const {page,url,errors}=await fixture(t,webkit);
 await page.goto(url+'/?native=1');
 const result=await page.evaluate(async()=>{
  const {createMovingDay}=await import('/moving-day.mjs');
  // Exercise a fresh controller after dismissing the first launch in the fixture.
  document.querySelector('.moving-day button')?.click();
  const calls=[];
  const state={movingDay:{status:'new'},account:{status:'signed_out'}};
  const welcome=createMovingDay({request:async path=>{calls.push(path);},getState:()=>state,onContinue(){}});
  welcome.present(state);
  const visible=document.getElementById('app').inert;
  state.account.status='restoring';
  welcome.present(state);
  const restoring=document.getElementById('app').inert;
  state.account.status='signed_in';
  welcome.present(state);
  welcome.present(state);
  return {visible,restoring,blocked:document.getElementById('app').inert,calls};
 });
 assert.deepEqual(result,{visible:true,restoring:false,blocked:false,calls:['account/moving-day']});
 assert.deepEqual(errors,[]);
});
