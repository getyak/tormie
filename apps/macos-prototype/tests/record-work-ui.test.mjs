import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium, webkit } from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

async function fixture(t, engine = chromium) {
  const browser=await engine.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1200,height:820}}),errors=[],mutations=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(6000);page.setDefaultNavigationTimeout(30000);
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
    if(path==='/api/records/page'){const query=new URL(req.url()).searchParams.get('q')||'';return route.fulfill({json:{revision:state.recordsRevision,records:state.records.filter(note=>note.text.toLowerCase().includes(query.toLowerCase())),nextOffset:null}});}
    if(path==='/api/events')return route.fulfill({contentType:'text/event-stream',body:': synthetic\n\n'});
    if(path==='/api/records/view'){const input=req.postDataJSON(),found=input.review?state.records.filter(note=>note.syncState==='conflict'||note.pendingEdit?.status==='conflict'):state.records,limit=input.review?Math.max(60,input.searchLimit||0):found.length;return route.fulfill({json:{revision:state.recordsRevision,records:found.slice(0,limit),earlier:[],nextOffset:limit<found.length?limit:null}});}
    if(path==='/wave.png')return route.fulfill({body:await readFile(new URL('../../../design/assets/tormie/wave.png',import.meta.url)),contentType:'image/png'});
    let file;
    if(path.startsWith('/vendor/vditor/'))file=new URL('../../../node_modules/vditor/'+path.slice(15),import.meta.url);
    else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../node_modules/markdown-it/'+path.slice(20),import.meta.url);
    else file=new URL('../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
    try{const bytes=await readFile(file),extension=extname(file.pathname);return route.fulfill({body:bytes,contentType:['.js','.mjs'].includes(extension)?'text/javascript':extension==='.css'?'text/css':'text/html'});}catch{return route.fulfill({status:404});}
  });
  await page.goto('http://localhost:57963/');await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
  return {page,errors,mutations,old,state};
}

