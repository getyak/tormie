'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile,mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {resolve}=require('node:path');
const {chromium,webkit}=require('playwright');

async function fixture(t,{browseTags=false}={}){
  const markdown='/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs';
  const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://local').pathname;if(path==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><head><title>Synthetic common host</title></head><body><button id="entry">Open</button></body></html>');if(path!==markdown&&!/^\/[a-z-]+\.(mjs|css)$/.test(path))return res.writeHead(404).end();try{const bytes=await readFile(path===markdown?resolve(__dirname,'../../node_modules',path.slice('/vendor/'.length)):resolve(__dirname,'../../apps/web',path.slice(1)));res.writeHead(200,{'Content-Type':path.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  // WebKit's ephemeral contexts reject IndexedDB Blob storage. Use a disposable
  // persistent profile to exercise the same original-byte recovery as the app.
  const profile=await mkdtemp(resolve(tmpdir(),'tormie-workspace-'));
  let context;
  t.after(async()=>{await context?.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});});
  context=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launchPersistentContext(profile,{headless:true});
  const page=await context.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async browseTags=>{
    const {createDesktopWorkspace}=await import('/desktop-workspace.mjs'),{WorkspaceDrafts}=await import('/workspace-drafts.mjs');
    window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};
    window.browsedTags=[];window.progress={version:3,status:'active',step:'welcome'};window.calls=[];
    window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});
    window.desktop=createDesktopWorkspace({onBrowseTags:browseTags?path=>browsedTags.push(path):undefined,getIdentity:()=>identity,drafts,capabilities:{ai:false},request:async(path,options={})=>{
      calls.push({path,body:options.body,key:options.idempotencyKey});
      if(path==='/config')return {auth:{providers:{email:true}}};
      if(path==='/auth/session')return {user:{id:identity.userId,email:'synthetic@example.invalid',providers:['email']},session:{expires_at:'2027-11-10T00:00:00Z'}};
      if(path==='/onboarding'){if(options.method==='PUT')progress={...progress,...options.body,version:progress.version+1};return {onboarding:progress};}
      if(path==='/tags')return {tags:[]};
      if(path.startsWith('/records/'))return {record:{id:path.split('/').at(-1),user_id:identity.userId,text:'Synthetic original',version:1,tags:['Work','C#'],assets:[],captured_at:'2026-11-11T00:00:00Z'},versions:[]};
      throw new Error('Unexpected synthetic request '+path);
    }});
  },browseTags);
  return page;
}

test('internal Account and Records close exit the host, and later pages use a visible clean mount',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>desktop.open('settings'));
  await page.locator('[data-workspace-close]').click();await page.waitForFunction(()=>!document.querySelector('dialog'));
  await page.evaluate(()=>desktop.open('capture'));
  await page.getByRole('textbox',{name:'Note Markdown source',exact:true}).waitFor({state:'visible'});
  assert.equal(await page.locator('.desktop-workspace-content').evaluate(node=>node.hidden||node.classList.contains('account-settings')),false);
  await page.locator('[data-workspace-page="records"]').click();await page.locator('[data-close]').click();await page.waitForFunction(()=>!document.querySelector('dialog'));
  await page.evaluate(()=>desktop.open('capture'));
  assert.equal(await page.getByRole('textbox',{name:'Note Markdown source',exact:true}).isVisible(),true);
});

test('Account continues the actual shared guide, whose note action opens durable capture with versioned progress',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>desktop.open('settings'));
  await page.getByRole('button',{name:'Continue getting started',exact:true}).click();
  await page.getByRole('button',{name:'Write or record my first note',exact:true}).click();
  await page.getByRole('textbox',{name:'Note Markdown source',exact:true}).waitFor();
  const updates=await page.evaluate(()=>calls.filter(call=>call.path==='/onboarding'&&call.body));
  assert.equal(updates.length,1);assert.deepEqual(updates[0].body,{expected_version:3,step:'record'});assert.match(updates[0].key,/^[a-f0-9-]{36}$/);
});

test('host close keeps an original visible when local storage has not confirmed it',async t=>{
  const page=await fixture(t);
  await page.evaluate(()=>desktop.open('capture'));
  await page.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw new DOMException('Synthetic quota','QuotaExceededError');};});
  await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'synthetic-unconfirmed.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,255,42])});
  await page.getByText('synthetic-unconfirmed.bin',{exact:true}).waitFor();
  await page.locator('[data-workspace-close]').click();
  await page.getByRole('alert').filter({hasText:'Device storage did not confirm this original'}).waitFor();
  assert.equal(await page.locator('.desktop-workspace-dialog').count(),1);
  assert.equal(await page.getByText('synthetic-unconfirmed.bin',{exact:true}).isVisible(),true);
  await page.getByRole('button',{name:'Preview synthetic-unconfirmed.bin'}).click();
  const download=page.getByRole('link',{name:'Download original',exact:true});
  await download.waitFor();
  assert.deepEqual(await download.evaluate(async a=>[...new Uint8Array(await (await fetch(a.href)).arrayBuffer())]),[0,255,42]);
});


