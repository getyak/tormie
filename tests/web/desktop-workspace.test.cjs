'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {chromium,webkit}=require('playwright');

async function fixture(t,{browseTags=false}={}){
  const markdown='/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs';
  const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://local').pathname;if(path==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><head><title>Synthetic common host</title></head><body><button id="entry">Open</button></body></html>');if(path!==markdown&&!/^\/[a-z-]+\.(mjs|css)$/.test(path))return res.writeHead(404).end();try{const bytes=await readFile(path===markdown?resolve(__dirname,'../../node_modules',path.slice('/vendor/'.length)):resolve(__dirname,'../../apps/web',path.slice(1)));res.writeHead(200,{'Content-Type':path.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true}),page=await browser.newPage();
  t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});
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
  assert.equal(await page.getByRole('link',{name:'Download original',exact:true}).isVisible(),true);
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
