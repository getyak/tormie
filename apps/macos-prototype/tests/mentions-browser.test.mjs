import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

// All URLs are intercepted. Only synthetic state is used; no service, account,
// provider, screenshot or model request participates in this editor proof.
test('real Vditor authors explicit mentions with exact ranges and deliberate independent routing',async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],requests=[];page.setDefaultTimeout(7000);
  page.on('pageerror',error=>errors.push(error.message));
  const account={status:'demo',generation:1,workspaceKey:'synthetic:mentions'};
  const state={account,workspaceKey:account.workspaceKey,recordsRevision:'synthetic',recordsTotal:0,records:[],threads:[],runs:[],host:{connected:true,checking:false},harnesses:[],library:{skills:[],connections:[]},agents:[{id:'tormie',name:'Tormie',kind:'tormie',enabled:true,revision:1,accountSetup:{status:'ready'},tags:[]},{id:'pi-reading',name:'Pi',kind:'pi',enabled:true,revision:1,tags:[]}]};
  await page.route('http://localhost:57961/**',async route=>{
   const url=new URL(route.request().url()),path=url.pathname;
   if(path==='/api/account/status')return route.fulfill({json:{account}});
   if(path==='/api/state')return route.fulfill({json:state});
   if(path==='/api/events')return route.fulfill({status:200,contentType:'text/event-stream',body:': synthetic\n\n'});
   if(path==='/api/records'){requests.push(route.request().postDataJSON());return route.fulfill({json:{state,recordId:'synthetic-new'}});}
   if(path==='/api/records/view')return route.fulfill({json:{revision:'synthetic',records:[],earlier:[],nextOffset:null}});
   if(path.endsWith('.png'))return route.fulfill({status:204});
   let file;
   if(path.startsWith('/vendor/vditor/'))file=new URL('../../../node_modules/vditor/'+path.slice('/vendor/vditor/'.length),import.meta.url);
   else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice('/vendor/markdown-it/'.length),import.meta.url);
   else file=new URL('../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
   try {const body=await readFile(file),extension=extname(fileURLToPath(file));return route.fulfill({contentType:extension==='.mjs'||extension==='.js'?'text/javascript':extension==='.css'?'text/css':'text/html',body});}
   catch{return route.fulfill({status:404,body:'Synthetic fixture asset unavailable'});}
  });
  await page.goto('http://localhost:57961/');
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.waitFor();
  await page.locator('#capture-recipient').selectOption('none');
  await editor.pressSequentially('@Tor');
  const tormie=page.locator('.mention-option[data-id="tormie"]');await tormie.waitFor();await tormie.click();
  await editor.pressSequentially('Read this synthetic note.');
  assert.equal(requests.length,0);
  await page.locator('[data-action="save-record"]').click();await page.waitForFunction(()=>document.querySelector('[data-action="save-record"]')?.disabled);
  assert.equal(requests.length,1);assert.equal(requests[0].recipient_agent_ids[0],'tormie',JSON.stringify(requests));assert.deepEqual(requests[0].mentions[0].range_utf16,[0,7]);assert.match(requests[0].text,/^@Tormie Read this synthetic note\./);
  // A saved recipient remains visible, while selecting a new first mention
  // deliberately replaces that persisted recipient.
  await editor.pressSequentially('@Pi');await page.locator('.mention-option[data-id="pi-reading"]').click();
  await editor.pressSequentially('Compare ');await editor.pressSequentially('@Tor');await page.locator('.mention-option[data-id="tormie"]').click();
  await page.locator('[data-action="save-record"]').click();assert.equal(requests.length,1);
  await page.locator('[data-action="ask-separately"]').click();await page.locator('[data-action="save-record"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-action="save-record"]')?.disabled);
  assert.equal(requests.length,2);assert.equal(requests[1].dispatch_mode,'separate');assert.deepEqual(requests[1].recipient_agent_ids,['pi-reading','tormie']);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
