import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium, webkit } from 'playwright';

async function fixture(t, engine = chromium) {
  const browser=await engine.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1200,height:820}}),errors=[],mutations=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(6000);
  const account={status:'demo',workspaceKey:'synthetic:work',generation:1};
  const old='Synthetic original before the edit.';
  const long='# A useful result\n\nA source-linked interpretation.\n\n## What to try\n\n'+('A small, reversible next step with a source you can reopen.\n\n'.repeat(7));
  const state={account,workspaceKey:account.workspaceKey,recordsRevision:'initial',recordsTotal:2,preferences:{replyLanguage:'auto'},host:{connected:true},harnesses:[],library:{skills:[],connections:[]},agents:[{id:'one',name:'Pi',kind:'pi',enabled:true,revision:1,tags:[]},{id:'two',name:'Review companion',kind:'pi',enabled:true,revision:1,tags:[]}],records:[{id:'note',version:2,text:'Synthetic current version.',createdAt:'2026-11-10T01:00:00Z',synthetic:true},{id:'ordinary',version:1,text:'An ordinary synthetic note.',createdAt:'2026-11-10T00:00:00Z',synthetic:true}],threads:[{id:'earlier',agentId:'one',agentRevision:1,recordId:'note',recordVersion:1,sourceLayer:'derived_transcript',originalText:old,messages:[{id:'answer',role:'assistant',runId:'completed',text:long,at:'2026-11-10T02:00:00Z'}]},{id:'second',agentId:'two',agentRevision:1,recordId:'note',recordVersion:2,originalText:'Synthetic current version.',messages:[{id:'pending',role:'assistant',runId:'working',text:'',at:'2026-11-10T02:01:00Z'}]}],runs:[{id:'completed',agentId:'one',agentRevision:1,threadId:'earlier',recordId:'note',recordVersion:1,status:'completed',text:long,activity:[],artifacts:[]},{id:'working',agentId:'two',agentRevision:1,threadId:'second',recordId:'note',recordVersion:2,status:'running',text:'',activity:[{label:'Reading selected sources',status:'running'}],artifacts:[]}]};
  await page.addInitScript(()=>{
    window.EventSource=class {
      constructor(){this.listeners=new Map();window.emitSyntheticState=state=>this.listeners.get('state')?.({data:JSON.stringify(state)});}
      addEventListener(name,listener){this.listeners.set(name,listener);}
      close(){}
    };
  });
  await page.route('http://localhost:57963/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=='GET'&&path!=='/api/records/view')mutations.push(path);
    if(path==='/api/account/status')return route.fulfill({json:{account}});
    if(path==='/api/state')return route.fulfill({json:state});
    if(path==='/api/events')return route.fulfill({contentType:'text/event-stream',body:': synthetic\n\n'});
    if(path==='/api/records/view')return route.fulfill({json:{revision:'initial',records:state.records,earlier:[],nextOffset:null}});
    let file;
    if(path.startsWith('/vendor/vditor/'))file=new URL('../../../node_modules/vditor/'+path.slice(15),import.meta.url);
    else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice(20),import.meta.url);
    else file=new URL('../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
    try{const bytes=await readFile(file),extension=extname(file.pathname);return route.fulfill({body:bytes,contentType:['.js','.mjs'].includes(extension)?'text/javascript':extension==='.css'?'text/css':'text/html'});}catch{return route.fulfill({status:404});}
  });
  await page.goto('http://localhost:57963/');await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
  return {page,errors,mutations,old,state};
}

for(const engine of [chromium,webkit])test(`${engine.name()}: Mac result reading preserves both Agent relationships, source versions and the writing draft`,async t=>{
  const {page,errors,mutations,old,state}=await fixture(t,engine);
  assert.equal(await page.locator('[data-action="save-record"]').innerText(),'Save');
  assert.equal(await page.locator('[data-action="save-record"]').isDisabled(),true);
  const card=page.locator('[data-record="note"]');
  assert.equal(await card.locator('.record-work-item').count(),2);
  assert.equal(await page.locator('[data-record="ordinary"] .record-work').count(),0);
  await card.getByText('Based on version 1',{exact:true}).waitFor();
  await card.getByText('Reading selected sources',{exact:true}).waitFor();
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic unsent writing draft.');
  await editor.evaluate(node=>{window.retainedCapture=node;});
  const entrance=card.getByRole('button',{name:'Read result',exact:true});await entrance.click();
  const dialog=page.getByRole('dialog',{name:'A result from Pi'});await dialog.waitFor();
  assert.equal(await page.locator('.inspector').count(),0);
  await page.setViewportSize({width:1200,height:600});
  const scroll=await dialog.evaluate(node=>{window.retainedResult=node;node.scrollTop=80;return node.scrollTop;});assert.ok(scroll>0);
  await dialog.getByRole('button',{name:'Inspect source',exact:true}).focus();
  const next=structuredClone(state);next.recordsRevision='changed';next.records[0].version=3;next.records[0].text='A newly edited synthetic original.';
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.equal(await dialog.evaluate(node=>node===window.retainedResult),true);
  assert.equal(await dialog.evaluate(node=>node.scrollTop),scroll);
  assert.equal(await dialog.getByRole('button',{name:'Inspect source',exact:true}).evaluate(node=>node===document.activeElement),true);
  await dialog.getByRole('button',{name:'Inspect source',exact:true}).click();
  await page.getByText('Derived transcript · version 1 · Synthetic example',{exact:true}).waitFor();
  await page.locator('.source-original').getByText(old,{exact:true}).waitFor();
  assert.equal(await page.locator('.source-original').getByText('Synthetic current version.',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Back to result',exact:true}).click();
  await page.keyboard.press('Escape');
  assert.equal(await entrance.evaluate(node=>node===document.activeElement),true);
  assert.equal(await editor.innerText(),'Synthetic unsent writing draft.');
  assert.equal(await editor.evaluate(node=>node===window.retainedCapture),true);
  await entrance.click();await dialog.getByRole('button',{name:'Continue discussion',exact:true}).click();
  await page.locator('.inspector').waitFor();
  await page.locator('.inspector').getByText('Earlier record · version 1. Replies keep their original source.',{exact:true}).waitFor();
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('Mac quick capture keeps receiving controls and Save inside a 380 by 280 window',async t=>{
  const {page,errors}=await fixture(t);
  await page.setViewportSize({width:380,height:280});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic small-window draft.');
  const box=await page.locator('[data-action="save-record"]').boundingBox();
  assert.ok(box.y>=0&&box.y+box.height<=280&&box.x+box.width<=380);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
});