for(const engine of [chromium,webkit])test(`${engine.name()}: the feed owns the single Tormie filter across window layouts`,async t=>{
  const {page,errors,mutations}=await fixture(t,engine);
  const shots=process.env.TORMIE_BRAND_EVIDENCE;
  if(shots){await mkdir(shots,{recursive:true});const before=shots+'/'+engine.name()+'-before.png';try{await readFile(before);}catch{await page.screenshot({path:before});}}
  assert.equal(await page.locator('[data-brand]:visible').count(),1);
  assert.equal(await page.locator('.topbar .brand svg').count(),0);
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  await editor.fill('An unsent synthetic thought.');
  await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  assert.equal(await page.locator('[data-brand]:visible').count(),1);
  assert.equal(await page.locator('.topbar [data-brand],.sidebar [data-brand]').count(),0);
  await page.getByRole('button',{name:'Tormie',exact:true}).waitFor();
  await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  assert.equal(await page.locator('[data-brand]:visible').count(),1);
  assert.equal(await editor.innerText(),'An unsent synthetic thought.');
  if(shots)await page.screenshot({path:shots+'/'+engine.name()+'-desktop.png'});
  await page.setViewportSize({width:1200,height:700});
  const account=await page.locator('.sidebar-bottom').boundingBox();
  assert.ok(account.y+account.height<=700,'account and settings must stay inside a short desktop window');
  await page.setViewportSize({width:1200,height:400});
  const group=page.locator('.agent-group');assert.ok((await group.boundingBox()).height>=44,'Agents keep at least one interactive row');
  const addAgent=group.getByRole('button',{name:'Add an Agent',exact:true});await addAgent.scrollIntoViewIfNeeded();
  const addBounds=await addAgent.boundingBox();assert.ok(addBounds.y>=44&&addBounds.y+addBounds.height<=400);
  await page.setViewportSize({width:720,height:760});
  await page.getByRole('button',{name:'Tormie',exact:true}).waitFor();
  assert.equal(await page.locator('[data-brand]:visible').count(),1);
  await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  const notes=page.locator('.nav [data-page="records"]');await notes.waitFor();
  assert.equal(await page.locator('[data-brand]:visible').count(),1);
  await page.setViewportSize({width:600,height:480});
  assert.equal(await page.locator('[data-brand]:visible').count(),0,'automatic compact capture has no extra brand chrome');
  await page.setViewportSize({width:1200,height:820});
  await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  assert.equal(await page.locator('[data-brand]:visible').count(),1,'resizing an open drawer must not hide both wordmarks');
  await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  await page.setViewportSize({width:720,height:760});
  const bounds=await notes.boundingBox();assert.ok(bounds.height>=40);
  await notes.click();assert.equal(await editor.innerText(),'An unsent synthetic thought.');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(shots)await page.screenshot({path:shots+'/'+engine.name()+'-narrow.png'});
  await page.getByRole('button',{name:'Quick note',exact:true}).click();await page.setViewportSize({width:380,height:280});
  await page.locator('.quick-title').getByText('Quick note',{exact:true}).waitFor();
  const save=await page.locator('[data-action="save-record"]').boundingBox();assert.ok(save.x+save.width<=380&&save.y+save.height<=280);
  if(shots)await page.screenshot({path:shots+'/'+engine.name()+'-quick.png'});
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: Tormie filters notes while preserving the draft and the original capture editor`,async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine);
  state.records[1].syncState='conflict';await page.evaluate(next=>window.emitSyntheticState(next),state);
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic draft kept while filtering.');
  await editor.evaluate(node=>window.filterCapture=node);
  const toggle=page.getByRole('button',{name:'Tormie',exact:true});await toggle.click();
  const menu=page.getByRole('menu',{name:'Filter notes'});await menu.waitFor();
  const shots=process.env.TORMIE_FILTER_EVIDENCE;if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:shots+'/'+engine.name()+'-filter-menu.png'});}
  await page.getByRole('menuitemradio',{name:'Needs review',exact:false}).click();
  await page.locator('[data-record="ordinary"]').waitFor();
  assert.equal(await page.locator('[data-record="note"]').count(),0);
  if(shots)await page.screenshot({path:shots+'/'+engine.name()+'-review-filter.png'});
  assert.equal(await toggle.evaluate(node=>node===document.activeElement),true);
  await toggle.press('ArrowDown');await menu.waitFor();
  await page.getByRole('menuitemradio',{name:'All notes',exact:false}).press('Enter');
  await page.locator('[data-record="note"]').waitFor();
  assert.equal(await editor.innerText(),'Synthetic draft kept while filtering.');
  assert.equal(await editor.evaluate(node=>node===window.filterCapture),true);
  await toggle.click();await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);
  assert.equal(await toggle.evaluate(node=>node===document.activeElement),true);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('note filtering ignores a late review response, recovers read failures and keeps pagination within its scope',async t=>{
  const {page,state,errors,mutations}=await fixture(t);
  let release,started,settled;
  const waiting=new Promise(resolve=>{release=resolve;}),began=new Promise(resolve=>{started=resolve;}),done=new Promise(resolve=>{settled=resolve;});
  const slow=async route=>{started();await waiting;await route.fulfill({json:{revision:state.recordsRevision,records:[],earlier:[],nextOffset:null}});settled();};
  await page.route('**/api/records/view',slow,{times:1});
  const toggle=page.getByRole('button',{name:'Tormie',exact:true});
  await toggle.click();await page.getByRole('menuitemradio',{name:'Needs review',exact:false}).click();await began;
  await toggle.click();await page.getByRole('menuitemradio',{name:'All notes',exact:false}).click();
  release();await done;await page.locator('[data-record="note"]').waitFor();
  assert.equal(await page.locator('.note-filter-context').count(),0);
  let fail=true;
  await page.route('**/api/records/view',async route=>fail?route.fulfill({status:503,json:{error:'Synthetic read failure'}}):route.fallback());
  await toggle.click();await page.getByRole('menuitemradio',{name:'Needs review',exact:false}).click();
  await page.getByText('Notes could not be loaded. Try again.',{exact:true}).waitFor();
  assert.equal(await page.locator('.feed-local').innerText(),'Review list unavailable');
  assert.equal(await page.getByText('Nothing needs review.',{exact:true}).count(),0);
  fail=false;await page.getByRole('button',{name:'Try again',exact:true}).click();
  await page.getByText('Nothing needs review.',{exact:true}).waitFor();
  state.records.push(...Array.from({length:70},(_,index)=>({id:'review-'+index,text:'Synthetic note needing review '+index,version:1,createdAt:'2026-11-10T00:00:00Z',syncState:'conflict',synthetic:true})));
  state.recordsRevision='review-pages';state.hasMoreRecords=true;state.recordsTotal=500;
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.waitForFunction(()=>document.querySelectorAll('[data-record]').length===60);
  await page.getByRole('button',{name:'More notes',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('[data-record]').length===70);
  assert.equal(await page.locator('[data-record="note"]').count(),0);
  assert.equal(await page.getByRole('button',{name:'Earlier notes',exact:true}).count(),0);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: work evidence stays collapsed, versioned and stable while a run changes`,async t=>{
  const {page,state,errors,mutations,old}=await fixture(t,engine);
  const card=page.locator('[data-record-run="completed"]');
  const sources=card.locator('details.work-sources');
  assert.equal(await sources.count(),1);
  assert.equal(await sources.getAttribute('open'),null);
  assert.equal(await card.locator('details.work-activity').getAttribute('open'),null);
  assert.equal(await page.locator('[data-record="ordinary"] .record-work').count(),0);
  await sources.locator('summary').click();
  await sources.getByText('Derived transcript · version 1',{exact:true}).waitFor();
  await sources.getByText(old,{exact:true}).waitFor();
  const inspect=sources.getByRole('button',{name:'Inspect source',exact:true});
  await inspect.click();
  await page.getByRole('dialog',{name:'Source for this result'}).waitFor();
  await page.getByRole('button',{name:'Back to note',exact:true}).click();
  assert.equal(await inspect.evaluate(node=>node===document.activeElement),true);
  const next=structuredClone(state);next.recordsRevision='next';next.records[0].text='Newer synthetic text which must not replace the source.';next.records[0].version=3;
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.notEqual(await sources.getAttribute('open'),null);
  assert.equal(await inspect.evaluate(node=>node===document.activeElement),true);
  await sources.getByText(old,{exact:true}).waitFor();
  await page.setViewportSize({width:720,height:720});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: work card exposes exact approval and retains uncertain service evidence`,async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine);
  const next=structuredClone(state),run=next.runs[1];
  run.status='awaiting_approval';
  run.toolRequests=[{id:'request',status:'awaiting_approval',connectionName:'Web search',name:'web_search',arguments:{queries:['synthetic paper interfaces']}}];
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  const card=page.locator('[data-record-run="working"]');
  await card.getByRole('button',{name:'Review tool call',exact:true}).click();
  const approvalDialog=page.getByRole('dialog',{name:'Allow this tool?'});
  assert.equal(await approvalDialog.evaluate(node=>node.contains(document.activeElement)),true);
  await approvalDialog.getByLabel('Exact tool arguments').focus();
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.equal(await approvalDialog.getByLabel('Exact tool arguments').evaluate(node=>node===document.activeElement),true);
  for(let index=0;index<5;index++){await page.keyboard.press('Tab');assert.equal(await approvalDialog.evaluate(node=>node.contains(document.activeElement)),true);}
  await page.getByLabel('Exact tool arguments').getByText('synthetic paper interfaces',{exact:false}).waitFor();
  assert.deepEqual(mutations,[],'opening the approval dialog must not dispatch or decide the request');
  await page.keyboard.press('Escape');
  run.status='interrupted';run.error='The result could not be confirmed.';run.toolRequests[0].status='uncertain';
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  await card.getByText('Needs checking',{exact:true}).waitFor();
  await card.locator('details.work-activity > summary').click();
  await card.getByText('Outcome needs checking',{exact:true}).waitFor();
  const calls=card.locator('.cap-receipts');
  await calls.locator(':scope > summary').click();
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.equal(await calls.getAttribute('open'),null,'a manually closed receipt stays closed on updates');
  await calls.locator(':scope > summary').click();
  const args=calls.locator('details[data-keep^="receipt-arguments-"]');
  await args.locator('summary').click();await args.locator('summary').focus();
  await page.evaluate(next=>window.emitSyntheticState(next),next);
  assert.notEqual(await args.getAttribute('open'),null,'expanded exact arguments stay open on updates');
  assert.equal(await args.locator('summary').evaluate(node=>node===document.activeElement),true);
  assert.equal(await card.getByText('Completed',{exact:true}).count(),0);
  assert.equal(await card.getByRole('button',{name:'Review tool call',exact:true}).count(),0);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('Mac work layout keeps long identities, decisions and evidence readable in a narrow window',async t=>{
  const {page,state,errors,mutations}=await fixture(t);
  state.agents[0]={...state.agents[0],kind:'tormie',name:'Tormie',accountSetup:{status:'ready'}};
  state.agents[1].name='A very long research companion name';
  state.records[0].text='A thought after the morning walk\n\n把灵感先记下来，晚一点再回头整理。\n\nI want to turn these scattered notes into a short reading plan.';
  state.runs[1].status='awaiting_approval';
  state.runs[1].toolRequests=[{id:'web',status:'awaiting_approval',connectionName:'DeepSeek web search',name:'web_search',arguments:{queries:['synthetic reading plan']}}];
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.locator('.agent-nav-state').getByText('Needs your approval',{exact:true}).waitFor();
  const shots=process.env.TORMIE_UI_EVIDENCE;
  if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:shots+'/work-desktop.png'});}
  await page.setViewportSize({width:720,height:760});
  const card=page.locator('[data-record-run="working"]');
  await card.locator('.work-sources > summary').click();
  const review=card.getByRole('button',{name:'Review tool call',exact:true});await review.scrollIntoViewIfNeeded();
  const box=await review.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=720);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(shots)await page.screenshot({path:shots+'/work-narrow.png'});
  await review.click();await page.getByRole('dialog',{name:'Allow this tool?'}).waitFor();
  const approvalColors=await page.getByRole('button',{name:'Allow once',exact:true}).evaluate(node=>({ink:getComputedStyle(node).color,paper:getComputedStyle(node).backgroundColor}));
  assert.notEqual(approvalColors.ink,approvalColors.paper,'the approval label must remain visible on its primary surface');
  if(shots)await page.screenshot({path:shots+'/work-approval.png'});
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1200,height:820});
  const complete=page.locator('[data-record-run="completed"]');
  await complete.getByRole('button',{name:'Read result',exact:true}).click();
  await page.getByRole('dialog',{name:'A result from Tormie'}).waitFor();
  if(shots)await page.screenshot({path:shots+'/work-result.png'});
  assert.equal(await page.title(),'Tormie');
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('delegated work lists every selected excerpt without presenting it as a full original',async t=>{
  const {page,state,mutations,errors}=await fixture(t);
  state.runs[1].delegation={id:'task',sources:[{record_id:'note',version:1,quote:'First synthetic selected excerpt.'},{record_id:'ordinary',version:1,quote:'Second synthetic selected excerpt.'}]};
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  const sources=page.locator('[data-record-run="working"] details.work-sources');
  await sources.getByText('2 selected excerpts',{exact:true}).waitFor();
  await sources.locator('summary').click();
  await sources.getByText('Second synthetic selected excerpt.',{exact:true}).waitFor();
  await sources.getByRole('button',{name:'Inspect source',exact:true}).nth(1).click();
  await page.getByRole('dialog',{name:'Source for this result'}).getByText('Selected excerpt · version 1 · Synthetic example',{exact:true}).waitFor();
  await page.locator('.source-original').getByText('Second synthetic selected excerpt.',{exact:true}).waitFor();
  assert.equal(await page.locator('.source-original').getByText('Synthetic current version.',{exact:true}).count(),0);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: result source links remain in the modal keyboard order`,async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine);
  state.runs[0].text='A synthetic result with [a source](https://example.com/synthetic).';
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.locator('[data-record-run="completed"]').getByRole('button',{name:'Read result',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'A result from Pi'});
  await modal.getByRole('button',{name:'Close dialog',exact:true}).focus();
  await page.keyboard.press('Tab');
  assert.equal(await modal.getByRole('link',{name:'a source',exact:true}).evaluate(node=>node===document.activeElement),true,await page.evaluate(()=>document.activeElement.outerHTML));
  await page.keyboard.press('Shift+Tab');
  assert.equal(await modal.getByRole('button',{name:'Close dialog',exact:true}).evaluate(node=>node===document.activeElement),true);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: Mac result reading preserves both Agent relationships, source versions and the writing draft`,async t=>{
  const {page,errors,mutations,old,state}=await fixture(t,engine);
  assert.equal(await page.locator('[data-action="save-record"]').getAttribute('aria-label'),'Save with rules');
  assert.equal(await page.locator('[data-action="save-record"]').isDisabled(),true);
  const card=page.locator('[data-record="note"]');
  assert.equal(await card.locator('.record-work-item').count(),2);
  assert.equal(await page.locator('[data-record="ordinary"] .record-work').count(),0);
  await card.getByText('Based on version 1',{exact:true}).waitFor();
  await card.locator('.feedback-preview').getByText('Reading selected sources',{exact:true}).waitFor();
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

for(const engine of [chromium,webkit])test(`${engine.name()}: browsing older notes keeps capture pinned and retains the reading position on updates`,async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine);
  state.records.push(...Array.from({length:28},(_,index)=>({id:'history-'+index,text:'Synthetic older note '+index+'.\nA small thought worth keeping.',version:1,createdAt:'2026-11-09T01:00:00Z',synthetic:true})));
  state.recordsTotal=state.records.length;
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic draft while browsing.');
  await editor.evaluate(node=>{window.retainedCapture=node;});
  const capture=page.locator('.capture'),before=await capture.boundingBox();
  const firstHistory=page.locator('[data-record="history-0"]'),start=await firstHistory.boundingBox();
  await page.locator('[data-record="note"] .record-body').hover();await page.mouse.wheel(0,700);
  await page.waitForFunction(top=>document.querySelector('[data-record="history-0"]').getBoundingClientRect().top<top-300,start.y);
  await page.waitForFunction(()=>document.querySelector('.record-scroll').scrollTop>=699);
  const after=await capture.boundingBox();assert.equal(after.y,before.y,'capture remains pinned while older notes scroll');

  await page.locator('[data-record="history-0"] .record-body').click();
  const reading=page.getByRole('region',{name:'Saved notes',exact:true});await reading.evaluate(node=>node.focus({preventScroll:true}));
  const visible=await page.locator('[data-record]').evaluateAll(nodes=>{const viewport=document.querySelector('.record-scroll').getBoundingClientRect();const node=nodes.find(item=>item.getBoundingClientRect().bottom>viewport.top+1);return {id:node.dataset.record,top:node.getBoundingClientRect().top};});
  state.records.unshift({id:'fresh',text:'A synthetic newly synchronized note.',version:1,createdAt:'2026-11-10T03:00:00Z',synthetic:true});
  state.recordsTotal=state.records.length;state.recordsRevision='fresh-revision';state.runs[1].text='A source check is still running.';
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.locator('[data-record="fresh"]').waitFor({state:'attached'});
  const restored=await page.locator(`[data-record="${visible.id}"]`).boundingBox();assert.ok(Math.abs(restored.y-visible.top)<2,'new notes must not displace the reading anchor');
  assert.equal(await reading.evaluate(node=>node===document.activeElement),true,'keyboard reading must retain focus on progress updates');
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');assert.equal(await editor.evaluate(node=>node===window.retainedCapture),true);
  await page.locator('.record-scroll').evaluate(node=>node.scrollTop=0);
  await page.locator('[data-action="toggle-format"]').click();await page.getByRole('button',{name:'Heading',exact:true}).waitFor();
  const expanded=await page.locator('.format-menu').boundingBox();assert.ok(expanded.y>44&&expanded.y+expanded.height<820);
  await page.locator('[data-action="toggle-format"]').click();
  await page.locator('.record-scroll').evaluate((node,position)=>node.scrollTop+=document.querySelector(`[data-record="${position.id}"]`).getBoundingClientRect().top-position.top,visible);
  await page.getByRole('button',{name:'Quick note',exact:true}).click();await page.setViewportSize({width:420,height:340});
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');
  await page.getByRole('button',{name:'Expand window',exact:true}).click();await page.waitForTimeout(160);await page.setViewportSize({width:1200,height:820});
  await page.waitForFunction(({id,top})=>Math.abs(document.querySelector(`[data-record="${id}"]`).getBoundingClientRect().top-top)<2,visible);
  const expandedAnchor=await page.locator(`[data-record="${visible.id}"]`).boundingBox();assert.ok(Math.abs(expandedAnchor.y-visible.top)<2,'Quick note must retain the reading position');
  await page.keyboard.press('Meta+k');const search=page.getByRole('textbox',{name:'Search your records',exact:true});assert.equal(await search.evaluate(node=>node===document.activeElement),true);
  await search.fill('older note 2');assert.equal(await page.locator('.record-scroll').evaluate(node=>node.scrollTop),0);
  await page.getByRole('button',{name:'Show all notes',exact:true}).click();assert.equal(await page.locator('.record-scroll').evaluate(node=>node.scrollTop),0);
  assert.equal(await editor.innerText(),'Synthetic draft while browsing.');
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});



for(const engine of [chromium,webkit])test(`${engine.name()}: the card menu inspects current version independently of an older discussion and can select the earlier original`,async t=>{
 const {page,old,errors,mutations}=await fixture(t,engine);
 const card=page.locator('[data-record="note"]');
 await card.locator('[data-record-run="completed"] .record-feedback').click();
 await page.locator('.inspector').getByText('Earlier record · version 1. Replies keep their original source.',{exact:true}).waitFor();
 await card.getByRole('button',{name:'Note actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'More',exact:true}).click();
 await page.getByRole('menuitem',{name:'Original and versions',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Original and versions',exact:true});await dialog.waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),'Synthetic current version.');
 await dialog.getByText('Original note · Version 2',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'Version 1',exact:true}).click();
 await dialog.getByText('Original note · Version 1',{exact:true}).waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),old);
 await dialog.getByRole('button',{name:'Version 2',exact:true}).click();
 await dialog.getByText('Original note · Version 2',{exact:true}).waitFor();
 assert.equal(await dialog.locator('.source-original').textContent(),'Synthetic current version.');
 assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});


for(const engine of [chromium,webkit])test(`${engine.name()}: long sidebar content scrolls independently while account actions remain reachable in short and narrow windows`,async t=>{
 const {page,state,errors,mutations}=await fixture(t,engine);
 state.account.email='synthetic-layout-workspace@example.invalid';
 state.agents.push(...Array.from({length:24},(_,index)=>({id:'layout-'+index,name:'Synthetic reading and writing companion '+index,kind:'pi',enabled:true,revision:1,tags:[]})));
 await page.evaluate(next=>window.emitSyntheticState(next),state);
 const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic retained layout draft.');
 for(const viewport of [{width:1440,height:900},{width:1100,height:560},{width:800,height:600},{width:420,height:340},{width:380,height:280}]){
  await page.setViewportSize(viewport);
  if(viewport.width<700)await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
  if(process.env.TORMIE_UI_EVIDENCE)await page.screenshot({path:'.local/sidebar-polish/'+engine.name()+'-'+viewport.width+'x'+viewport.height+'-'+process.env.TORMIE_UI_EVIDENCE+'.png'});
  const footer=await page.locator('.sidebar-bottom').boundingBox(),settings=await page.getByRole('button',{name:'Open Settings',exact:true}).boundingBox();
  assert.ok(settings&&settings.y>=44&&settings.y+settings.height<=viewport.height-4,'Settings must remain fully inside the window: '+JSON.stringify({viewport,settings,footer}));
  assert.ok(footer&&footer.y+footer.height<=viewport.height,'the footer must not be pushed out by Agents');
  const scroller=page.locator('.sidebar-scroll');assert.ok(await scroller.evaluate(node=>node.scrollHeight>node.clientHeight),'only the long navigation area should overflow');
  await scroller.focus();const sidebarTop=await scroller.evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop;});
  state.runs[1].text='Synthetic background update '+viewport.width;await page.evaluate(next=>window.emitSyntheticState(next),state);
  assert.ok(Math.abs(await scroller.evaluate(node=>node.scrollTop)-sidebarTop)<1,'background sync must preserve the sidebar reading position '+JSON.stringify({viewport,sidebarTop,actual:await scroller.evaluate(node=>node.scrollTop)}));
  assert.equal(await scroller.evaluate(node=>node===document.activeElement),true,'keyboard browsing must retain the sidebar focus');
  await page.getByRole('button',{name:'Open Settings',exact:true}).focus();assert.equal(await page.getByRole('button',{name:'Open Settings',exact:true}).evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press('Enter');await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();await page.keyboard.press('Escape');
  if(viewport.width<700){await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.shell').classList.contains('sidebar-open'));}
  assert.equal(await editor.innerText(),'Synthetic retained layout draft.');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
});