test('embedded annotation has one close and microphone, restores its original and clears corrected selection errors',async t=>{
 const page=await fixture(t);
 const open=()=>page.evaluate(()=>desktop.open('annotation',{source:{
   record_id:'30000000-0000-4000-8000-000000000003',version:2,quote:'Synthetic source'
 }}));
 await open();
 const panel=page.getByRole('dialog',{name:'Annotation',exact:true});
 assert.equal(await panel.getByRole('button',{name:/^Close/}).count(),1);
 assert.equal(await panel.getByRole('button',{name:/record voice/i}).count(),1);
 const error=page.getByText('This file is empty. Choose another original.',{exact:true});
 const picker=panel.getByLabel('Choose original files',{exact:true});
 await picker.setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
 await panel.locator('.capture-media-status').filter({hasText:'This file is empty'}).waitFor();
 assert.equal(await error.count(),1);
 await picker.setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic retained original')});
 await panel.locator('.capture-media-status.capture-status-sr').filter({hasText:'Draft kept'}).waitFor();
 assert.equal(await error.count(),0);
 assert.equal(await panel.getByText('Download original').count(),0);
 await page.keyboard.press('Escape');
 await panel.waitFor({state:'detached'});
 await open();
 await panel.getByRole('button',{name:'Preview synthetic.txt'}).click();
 await page.getByRole('link',{name:'Download original'}).waitFor();
 await page.keyboard.press('Escape');
 await panel.getByRole('button',{name:'Remove synthetic.txt'}).click();
 await panel.locator('.chat-attachment').waitFor({state:'detached'});
 await panel.getByRole('button',{name:'Close workspace'}).click();
 await panel.waitFor({state:'detached'});
});

test('annotation switches sources without mixing durable drafts or the ordinary quick draft',async t=>{
 const page=await fixture(t);const input=()=>page.getByRole('textbox',{name:'Note Markdown source',exact:true});
 await page.evaluate(()=>desktop.open('capture'));await input().fill('Synthetic ordinary draft');
 await page.evaluate(()=>{window.sourceA={record_id:'30000000-0000-4000-8000-000000000001',version:1,quote:' Exact synthetic source A\n',purpose:'reference'};window.sourceB={...sourceA,version:2,quote:'Synthetic source B'};return desktop.open('annotation',{source:sourceA});});
 assert.equal(await input().inputValue(),'');await input().fill('Synthetic annotation A');
 await page.evaluate(()=>desktop.open('annotation',{source:sourceB}));assert.equal(await input().inputValue(),'');await input().fill('Synthetic annotation B');
 await page.evaluate(()=>desktop.open('annotation',{source:sourceA}));assert.equal(await input().inputValue(),'Synthetic annotation A');
 await page.evaluate(()=>desktop.open('capture'));assert.equal(await input().inputValue(),'Synthetic ordinary draft');
 await page.evaluate(()=>desktop.close());
 assert.equal(await page.evaluate(async()=>(await drafts.read('note-annotation:'+sourceA.record_id+':2-text')).text),'Synthetic annotation B');
 assert.equal(await page.evaluate(()=>calls.some(call=>call.body)),false);
});


test('host tag browsing exits the old Records surface and delegates only to the same owner',async t=>{
 const page=await fixture(t,{browseTags:true});await page.evaluate(()=>desktop.open('capture'));
 await page.locator('[data-workspace-page="records"]').click();await page.waitForFunction(()=>!document.querySelector('dialog'));
 assert.deepEqual(await page.evaluate(()=>browsedTags),[null]);
 await page.evaluate(()=>desktop.open('records',{tag:'#Work /设计'}));
 assert.deepEqual(await page.evaluate(()=>browsedTags),[null,'#Work /设计']);assert.equal(await page.locator('dialog').count(),0);
 await page.evaluate(()=>desktop.open('records',{source:{record_id:'20000000-0000-4000-8000-000000000001',version:1}}));
 assert.equal(await page.locator('[data-tag]').getAttribute('data-tag'),'#Work');assert.equal(await page.getByRole('button',{name:'C#',exact:true}).count(),0);await page.locator('[data-tag]').click();await page.waitForFunction(()=>!document.querySelector('dialog'));assert.equal(await page.evaluate(()=>browsedTags.at(-1)),'#Work');
 await page.evaluate(async()=>{const pending=desktop.open('records',{tag:'#Retired'});identity={...identity,generation:2};await pending;});assert.equal(await page.evaluate(()=>browsedTags.includes('#Retired')),false);
});
