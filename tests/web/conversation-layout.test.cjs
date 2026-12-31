'use strict';
const {readThrough}=require('./helpers/notes-window.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,mkdir,copyFile,chmod}=require('node:fs/promises');
const {join,resolve,dirname,delimiter}=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {chromium,webkit}=require('playwright');

async function macHost(directory,serviceOrigin){
 const base=resolve(__dirname,'../../apps/macos-prototype');
 const vault=join(directory,'fixture-vault.mjs');
 await copyFile(join(base,'tests','fixture-vault.mjs'),vault);
 await chmod(vault,0o700);
 const child=spawn(process.execPath,[join(base,'server.mjs')],{env:{
  PATH:[dirname(process.execPath),'/usr/bin','/bin'].join(delimiter),TMPDIR:directory,PORT:'0',
  TORMIE_PROTO_DATA:join(directory,'mac-workspace'),TORMIE_SERVICE_URL:serviceOrigin,
  TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'mac-session.json'),
  NVM_DIR:join(directory,'empty-nvm'),TORMIE_PI_BIN:join(directory,'unused-pi'),
  TORMIE_CODEX_BIN:join(directory,'unused-codex'),TORMIE_CLAUDE_BIN:join(directory,'unused-claude'),
 },stdio:['ignore','pipe','pipe']});
 child.stderr.resume();
 const close=async()=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  const exit=once(child,'exit');
  child.kill('SIGTERM');
  const stop=setTimeout(()=>child.kill('SIGKILL'),5000);
  try{await exit;}finally{clearTimeout(stop);}
 };
 const lines=createInterface({input:child.stdout});
 const startup=setTimeout(()=>lines.close(),12000);
 try{
  for await(const line of lines){
   let result;
   try{result=JSON.parse(line);}catch{continue;}
   if(result.ready)return {origin:result.url,close};
  }
  throw new Error('The isolated Mac host did not announce its listener.');
 }catch(error){await close();throw error;}
 finally{clearTimeout(startup);lines.close();child.stdout.resume();}
}

// Manual questions use Discuss. The sparkle initiates its own turn.
async function composeOnCard(page,id){
 await page.locator('[data-record="'+id+'"]').hover();
 await page.locator('[data-desktop-menu="'+id+'"]').click();
 await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
}

async function fixture(t,engine,{enableAI=false,provider,providerTimeout=5000,mac=false,needCapture=true,hasTouch=false,beforeNavigation}={}){
 const [{createApplication},{configuration},{createPreviewServer,closePreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'conversation-layout-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
 if(provider)Object.assign(config.ai,{enabled:true,vision:true,key:'synthetic-key',model:'synthetic',
  base_url:'https://provider.invalid/v1',timeout_ms:providerTimeout});
 const app=createApplication({config,fetchImpl:provider});
 const user=app.store.createUser('conversation-qa@example.invalid','synthetic-password');
 if(provider)(await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user.id);
 const guide=app.onboarding.get(user.id);app.onboarding.save(user.id,{expected_version:guide.version,status:'skipped',step:'finish'},randomUUID());
 app.store.createRecord(user.id,{text:'Synthetic note for a separate discussion'},randomUUID());
 const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let host,profile,context;
 const errors=[];
 t.after(async()=>{await context?.close();await host?.close();await closePreviewServer(server,app);await rm(directory,{recursive:true,force:true});if(profile)await rm(profile,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 const serviceOrigin='http://127.0.0.1:'+server.address().port;
 host=mac?await macHost(directory,serviceOrigin):null;
 const origin=host?.origin??serviceOrigin;
 // Real browser profiles retain picker-backed originals in WebKit IndexedDB.
 profile=await mkdtemp(join(tmpdir(),'conversation-profile-'));
 context=await engine.launchPersistentContext(profile,{headless:true,viewport:{width:1318,height:900},hasTouch,serviceWorkers:'block',...(engine===chromium?{args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']}:{})});
 if(!mac)await context.addCookies([{name:'tormie_session',value:app.store.issueSession(user.id).token,url:origin}]);
 if(enableAI)await context.route('**/api/v1/config',async route=>{
  const response=await route.fetch(),config=await response.json();
  config.capabilities.ai=true;
  await route.fulfill({response,json:config});
 });
 const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
 // WebKit reports an access-control error if navigation interrupts a host
 // read. A previous networkidle event says nothing about a newly closed pane.
 const noteReads=new Set();
 if(mac){
  page.on('request',r=>{
   if(/^\/api\/(records\/page|shared\/record-work|shared\/records)$/.test(new URL(r.url()).pathname))noteReads.add(r);
  });
  page.on('requestfinished',r=>noteReads.delete(r));
  page.on('requestfailed',r=>noteReads.delete(r));
 }
 async function finishNoteReads(){
  const deadline=Date.now()+8000;
  do{
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
   if(!noteReads.size)return;
  }while(Date.now()<deadline);
  assert.fail('Mac Notes still reading: '+[...noteReads].map(r=>new URL(r.url()).pathname).join(', '));
 }
 await beforeNavigation?.({page,app,user,serviceOrigin});
 await page.goto(origin);
 if(mac){
  await page.locator('#auth-email').fill(user.email);
  await page.locator('#auth-password').fill('synthetic-password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.waitForFunction(()=>!!document.querySelector('#saved-notes [data-record]'));
 }
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 if(needCapture){
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor().catch(async error=>{throw Error(error.message+'\nSynthetic page: '+await page.locator('body').innerText());});
  await capture.waitFor();
 }
 return {page,context,app,user,capture,origin,serviceOrigin,finishNoteReads};
}
async function openAgent(page,heading='With Tormie'){
 await page.locator('#sidebar-nav-conversation').click();
 await page.getByRole('heading',{name:heading,exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
}
test('Cambodia search answers in its own topic while the main and note drafts stay private',async t=>{
 const prompts=[];
 let note;
 const provider=async(_url,{body})=>{
  prompts.push(JSON.parse(body).messages);
  const answer=prompts.length===1?'合成示例中，金边只出现在计划里。':'笔记没有确认出行。';
  return Response.json({choices:[{message:{content:answer+' [原文](#tormie-source/'+note.id+'/1/original_text)'}}]});
 };
 const {app,page,user,capture}=await fixture(t,chromium,{provider});
 note=app.store.createRecord(user.id,{text:'合成示例：柬埔寨旅行计划，想在金边住两天。'},randomUUID());
 const main=app.store.primaryConversation(user.id);
 app.store.insertMessage(user.id,{conversation_id:main.id,text:'Synthetic private main turn'},'user');
 await capture.fill('Synthetic unsaved note');
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.locator('[data-writing-ai]').click();
 await page.getByText('Synthetic private main turn',{exact:true}).waitFor();
 await input.fill('Synthetic unsent main draft');
 await input.press('Escape');
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('柬埔寨');await search.press('Enter');
 await page.locator('[data-ask-options]').click();
 await page.locator('[data-ask-matches]').click();
 const pane=page.getByRole('dialog',{name:'Ask AI',exact:true});
 await pane.locator('a.card-citation').first().waitFor();
 assert.match(await pane.innerText(),/梳理.*柬埔寨.*原文/);
 assert.equal(await input.inputValue(),'');
 assert.equal(await pane.getByText('Synthetic private main turn',{exact:true}).count(),0);
 assert.equal(await pane.locator('a.card-citation').first().evaluate(link=>link.getClientRects().length),1);
 await input.fill('我确定去过吗？');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await pane.getByText(/笔记没有确认出行/).first().waitFor();
 assert.equal(prompts.length,2);
 assert.ok(prompts.every(prompt=>JSON.stringify(prompt).includes(note.text)));
 assert.doesNotMatch(JSON.stringify(prompts),/Synthetic private main|Synthetic unsent|Synthetic unsaved/);
 assert.ok(prompts[1].some(message=>message.role==='assistant'&&message.content.includes('金边')));
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'cambodia.png')});
 await page.locator('#sidebar-nav-conversation').click();
 await page.getByText('Synthetic private main turn',{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'Synthetic unsent main draft');
 assert.equal(app.store.listMessages(user.id,{conversation_id:main.id}).messages.length,1);
});

test('Mac waits for native search ownership before painting a fallback Search field',async t=>{
 // The card is visible before its related-work request finishes. Replacing
 // that document mid-read makes WebKit reject the old page's fetch.
 const startupReads=page=>Promise.all(['**/api/shared/onboarding','**/api/local-calendar?*',
  '**/api/shared/record-work?record_ids=*'].map(async path=>{
   const response=await page.waitForResponse(path);
   await response.finished();
   if(path.includes('record-work')){
    assert.ok(response.ok());
    assert.ok(Array.isArray((await response.json()).work));
   }
  }));
 const startup=Promise.withResolvers();
 const {page,origin,finishNoteReads}=await fixture(t,webkit,{mac:true,needCapture:false,beforeNavigation:({page})=>{
  startupReads(page).then(startup.resolve,startup.reject);
 }});
 await startup.promise;
 await page.addInitScript(()=>{
  const reply=result=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:result}));
  window.webkit={messageHandlers:{tormie:{postMessage(message){
   if(message.kind==='workspaceToolbar'&&message.enabled){
    window.finishToolbar=ok=>reply({id:message.id,ok,noteActions:ok});
   }else queueMicrotask(()=>reply({id:message.id,ok:true}));
  }}}};
  window.searchFrames=[];
  const sample=()=>{
   const field=document.querySelector('.desktop-notes-search');
   if(field&&field.getClientRects().length)window.searchFrames.push(getComputedStyle(field).clipPath);
   if(!document.documentElement.hasAttribute('data-native-workspace-toolbar'))requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
 });
 const field=page.locator('.desktop-notes-search');
 const search=field.locator('input');
 for(const available of [false,true]){
  await finishNoteReads();
  const initialRead=startupReads(page);
  await page.goto(origin+'/?native=1');
  await page.waitForFunction(()=>!!window.finishToolbar);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await initialRead;
  const frames=await page.evaluate(()=>window.searchFrames);
  t.diagnostic('Idle search shown during toolbar setup in '+frames.filter(frame=>frame==='none').length+' of '+frames.length+' sampled frames');
  assert.ok(frames.length>0&&!frames.includes('none'));
  await page.evaluate(ok=>window.finishToolbar(ok),available);
  if(available){
   await page.locator('html[data-native-note-actions]').waitFor();
   assert.notEqual(await field.evaluate(el=>getComputedStyle(el).clipPath),'none');
   await page.evaluate(()=>dispatchEvent(new Event('tormie-open-notes-search')));
   await page.waitForFunction(()=>document.activeElement?.matches('.desktop-notes-search input'));
   const results=page.waitForResponse(r=>r.url().includes('/api/shared/records?')&&new URL(r.url()).searchParams.get('q')==='Synthetic');
   await search.fill('Synthetic');
   const response=await results;
   assert.ok(response.ok());
   await response.finished();
   assert.equal(await field.evaluate(el=>getComputedStyle(el).clipPath),'none');
  }else{
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('.desktop-notes-search')).clipPath==='none');
   await search.click();
   assert.equal(await search.evaluate(el=>el===document.activeElement),true);
  }
 }
 // The search response can trigger another work read as the cards render.
 // Let it finish before WebKit tears down the last document, too.
 await finishNoteReads();
});

test('Mac Chat, Ask Tormie and note discussion share one responder header and predictable menu',async t=>{
 const {page}=await fixture(t,webkit,{mac:true,needCapture:false});
 const cardID=await page.locator('#saved-notes [data-record]').first().getAttribute('data-record');
 const toggle=page.locator('[data-writing-ai]');
 const main='Synthetic main draft';
 let sizes;
 for(const mode of ['ask','note','page']){
  if(mode==='page')await openAgent(page,'Chat');
  else if(mode==='note')await composeOnCard(page,cardID);
  else await toggle.click();
  const chat=page.locator('.account-conversation[data-mac-chat]');
  const header=chat.locator('.account-conversation-heading');
  const input=chat.locator('textarea[name=message]:enabled');
  await input.waitFor();
  if(mode==='page')assert.equal(await input.inputValue(),main);
  else await input.fill(mode==='note'?'Synthetic note draft':main);
  const draft=await input.inputValue();
  const agent=header.getByRole('button',{name:'Tormie · Agent settings',exact:true});
  await agent.waitFor();
  assert.equal(await agent.locator(':scope > svg').count(),0);
  if(mode!=='note'){
   assert.doesNotMatch(await header.innerText(),/Main chat/);
   const center=el=>el.getBoundingClientRect().y+el.getBoundingClientRect().height/2;
   const y=await header.evaluate(center);
   for(const part of ['.discussion-agent-mark','.discussion-agent-name']){
    const hit=agent.locator(part);
    assert.ok(Math.abs(await hit.evaluate(center)-y)<=1);
    await hit.click();
    await page.locator('.mac-agent-inspector .aw-settings-title h1').getByText('Tormie',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await input.waitFor();
   }
  }
  const metrics=await header.evaluate(el=>['.discussion-agent-mark','.discussion-agent-name','.conversation-header-tools summary'].map(selector=>{
   const node=el.querySelector(selector);
   return [node.offsetWidth,node.offsetHeight,getComputedStyle(node).fontSize];
  }));
  sizes??=metrics;
  assert.deepEqual(metrics,sizes);
  assert.equal(await input.getAttribute('placeholder'),'Write a message…');
  if(mode!=='page'){
   const close=header.locator('.discussion-close');
   assert.equal(await close.evaluate(el=>Math.round(el.closest('header').getBoundingClientRect().right-el.getBoundingClientRect().right)),10);
   if(mode==='ask')assert.equal(await toggle.locator('span').isVisible(),false);
  }
  const menu=header.locator('.conversation-header-tools summary');
  await menu.click();
  const items=header.locator('.discussion-more-actions button');
  assert.deepEqual((await items.allInnerTexts()).slice(0,2),['Sources','Activity']);
  await header.getByRole('button',{name:'Agent settings',exact:true}).click();
  await page.locator('.mac-agent-inspector .aw-settings-title h1').getByText('Tormie',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await input.waitFor();
  assert.equal(await menu.evaluate(el=>el.parentElement.open),false);
  await menu.click();
  await items.first().click();
  const panel=page.locator('.discussion-inspection');
  await panel.getByRole('heading',{name:'Sources',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await menu.click();
  await items.nth(1).click();
  await panel.getByRole('button',{name:'Refresh',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(),draft);
  if(mode!=='page'){
   await header.locator('.discussion-close').click();
   await chat.waitFor({state:'detached'});
  }
 }
});

test('Mac Ask Tormie reopens the Main draft and sends without waiting for remote Chat',async t=>{
 const {page,user,app}=await fixture(t,webkit,{mac:true,needCapture:false});
 const conversation_id=app.store.primaryConversation(user.id).id;
 const ask=page.getByRole('button',{name:'Ask Tormie',exact:true});
 const panel=page.getByRole('dialog',{name:'Main chat',exact:true});
 const input=panel.getByRole('textbox',{name:'Message',exact:true});
 const text='Synthetic latest turn';
 for(let i=0;i<49;i++)app.store.insertMessage(user.id,{conversation_id,text:'Synthetic history '+i},'user');
 app.store.insertMessage(user.id,{conversation_id,text},'user');
 const lookup=Promise.withResolvers(),history=Promise.withResolvers();
 try{
  await page.route('**/api/shared/conversation',async route=>{await lookup.promise;await route.continue();},{times:1});
  await page.route('**/api/shared/messages?*',async route=>{await history.promise;await route.continue();},{times:1});
  await ask.evaluate(button=>{performance.mark('cold-ask');button.click();});
  await input.waitFor({timeout:3500});
  t.diagnostic('Empty-cache panel visible in '+Math.round(await page.evaluate(()=>performance.measure('cold-panel','cold-ask').duration))+' ms before account lookup');
  assert.equal(await input.isEnabled(),false);
  lookup.resolve();
  await page.waitForFunction(()=>document.activeElement?.matches('dialog[aria-label="Main chat"] textarea[name=message]:enabled'));
  await input.fill('Synthetic message from Notes');
 }finally{lookup.resolve();history.resolve();}
 await panel.getByText(text,{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'Synthetic message from Notes');
 await panel.getByRole('button',{name:'Close main chat',exact:true}).click();
 await panel.waitFor({state:'hidden'});
 const gate=Promise.withResolvers(),blocked=new Set();
 try{
  await page.route('**/api/shared/**',async route=>{
   const path=new URL(route.request().url()).pathname.slice('/api/shared'.length);
   if(/^\/(messages|privacy|conversations?|conversation-agents)(\/|$)/.test(path)){
    blocked.add(path);await gate.promise;
   }
   await route.continue();
  });
  await ask.evaluate(button=>{performance.mark('ask');button.click();});
  await page.waitForFunction(()=>document.querySelector('dialog[aria-label="Main chat"] textarea[name=message]:enabled')?.value==='Synthetic message from Notes' &&
    document.querySelectorAll('dialog[aria-label="Main chat"] [data-message-id]').length===50,null,{timeout:3500});
  t.diagnostic('Ask Tormie restored 50 messages and an editable draft in '+Math.round(await page.evaluate(()=>performance.measure('restored','ask').duration))+' ms with remote Chat held');
  assert.equal(blocked.has('/conversation'),false);
  await panel.getByRole('button',{name:'Send',exact:true}).click();
  await panel.getByText('Synthetic message from Notes',{exact:true}).waitFor();
  await input.fill('Synthetic next draft');
  assert.doesNotMatch(await panel.innerText(),/Showing conversation|Waiting to retry|Waiting for connection|Sending…|Loading conversation|Couldn’t refresh/);
  await panel.getByRole('button',{name:'Close main chat',exact:true}).click();
  await panel.waitFor({state:'hidden'});
  await openAgent(page,'Chat');
  assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic next draft');
  await page.getByText('Synthetic message from Notes',{exact:true}).waitFor();
 }finally{gate.resolve();}
 await page.locator('[data-message-id]').filter({hasText:'Synthetic message from Notes'}).waitFor();
 assert.equal(app.store.listMessages(user.id,{conversation_id}).messages.filter(m=>m.text==='Synthetic message from Notes').length,1);
});

test('Mac sparkle explores directly while proactive replies and Library reads are off',async t=>{
 const calls=[];
 const provider=async(_url,{body})=>{
  calls.push(JSON.parse(body));
  return Response.json({choices:[{message:{content:'Synthetic Mac reflection.'}}]});
 };
 const {page,app,user,finishNoteReads}=await fixture(t,webkit,{mac:true,needCapture:false,provider});
 const card=page.locator('#saved-notes [data-record]').first();
 await card.hover();
 await card.locator('[data-desktop-discuss]').click();
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 await pane.getByText('Synthetic Mac reflection.',{exact:true}).waitFor();
 const miniature=pane.locator('.message.user .discussion-miniature');
 assert.equal(await miniature.locator('.record-body').innerText(),'Synthetic note for a separate discussion');
 assert.equal(await miniature.locator('time').getAttribute('datetime'),await card.locator('.card-record-time').getAttribute('datetime'));
 assert.equal(await pane.locator('.discussion-miniature').count(),1);
 assert.equal(await pane.locator('.message.user .source-preview-trigger').count(),0);
 await miniature.click();
 await pane.locator('.discussion-source-text').getByText('Synthetic note for a separate discussion',{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 assert.equal(await miniature.locator('.discussion-note-open').evaluate(el=>el===document.activeElement),true);
 const id=await card.getAttribute('data-record');
 // The Mac feed polls independently of the transition. Start navigation
 // after a complete, fresh read, not in the gap before the next poll.
 const [response]=await Promise.all([
  page.waitForResponse(r=>new URL(r.url()).pathname==='/api/shared/records'),
  pane.locator('.conversation-back').click(),
 ]);
 // The close transition restores Notes asynchronously. Reload only after it finishes.
 await pane.waitFor({state:'detached'});
 assert.ok(response.ok()||response.status()===304);
 assert.equal(await response.finished(),null);
 await finishNoteReads();
 app.store.updateRecord(user.id,id,{expected_version:1,text:'Synthetic revision for the next turn.'},randomUUID());
 await page.reload();
 await card.getByText('Synthetic revision for the next turn.',{exact:true}).waitFor();
 await card.hover();
 await card.locator('[data-desktop-discuss]').click();
 await pane.getByText('Synthetic Mac reflection.',{exact:true}).waitFor();
 assert.equal(await miniature.locator('.record-body').innerText(),'Synthetic note for a separate discussion');
 await miniature.click();
 await pane.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
 assert.equal(await pane.locator('.discussion-source-text').innerText(),'Synthetic note for a separate discussion');
 assert.equal(calls.length,1);
 assert.match(JSON.stringify(calls[0].messages),/## Deep Reflection/);
 assert.doesNotMatch(JSON.stringify(calls[0]),/tormie_library_recall/);
 assert.equal(app.store.listMessages(user.id).messages.length,0);
 await finishNoteReads();
});

test('A citation shows a readable whole note or locates only the exact passage',async t=>{
 const quote='Across the bridge.\nThe first ferry.';
 const text='🌊 Synthetic walking notes.\n'+'Listen for the water.\n'.repeat(20)+quote+'\n\n'+'Walk along the river.\n'.repeat(16);
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false,beforeNavigation:async({app,user})=>{
  const note=app.store.createRecord(user.id,{text},randomUUID());
  const ref={record_id:note.id,version:1};
  const thread=app.agents.contexts.card(user.id,'tormie',ref,'card','Synthetic discussion');
  for(const [label,passage] of [['Whole note',text],['Ferry',quote]]){
   const start=[...text.slice(0,text.indexOf(passage))].length;
   const sources=[{...ref,quote:passage,range_codepoints:[start,start+[...passage].length]}];
   app.store.insertMessage(user.id,{conversation_id:thread.id,agent_id:'tormie',sources,
    text:'See ['+label+'](#tormie-source/'+note.id+'/1/original_text)'},'assistant',null,{includeInspectedRange:true});
  }
 }});
 await page.setViewportSize({width:1150,height:640});
 const card=page.locator('#saved-notes [data-record]').filter({hasText:'Synthetic walking notes'});
 await composeOnCard(page,await card.getAttribute('data-record'));
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const body=pane.locator('.discussion-source-card .note-card:not([data-record]) .discussion-source-text');
 const viewport=pane.locator('.discussion-inspection-body');
 await pane.locator('a.card-citation').filter({hasText:'Whole note'}).click();
 assert.equal(await body.innerText(),text);
 assert.equal(await body.locator('mark').count(),0);
 assert.equal(await viewport.evaluate(el=>el.scrollTop),0);
 await page.keyboard.press('Escape');
 const link=pane.locator('a.card-citation').filter({hasText:'Ferry'});
 await link.click();
 assert.equal(await body.textContent(),text);
 assert.equal(await body.locator('mark').textContent(),quote);
 const mark=await body.locator('mark').boundingBox(),frame=await viewport.boundingBox();
 assert.ok(mark.y>frame.y && mark.y+mark.height<frame.y+frame.height);
 assert.ok(await viewport.evaluate(el=>el.scrollTop>0 && el.scrollWidth<=el.clientWidth));
 await pane.getByRole('button',{name:'Back to discussion'}).click();
 assert.ok(await link.evaluate(el=>el===document.activeElement));
 assert.equal(app.store.listMessages(user.id).messages.length,0);
});

test('Mac keeps an older note and the latest discussion action in the same compact header',async t=>{
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false});
 const card=page.locator('#saved-notes [data-record]').first();
 const id=await card.getAttribute('data-record');
 // Save from the other device only once the window has requested version one.
 // A background Notes refresh during sign-in could otherwise replace the cached card.
 await page.route('**/records/'+id+'/versions/1',async route=>{
  app.store.updateRecord(user.id,id,{expected_version:1,text:'Synthetic revised note'},randomUUID());
  await route.continue();
 },{times:1});
 await composeOnCard(page,id);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const header=pane.locator('.account-conversation-heading');
 const source=header.getByRole('button',{name:'View source',exact:true});
 const latest=header.getByRole('button',{name:'Discuss latest',exact:true});
 await latest.waitFor();
 await page.setViewportSize({width:320,height:640});
 await pane.locator('.discussion-miniature').waitFor();
 assert.equal(await header.getByText('Earlier version').isVisible(),true);
 assert.equal(await header.getByText('Note discussion',{exact:true}).count(),0);
 assert.equal(await header.evaluate(el=>el.offsetHeight<=54&&el.scrollWidth<=el.clientWidth),true);
 assert.equal(await pane.locator('.account-conversation > .discussion-toolbar').isVisible(),false);
 const evidence=process.env.TORMIE_UI_EVIDENCE_DIR;
 if(evidence)await header.screenshot({path:join(evidence,'older.png')});
 await source.press('Enter');
 await pane.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
 await page.keyboard.press('Escape');
 await latest.click();
 await pane.locator('.discussion-miniature .record-body').getByText('Synthetic revised note',{exact:true}).waitFor();
 assert.equal(await latest.count(),0);
 assert.equal(await source.getAttribute('title'),'Synthetic revised note · v2');
 if(evidence)await header.screenshot({path:join(evidence,'current.png')});
 assert.equal(app.store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
});

test('A discussion still pinned to an older version can preview the latest note without reopening itself',async t=>{
 let note,thread;
 const {page,app,user}=await fixture(t,chromium,{needCapture:false,beforeNavigation:async({app,user})=>{
  note=app.store.createRecord(user.id,{text:'Synthetic first version'},randomUUID());
  app.store.updateRecord(user.id,note.id,{expected_version:1,text:'Synthetic latest version'},randomUUID());
  thread=app.agents.contexts.card(user.id,'tormie',{record_id:note.id,version:1},'card','Synthetic pinned discussion');
 }});
 await composeOnCard(page,note.id);
 const pane=page.locator('.card-discussion-pane');
 const header=pane.locator('.account-conversation-heading');
 const latest=header.getByRole('button',{name:'View latest',exact:true});
 const draft=pane.getByRole('textbox',{name:'Message',exact:true});
 await draft.fill('Synthetic unsent draft');
 await latest.click();
 await pane.getByRole('heading',{name:'Source · version 2',exact:true}).waitFor();
 assert.equal(await pane.locator('.discussion-source-text').textContent(),'Synthetic latest version');
 await page.keyboard.press('Escape');
 assert.equal(await latest.evaluate(el=>el===document.activeElement),true);
 assert.equal(await draft.inputValue(),'Synthetic unsent draft');
 assert.equal(app.agents.contexts.get(user.id,thread.id).anchor.version,1);
 assert.equal(app.store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
});

test('A long note discussion keeps its source in view and preserves typed invitations',async t=>{
 const text='Synthetic orchard survey. '+('A late apple harvest. '.repeat(60));
 let note;
 const provider=async()=>Response.json({choices:[{message:{content:'Synthetic long reply. '.repeat(60)}}]});
 const {page}=await fixture(t,chromium,{needCapture:false,provider,beforeNavigation:async({app,user})=>{
  note=app.store.createRecord(user.id,{text},randomUUID());
 }});
 await composeOnCard(page,note.id);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const message=pane.getByRole('textbox',{name:'Message',exact:true});
 await message.fill('Explore this note');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await pane.locator('.message.assistant').filter({hasText:'Synthetic long reply.'}).waitFor();
 assert.equal(await pane.locator('.message.user .message-body').innerText(),'Explore this note');
 assert.equal(await pane.locator('.note-reflection').count(),0);
 await page.setViewportSize({width:390,height:560});
 const scroller=pane.locator('.message-scroller');
 await scroller.evaluate(el=>el.scrollTop=el.scrollHeight);
 const summary=pane.locator('.discussion-note-summary');
 await summary.waitFor();
 assert.match(await summary.innerText(),/^Synthetic orchard survey/);
 assert.equal(await scroller.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 await scroller.evaluate(el=>el.scrollTop=0);
 await summary.waitFor({state:'hidden'});
 const body=pane.locator('.discussion-miniature .record-body');
 assert.equal(await body.evaluate(el=>el.scrollHeight>el.clientHeight),true);
 await pane.locator('.discussion-note-open').press('Enter');
 await pane.locator('.discussion-source-text').waitFor();
 assert.equal(await pane.locator('.discussion-source-text').textContent(),text);
});

test('Mac Main reads and queues locally while all remote Chat requests are stalled',async t=>{
 let replies=0;
 const provider=async()=>Response.json({choices:[{message:{content:'Synthetic response '+(++replies)}}]});
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false,provider});
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 const send=page.getByRole('button',{name:'Send',exact:true});
 await openAgent(page,'Chat');
 await input.fill('Synthetic online message');
 await send.click();
 const answer=page.getByText('Synthetic response 1',{exact:true});
 await answer.waitFor();
 await page.reload();
 await page.locator('#saved-notes [data-record]').first().waitFor();
 const gate=Promise.withResolvers(), blocked=new Set();
 const message='Synthetic message retained on this Mac';
 try{
  await page.route('**/api/shared/**',async route=>{
   const path=new URL(route.request().url()).pathname.slice('/api/shared'.length);
   if(/^\/(messages|privacy|conversations?|conversation-agents)(\/|$)/.test(path)){
    blocked.add(path);
    await gate.promise;
   }
   await route.continue();
  });
  await page.evaluate(()=>{performance.mark('enter-chat'); document.querySelector('#sidebar-nav-conversation').click();});
  await answer.waitFor({timeout:4000});
  t.diagnostic('Cached reply visible after '+Math.round(await page.evaluate(()=>performance.measure('chat-open','enter-chat').duration))+' ms with network held');
  await input.fill(message);
  await send.click();
  await page.locator('[data-pending-message-id]').filter({hasText:message}).waitFor({timeout:4000});
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea:enabled')?.value==='');
  await input.fill('Synthetic next draft');
  const visible=await page.locator('.account-conversation').innerText();
  assert.doesNotMatch(visible,/Showing conversation|Waiting to retry|Waiting for connection|Sending…|Loading conversation|Couldn’t refresh/);
  assert.ok(blocked.has('/messages'));
  assert.equal(replies,1);
 }finally{gate.resolve();}
 await page.getByText('Synthetic response 2',{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'Synthetic next draft');
 assert.equal(await page.getByText(message,{exact:true}).count(),1);
 const conversation_id=app.store.primaryConversation(user.id).id;
 assert.equal(app.store.listMessages(user.id,{conversation_id}).messages.filter(m=>m.text===message).length,1);
});

test('Mac Chat actions stay open during navigation and preserve named drafts with notes',async t=>{
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false});
 const topic=app.agents.contexts.topic(user.id,'tormie',{title:'Synthetic prepared topic'});
 app.store.insertMessage(user.id,{conversation_id:topic.id,text:'Synthetic existing chat'},'user');
 await openAgent(page,'Chat');
 const menu=page.locator('.conversation-header-tools summary');
 const header=page.locator('.account-conversation-heading');
 const title=page.locator('.chat-identity h2');
 const drawer=page.locator('.conversation-directory');
 const panel=page.locator('.discussion-inspection');
 const history=page.locator('.side-chats-toggle');
 await history.click();
 await drawer.getByRole('button',{name:topic.title}).click();
 await title.filter({hasText:topic.title}).waitFor();
 await menu.click();
 await header.getByRole('button',{name:'Archive chat'}).click();
 await history.click();
 await drawer.getByLabel('Conversation filter').selectOption('Archived');
 // Reopening the same topic keeps the same title. Wait for the old
 // header to unmount before interacting with the newly loaded chat.
 const previousHeader=await header.elementHandle();
 await drawer.getByRole('button',{name:topic.title}).click();
 await page.waitForFunction(previous=>!previous.isConnected,previousHeader);
 await previousHeader.dispose();
 await title.filter({hasText:topic.title}).waitFor();
 await menu.click();
 await header.getByRole('button',{name:'Restore chat'}).click();
 await header.locator('.chat-actions-menu').getByText('Archive chat').waitFor({state:'attached'});
 await menu.click();
 await header.getByRole('button',{name:'New chat with notes'}).click();
 await panel.getByRole('textbox',{name:'Chat title'}).fill('Synthetic named conversation');
 await panel.getByText('Add notes (optional)').click();
 await panel.getByRole('checkbox').first().check();
 await panel.getByRole('button',{name:'Start chat'}).click();
 await title.filter({hasText:'Synthetic named conversation'}).waitFor();
 await menu.click();
 await page.locator('.chat-header-icon').click();
 await panel.getByText('Synthetic note for a separate discussion').waitFor();
 assert.equal(app.store.listMessages(user.id,{conversation_id:topic.id}).messages.length,1);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Back to main chat'}).click();
 await history.click();
 await drawer.getByLabel('Conversation filter').selectOption('All');
 await drawer.getByRole('button',{name:'Resume draft · Synthetic named conversation'}).waitFor();
 await drawer.getByRole('button',{name:topic.title}).waitFor();
});

test('Chat reads only visible historical note previews on demand and opens the cited version',async t=>{
 const {page,app,user}=await fixture(t,webkit);
 const conversation_id=app.agents.sharedConversation(user.id).id;
 const reply=app.store.insertMessage(user.id,{conversation_id,text:'Synthetic reply with earlier notes.'},'assistant');
 const refs=Array.from({length:74},(_,i)=>{
  const note=app.store.createRecord(user.id,{text:'Synthetic earlier note '+i},randomUUID());
  return {record_id:note.id,version:1,coordinate:'original_text'};
 });
 const stamp=new Date().toISOString();
 app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
  .run(randomUUID(),user.id,conversation_id,JSON.stringify({agent_id:'tormie',history_sources:refs}),reply.id,stamp,stamp);
 await openAgent(page);
 await page.getByText('Synthetic reply with earlier notes.',{exact:true}).first().waitFor();
 const reads=[];
 page.on('request',request=>{if(request.url().endsWith('/versions/1'))reads.push(request.url());});
 const panel=page.locator('.discussion-inspection[data-sources]');
 await page.locator('.chat-header-icon').click();
 const summary=panel.getByText('Earlier notes (74)',{exact:true});
 await summary.waitFor();
 assert.equal(await panel.locator('.chat-source-row').count(),0);
 assert.equal(reads.length,0);
 await summary.click();
 await panel.getByText('Synthetic earlier note 0',{exact:true}).waitFor();
 assert.ok(reads.length>0&&reads.length<74);
 assert.equal(await panel.locator('[aria-label="Remove from chat"]').count(),0);
 const last=panel.locator('.chat-source-row').last();
 await last.scrollIntoViewIfNeeded();
 await last.getByText('Synthetic earlier note 73',{exact:true}).click();
 await page.locator('.chat-source-reader').getByText('Synthetic earlier note 73',{exact:true}).waitFor();
 await page.keyboard.press('Escape');
 assert.equal(await last.evaluate(row=>row.contains(document.activeElement)),true);
 assert.equal(await panel.locator('details').evaluate(node=>node.open),true);
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('.chat-header-icon').getAttribute('aria-expanded'),'false');
});

test('Mac account Chat passes both directory scopes through its signed-in bridge',async t=>{
 const {page,app,user}=await fixture(t,chromium,{mac:true,needCapture:false});
 const note=app.store.createRecord(user.id,{text:'Synthetic original for directory'},randomUUID());
 const topic=app.agents.contexts.topic(user.id,'tormie',{title:'Synthetic Mac side chat'});
 const card=app.agents.contexts.card(user.id,'tormie',{record_id:note.id,version:1},'card','Synthetic Mac note discussion');
 app.store.insertMessage(user.id,{conversation_id:topic.id,text:'Synthetic chat'},'user');
 app.store.insertMessage(user.id,{conversation_id:card.id,text:'Synthetic discussion'},'user');
 await openAgent(page,'Chat');
 const drawer=page.locator('.conversation-directory');
 const ordinary=drawer.getByRole('button',{name:topic.title,exact:true});
 const discussion=drawer.getByRole('button',{name:card.title,exact:true});
 await page.getByRole('button',{name:'Chat history',exact:true}).click();
 await ordinary.waitFor();
 assert.equal(await discussion.count(),0);
 await drawer.getByRole('button',{name:'Note discussions',exact:true}).click();
 await discussion.waitFor();
 assert.equal(await ordinary.count(),0);
});

test('Mac Notes search opens from a note discussion without losing its draft',async t=>{
 const {page}=await fixture(t,webkit,{mac:true,needCapture:false});
 await composeOnCard(page,await page.locator('[data-record]').first().getAttribute('data-record'));
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const message=pane.getByRole('textbox',{name:'Message',exact:true});
 await message.fill('A synthetic unsent reply');
 await message.evaluate(input=>{window.originalDiscussionInput=input;input.setSelectionRange(5,5);});
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await page.evaluate(()=>{document.documentElement.dataset.nativeNoteActions='';});
 await message.press('Meta+k');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
 assert.equal(await search.evaluate(input=>getComputedStyle(input.closest('.desktop-notes-search')).clipPath),'none');
 await search.fill('synthetic');
 await search.press('Escape');
 assert.equal(await message.evaluate(input=>input===window.originalDiscussionInput&&document.activeElement===input),true);
 assert.equal(await message.inputValue(),'A synthetic unsent reply');
 assert.deepEqual(await message.evaluate(input=>[input.selectionStart,input.selectionEnd]),[5,5]);
 assert.equal(await search.inputValue(),'');
 assert.equal(await pane.isVisible(),true);
});

test('Mac account Chat restores its conversation, caret, scroll and draft after Notes search',async t=>{
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false});
 const conversation=app.agents.sharedConversation(user.id);
 for(let i=0;i<24;i++)app.store.insertMessage(user.id,{conversation_id:conversation.id,text:'Synthetic Mac chat message '+(i+1)},i%2?'assistant':'user');
 let writes=0;
 page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/messages'))writes++;});
 await openAgent(page,'Chat');
 const message=page.getByRole('textbox',{name:'Message',exact:true});
 await message.waitFor();
 await page.waitForFunction(()=>{const scroller=document.querySelector('.message-scroller');return scroller&&scroller.scrollHeight>scroller.clientHeight;});
 const scroller=page.locator('.message-scroller');
 await message.fill('Synthetic unsent Mac Chat draft.');
 await message.evaluate(node=>{window.originalMacChat=node;node.focus();node.setSelectionRange(6,6);});
 await scroller.evaluate(node=>{node.scrollTop=100;window.originalMacScroller=node;});
 const scrollBefore=await scroller.evaluate(node=>node.scrollTop);
 assert.ok(scrollBefore>0);
 await message.press('Meta+k');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
 assert.equal(await page.locator('.web-conversations-page[data-desktop-notes-search]').count(),1);
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await search.fill('synthetic');
 await search.press('Escape');
 await page.waitForFunction(()=>!document.querySelector('.web-conversations-page[data-desktop-notes-search]'));
 assert.equal(await page.locator('.web-conversations-page').evaluate(node=>node.open&&!node.inert&&getComputedStyle(node).visibility==='visible'),true);
 assert.equal(await message.evaluate(node=>node===window.originalMacChat&&node===document.activeElement),true);
 assert.equal(await message.inputValue(),'Synthetic unsent Mac Chat draft.');
 assert.deepEqual(await message.evaluate(node=>[node.selectionStart,node.selectionEnd]),[6,6]);
 assert.equal(await scroller.evaluate(node=>node===window.originalMacScroller),true);
 assert.equal(await scroller.evaluate(node=>node.scrollTop),scrollBefore);
 assert.equal(writes,0);
});

test('Mac discussion sidebar separates Agent settings, source actions and discussion controls',async t=>{
 let requests=0;
 const provider=async()=>{requests++;return Response.json({choices:[{message:{content:'Synthetic reply'}}]});};
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false,provider});
 const id=await page.locator('#saved-notes [data-record]').first().getAttribute('data-record');
 const thread=app.agents.contexts.card(user.id,'tormie',{record_id:id,version:1},'card','Synthetic discussion');
 app.store.insertMessage(user.id,{conversation_id:thread.id,text:'Synthetic saved question'},'user');
 app.store.createRecord(user.id,{text:'Synthetic optional note'},randomUUID());
 await composeOnCard(page,id);
 const pane=page.locator('.card-discussion-pane');
 const draft=pane.getByRole('textbox',{name:'Message',exact:true});
 await draft.fill('Synthetic unsent words');
 await page.setViewportSize({width:320,height:680});
 const heading=pane.locator('.account-conversation-heading');
 const settings=heading.getByRole('button',{name:'Tormie · Agent settings',exact:true});
 for(const part of ['.discussion-agent-mark','.discussion-agent-name']){
  await settings.locator(part).click();
  await pane.locator('.aw-settings-title h1').getByText('Tormie',{exact:true}).waitFor();
  const directory=pane.locator('.aw-discussion-directory');
  assert.equal(await directory.locator('.aw-roster').isVisible(),false);
  await directory.locator('> summary').click();
  await directory.locator('[data-inspect-agent="tormie"]').waitFor();
  assert.equal(await directory.locator('[data-compact-agent]').isVisible(),false);
  await page.keyboard.press('Escape');
  await settings.waitFor();
 }
 const more=heading.getByLabel('More',{exact:true});
 await more.press('ArrowDown');
 const items=heading.locator('.discussion-more-actions button');
 assert.deepEqual(await items.allInnerTexts(),['Sources','Activity','Explore further','Agent settings','Archive chat']);
 assert.equal(await items.first().evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Enter');
 const panel=pane.locator('.discussion-inspection');
 await panel.locator('.chat-source-row button').first().click();
 await panel.getByRole('button',{name:'Add to main chat draft'}).waitFor();
 await panel.getByRole('button',{name:'Add a follow-up'}).waitFor();
 await page.keyboard.press('Escape');
 await panel.getByRole('button',{name:'Add notes'}).click();
 const add=panel.getByRole('button',{name:'Add selected'});
 assert.equal(await add.isDisabled(),true);
 await panel.getByRole('checkbox',{name:'Synthetic optional note'}).check();
 assert.equal(await add.isEnabled(),true);
 await page.keyboard.press('Escape');
 await panel.getByRole('heading',{name:'Sources'}).waitFor();
 await page.keyboard.press('Escape');
 await more.click();
 await items.nth(1).click();
 const reload=panel.getByRole('button',{name:'Refresh'});
 await reload.click();
 await panel.getByText('No activity for this note version yet.').waitFor();
 await panel.locator('> header button').first().click();
 assert.equal(await draft.inputValue(),'Synthetic unsent words');
 assert.equal(requests,0);
 assert.equal(await heading.evaluate(el=>el.offsetHeight<=54&&el.scrollWidth<=el.clientWidth),true);
});

test('Mac note discussion loads history while responder discovery is slow and opens activity on request',async t=>{
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false});
 const card=page.locator('[data-record]').first();
 const recordID=await card.getAttribute('data-record');
 const conversation=app.agents.contexts.card(user.id,'tormie',{record_id:recordID,version:1},'card','Synthetic discussion');
 app.store.insertMessage(user.id,{conversation_id:conversation.id,text:'Synthetic saved discussion history'},'user');
 app.store.insertMessage(user.id,{conversation_id:conversation.id,text:'The original remains available from the note icon in the toolbar. You can continue this discussion while browsing Notes.',agent_id:'tormie'},'assistant');
 let release;
 const slowContacts=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 await page.route(/\/api\/shared\/(?:conversation-agents|agents)(?:\?|$)/,async route=>{await slowContacts;await route.continue();});
 await composeOnCard(page,recordID);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 await pane.getByText('Synthetic saved discussion history',{exact:true}).waitFor({timeout:5000});
 const message=pane.getByRole('textbox',{name:'Message',exact:true});
 await message.fill('A draft while the responder list loads');
 assert.equal(await pane.getByRole('button',{name:'Send',exact:true}).isDisabled(),true);
 release();
 await pane.getByRole('button',{name:'Send',exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('.card-discussion-pane button[aria-label="Send"]').disabled);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'mac-note-discussion.png')});
 await pane.getByLabel('More',{exact:true}).click();
 await pane.getByRole('button',{name:'Activity',exact:true}).click();
 await pane.getByRole('heading',{name:'Discussion activity',exact:true}).waitFor();
});

for(const engine of [chromium,webkit]){
 test(`${engine.name()}: PRODUCT-24 review card cancels or saves exact edited words once after a failed request`,{timeout:50000},async t=>{
  const proposed='## 今天下雪了\n\n今天下雪了。\n雪落在没说完的话上，\n也落在回家的路上。\n\n**Synthetic** #Winter';
  const edited='Synthetic reviewed note. Include three trials.\n\n保留用户最后编辑的原文。';
  const provider=async(_url,{body})=>{
   const input=JSON.parse(body);
   const results=input.messages.filter(message=>message.role==='tool').map(message=>JSON.parse(message.content));
   assert.equal(results.length,0,'the local review must not send approval context back to the model');
   assert.ok(input.tools.some(tool=>tool.function.name==='tormie_create_note'));
   return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{
    id:randomUUID(),type:'function',function:{name:'tormie_create_note',arguments:JSON.stringify({text:proposed})}
   }]}}]});
  };
  const {page,context,app,user,origin}=await fixture(t,engine,{provider});
  const starting=app.store.listRecords(user.id).total;
  const attempts=[];
  await context.route('**/api/v1/runs/*/tools/*/decision',async route=>{
   const request=route.request();
   const body=request.postDataJSON();
   if(!body.approved)return route.continue();
   attempts.push({url:request.url(),key:request.headers()['idempotency-key'],body});
   if(attempts.length===1)return route.abort('failed');
   return route.continue();
  });
  await openAgent(page);
  const input=page.getByRole('textbox',{name:'Message',exact:true});
  const submit=async text=>{await input.fill(text);await page.getByRole('button',{name:'Send',exact:true}).click();};
  const review=page.getByRole('article',{name:'Note draft',exact:true});
  const editor=review.getByRole('textbox',{name:'Note text Markdown source'});
  const preview=review.locator('.record-body');
  await submit('Please create this synthetic note for me to cancel.');
  await preview.waitFor();
  assert.equal(await preview.locator('h2').textContent(),'今天下雪了');
  assert.equal(await preview.locator('br').count(),2);
  assert.equal(await preview.locator('strong').textContent(),'Synthetic');
  assert.equal(await preview.locator('span.record-tag').textContent(),'#Winter');
  assert.equal(await review.getAttribute('data-record'),null);
  assert.equal(await review.locator('textarea').count(),0);
  assert.equal(app.store.listRecords(user.id).total,starting);
  await review.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByText('Note cancelled',{exact:true}).waitFor();
  await page.getByText('The proposed note was cancelled.',{exact:true}).waitFor();
  assert.equal(app.store.listRecords(user.id).total,starting);

  await submit('Please save a second synthetic note only after I review it.');
  await preview.waitFor();
  if(process.env.TORMIE_CASE24_SCREENSHOTS)await review.screenshot({path:join(process.env.TORMIE_CASE24_SCREENSHOTS,`product24-${engine.name()}-preview.png`)});
  await review.getByRole('button',{name:'Edit',exact:true}).click();
  const live=review.getByRole('textbox',{name:'Note text',exact:true});
  await live.locator('h2').waitFor();
  await live.evaluate(node=>{
   node.focus();
   const tail=node.querySelector('p').lastChild;
   getSelection().collapse(tail,tail.length);
  });
  await page.keyboard.type(' Snow.');
  if(process.env.TORMIE_CASE24_SCREENSHOTS)await review.screenshot({path:join(process.env.TORMIE_CASE24_SCREENSHOTS,`product24-${engine.name()}-edit.png`)});
  await live.press('Escape');
  assert.match(await preview.innerText(),/Snow\./);
  await review.getByRole('button',{name:'Edit',exact:true}).click();
  await page.keyboard.type(' More.');
  await review.getByRole('button',{name:'Markdown source'}).click();
  assert.equal(await editor.inputValue(),proposed.replace('路上。','路上。 Snow. More.'));
  await editor.fill('雪'.repeat(5500));
  assert.equal(await review.getByRole('button',{name:'Always allow',exact:true}).isEnabled(),false);
  const scroll = await editor.evaluate(field=>{
   const thread = field.closest('.message-scroller');
   thread.scrollTop = thread.scrollHeight;
   const top = thread.scrollTop;
   field.dispatchEvent(new InputEvent('input',{bubbles:true}));
   return {top,after:thread.scrollTop,overflow:field.scrollHeight-field.clientHeight};
  });
  assert.ok(scroll.top>0 && Math.abs(scroll.top-scroll.after)<2 && scroll.overflow<=1,
    'long Markdown grows in the thread without resetting scroll or using a nested scrollbar');
  await editor.fill('   ');
  assert.equal(await review.getByRole('button',{name:'Save note',exact:true}).isEnabled(),false);
  await editor.fill(edited);
  await review.getByRole('button',{name:'Preview',exact:true}).click();
  assert.equal(await preview.locator('p').last().textContent(),'保留用户最后编辑的原文。');
  if(process.env.TORMIE_CASE24_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_CASE24_SCREENSHOTS,`product24-${engine.name()}-review.png`)});
  await review.getByRole('button',{name:'Save note',exact:true}).click();
  await review.getByRole('alert').waitFor();
  assert.equal(app.store.listRecords(user.id).total,starting);
  assert.equal(attempts.length,1);
  assert.deepEqual(attempts[0].body,{approved:true,confirmation:{type:'note_create',text:edited}});
  await page.reload();await openAgent(page);await preview.waitFor();
  assert.equal(await preview.locator('p').allTextContents().then(text=>text.join('\n\n')),edited);
  assert.equal(await review.getByRole('button',{name:'Edit',exact:true}).count(),0);
  await review.getByRole('button',{name:'Save note',exact:true}).click();
  await page.getByText('Saved to Notes',{exact:true}).waitFor();
  const saved=page.getByRole('article',{name:'Saved to Notes',exact:true});
  assert.equal(await saved.locator('.record-body p').last().textContent(),'保留用户最后编辑的原文。');
  assert.ok((await saved.boundingBox()).width>600,'a short acknowledgement must not squeeze the saved card');
  assert.deepEqual(attempts,[attempts[0],attempts[0]]);
  const records=app.store.listRecords(user.id).records;
  assert.equal(records.length,starting+1);
  assert.equal(records.filter(record=>record.text===edited).length,1);
  assert.equal(records.some(record=>record.text===proposed),false);
  const opened=page.getByRole('button',{name:'Open saved note',exact:true});
  await opened.click();
  await page.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
  assert.equal(await page.locator('.discussion-source-text').textContent(),edited);
  const replay=await page.request.post(attempts[0].url,{headers:{'X-Tormie-User-ID':user.id,'Idempotency-Key':attempts[0].key},data:attempts[0].body});
  assert.equal(new URL(attempts[0].url).origin,origin);
  assert.equal(replay.status(),200);
  assert.equal(app.store.listRecords(user.id).total,starting+1);
 });
}
test('Agent note update renders a grounded suggestion, compares both originals and saves the reviewed version',async t=>{
 const proposed='## A winter walk\n\nThe path was **quiet**.\n\n- Home\n- Garden';
 const provider=async()=>Response.json({choices:[{message:{content:'I added the route.\n\n```tormie-note-edit\n'+proposed+'\n```'}}]});
 const {page,app,user,origin}=await fixture(t,chromium,{provider});
 const note=app.store.createRecord(user.id,{text:'## A winter walk\n\nThe path was quiet.'},randomUUID());
 const target={record_id:note.id,version:1,coordinate:'original_text'};
 const response=await page.request.post(origin+'/api/v1/messages',{
  headers:{'X-Tormie-User-ID':user.id,'Idempotency-Key':randomUUID()},
  data:{text:'Draft a synthetic note update with the route.',note_research:true,note_edit_target:target,sources:[{...target,quote:note.text}]},
 });
 assert.equal(response.status(),201);
 await openAgent(page);
 const suggestion=page.getByRole('region',{name:'Note changes'});
 await suggestion.getByRole('button',{name:'Apply changes'}).waitFor();
 assert.match(await suggestion.innerText(),/Home/);
 assert.equal(await suggestion.locator('.nr-remove.nr-preview-line').count(),1);
 assert.equal(await page.locator('.message-body pre code.language-tormie-note-edit').count(),0);
 await suggestion.getByRole('button',{name:'Review note update'}).click();
 const comparison=page.locator('.discussion-note-edit-comparison');
 await comparison.waitFor();
 assert.equal(await comparison.locator('.note-card').count(),2);
 assert.deepEqual(await comparison.locator('.agent-note-source pre').allTextContents(),[note.text,proposed]);
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,1);
 if(process.env.TORMIE_CASE24_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_CASE24_SCREENSHOTS,'update.png')});
 await page.getByRole('button',{name:'Save note version',exact:true}).click();
 await page.getByText('Saved as note version 2.',{exact:true}).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id,note.id).text,proposed);
 assert.equal(app.store.getRecordVersion(user.id,note.id,1).record.text,note.text);
});
for(const [engine,mac] of [[chromium,false],[webkit,true]]){
 test(`${mac?'Mac host in WebKit':engine.name()}: PRODUCT-22 persisted citations survive Notes order, tags, pagination and refresh`,{timeout:50000},async t=>{
  const scope='architecture';
  const tag='#Eval/Scope';
  const originals=['Synthetic architecture relies on the first revision.','Synthetic architecture evaluates a second option.'];
  const records=[];
  let providerCalls=0;
  const provider=async(_url,{body})=>{
   providerCalls++;
   const input=JSON.parse(body);
   if(providerCalls===2){
    assert.ok(!records.some(record=>JSON.stringify(input.messages).includes(record.id)));
    return Response.json({choices:[{message:{content:'Only tagged field notes. [Tagged](#tormie-source/'+filler[0].id+'/1/original_text)'}}]});
   }
   assert.ok(records.every(record=>JSON.stringify(input.messages).includes(record.text)));
   const opening=records.map((record,i)=>`Decision ${i+1}. [${i+1}](#tormie-source/${record.id}/1/original_text)`).join('\n\n');
   const followup=Array.from({length:12},(_,index)=>`Synthetic explanation ${index+1}. The source references remain fixed as the interface changes.`).join('\n\n');
   return Response.json({choices:[{message:{content:opening+'\n\n'+followup}}]});
  };
  // The Mac host opens Notes with its capture editor collapsed.
  const {page,context,app,user}=await fixture(t,engine,{provider,mac,needCapture:false});
  for(const [index,text] of originals.entries()){
   records.push(app.store.createRecord(user.id,{text,tags:['#Eval/Original'],
    captured_at:new Date(Date.UTC(2026,10,10,0,index)).toISOString()},randomUUID()));
  }
  const filler=Array.from({length:26},(_,index)=>app.store.createRecord(user.id,{
   text:`Synthetic architecture field note ${index}. ${'A longer note for stable pagination. '.repeat(4)}${tag}`,
   tags:[tag],captured_at:new Date(Date.UTC(2026,10,11,0,index)).toISOString()},randomUUID()));
  const recordsRoute=mac?'/api/shared/records':'/api/v1/records';
  const pages=[];
  page.on('response',response=>{
   const url=new URL(response.url());
   if(url.pathname===recordsRoute&&url.searchParams.has('cursor')&&url.searchParams.get('q')===scope)pages.push(response.status());
  });
  await context.route('**'+recordsRoute+'?*',route=>{
   const url=new URL(route.request().url());
   if(url.searchParams.get('q')===scope)url.searchParams.set('limit','20');
   return route.continue({url:url.href});
  });
  const feed=page.locator('[data-desktop-feed]');
  const cards=feed.locator('[data-record]');
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  const searchNotes=async()=>{await search.fill(scope);await search.press('Enter');};
  const pane=page.getByRole('dialog',{name:'Ask AI',exact:true});
  const open=async()=>{
   await page.locator('[data-ask-options]').click();
   await page.locator('[data-ask-matches]').click();
   await pane.waitFor();
  };
  const close=async()=>{await pane.getByRole('textbox',{name:'Message',exact:true}).press('Escape');await pane.waitFor({state:'hidden'});};
  const links=pane.locator('a.card-citation');
  const citations=async()=>links.evaluateAll(nodes=>nodes.map(node=>{
   const {record_id,version,coordinate,source_hash}=JSON.parse(node.dataset.cardCitation);
   return {number:node.textContent,record_id,version,coordinate,source_hash};
  }));
  const initialPage=page.waitForResponse(response=>{
   const url=new URL(response.url());
   return response.ok()&&url.pathname===recordsRoute&&url.searchParams.get('q')===scope&&!url.searchParams.has('cursor');
  });
  await searchNotes();
  await initialPage;
  await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===20);
  if(mac)await page.locator('[data-note-cache]').waitFor({state:'hidden'});
  assert.equal(await cards.count(),20);
  await open();
  await links.nth(1).waitFor({state:'attached'});
  const expected=app.store.validateSources(user.id,records.map(record=>({record_id:record.id,version:1})))
   .map(({record_id,version,coordinate,source_hash},index)=>({number:String(index+1),record_id,version,coordinate,source_hash}));
  assert.deepEqual(await citations(),expected);
  await pane.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic retained chat draft.');
  await close();
  app.store.updateRecord(user.id,records[0].id,{expected_version:1,text:'Synthetic architecture first note changed after the reply.'},randomUUID());

  const filters=page.getByRole('dialog',{name:'Filter notes',exact:true});
  await page.getByRole('button',{name:'Notes, filter notes',exact:true}).click();
  await filters.getByRole('combobox',{name:'Note order'}).selectOption('oldest');
  await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,records[0].id);
  await open();await links.nth(1).waitFor({state:'attached'});assert.deepEqual(await citations(),expected);await close();
  await page.locator(`[data-record="${filler[0].id}"] [data-record-tag]`).click();
  await page.waitForFunction(tag=>document.querySelector('[data-note-filter-status]').textContent.includes(tag),tag);
  await page.waitForFunction(id=>document.querySelector('#saved-notes [data-record]')?.dataset.record===id,filler[0].id);
  if(mac)await page.locator('[data-note-cache]').waitFor({state:'hidden'});
  assert.equal(await cards.count(),20);
  // WebKit can leave focus on the tag. A focused row is deliberately
  // pinned outside the virtual window, while readThrough checks contiguous rows.
  await search.focus();
  assert.deepEqual(await readThrough(page,26),filler.map(record=>record.id));
  assert.ok(pages.includes(200),'the continuation was read successfully');
  await open();
  await links.first().waitFor({state:'attached'});
  assert.deepEqual((await citations()).map(link=>link.record_id),[filler[0].id]);
  assert.equal(await pane.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'');
  await close();
  if(mac)await page.waitForLoadState('networkidle');
  await page.reload();
  await searchNotes();await open();await links.nth(1).waitFor({state:'attached'});
  assert.deepEqual(await citations(),expected);
  assert.equal(await pane.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic retained chat draft.');
  await links.first().scrollIntoViewIfNeeded();
  const viewport=pane.getByLabel('Conversation messages');
  const position=await viewport.evaluate(node=>node.scrollTop);
  const preview=page.getByRole('dialog',{name:'Cited card',exact:true});
  for(const [index,text] of originals.entries()){
   const link=links.nth(index);
   await link.hover();
   await preview.getByText(text,{exact:true}).waitFor();
   if(index===0)await preview.getByRole('button',{name:'Open cited version',exact:true}).click();
   else{
    await page.keyboard.press('Escape');
    await preview.waitFor({state:'hidden'});
    assert.equal(await viewport.evaluate(node=>node.scrollTop),position);
    await link.click();
   }
   await pane.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
   await pane.locator('.discussion-source-text').getByText(text,{exact:true}).waitFor();
   await pane.getByRole('button',{name:/Close details|Back to discussion/}).click();
   await pane.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor({state:'hidden'});
   assert.equal(await viewport.evaluate(node=>node.scrollTop),position);
   await preview.waitFor({state:'hidden'});
  }
  if(mac)await page.waitForLoadState('networkidle');
  assert.equal(providerCalls,2);
 });
}
for(const [engine,mac] of [[chromium,false],[webkit,false],[webkit,true]]){
 test(`${mac?'Mac host in WebKit':engine.name()}: PRODUCT-14 photo insight supplies paths and reads the saved image only on tool demand`,async t=>{
  const bodies=[];
  const provider=async(_url,{body})=>{
   const input=JSON.parse(body);bodies.push(input);
   const hasPhoto=input.messages.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='image_url'));
   if(bodies.length===2)return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
    {id:randomUUID(),type:'function',function:{name:'tormie_read_images',arguments:JSON.stringify({paths:['/note/'+note.id+'/v1/images/1']})}}
   ]}}]});
   return Response.json({choices:[{message:{content:hasPhoto?'Synthetic reply with inspected photo.':'Synthetic reply using the caption.'}}]});
  };
  const {default:sharp}=await import('sharp');
  const png=await sharp({create:{width:16,height:16,channels:3,background:'#d83218'}}).png().toBuffer();
  // Seed before sign-in. A reload can interrupt the Mac host's initial draft reads in WebKit.
  let note;
  const {page}=await fixture(t,engine,{provider,mac,needCapture:!mac,beforeNavigation:async({page,app,user,serviceOrigin})=>{
   const upload=await page.request.post(serviceOrigin+'/api/v1/assets',{data:png,
    headers:{...(mac?{Authorization:'Bearer '+app.store.issueSession(user.id).token}:{}),'Content-Type':'image/png','X-Filename':'synthetic-photo.png','X-Tormie-User-ID':user.id}});
   assert.equal(upload.status(),201,await upload.text());
   const {asset}=await upload.json();
   note=app.store.createRecord(user.id,{kind:'image',text:'Synthetic photo experiment.',
    assets:[{id:asset.id}]},randomUUID());
  }});
  await composeOnCard(page,note.id);
  const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
  if(!mac)await pane.getByRole('heading',{name:'Discuss note',exact:true}).waitFor();
  const consent=pane.getByRole('checkbox',{name:'Include images from this note',exact:true});
  const message=pane.getByRole('textbox',{name:'Message',exact:true});
  const send=pane.getByRole('button',{name:'Send',exact:true});
  assert.equal(await consent.count(),0);
  await page.waitForFunction(()=>document.querySelector('.discussion-miniature .discussion-note-photo')?.naturalWidth>0);
  assert.match(await pane.locator('.discussion-note-photo').getAttribute('src'),/\/preview\?.*size=480/);
  await message.fill('Review this experiment from the caption.');
  await send.click();
  await pane.getByText('Synthetic reply using the caption.',{exact:true}).waitFor();
  await message.fill('Analyze the selected photo.');
  const sent=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname===(mac?'/api/shared/messages':'/api/v1/messages'));
  await send.click();
  const wire=(await sent).postDataJSON();
  assert.equal(wire.analyze_card_images,undefined);
  assert.equal(wire.image_tools,true);
  assert.equal(wire.analyze_images,false);
  await pane.getByText('Synthetic reply with inspected photo.',{exact:true}).waitFor();
  assert.equal(await consent.count(),0);
  await pane.getByText('Inspected images',{exact:true}).waitFor();
  if(mac)await page.waitForLoadState('networkidle');
  if(mac&&process.env.TORMIE_IMAGE_PROOF)await page.screenshot({path:process.env.TORMIE_IMAGE_PROOF});
  assert.equal(bodies.length,3);
  for(const initial of bodies.slice(0,2)){
   assert.ok(initial.tools.some(tool=>tool.function.name==='tormie_read_images'));
   assert.ok(JSON.stringify(initial.messages).includes('/note/'+note.id+'/v1/images/1'));
   assert.ok(!JSON.stringify(initial).includes('data:image/'));
  }
  const photoParts=bodies[2].messages.flatMap(message=>Array.isArray(message.content)?message.content:[]);
  assert.deepEqual(photoParts.filter(part=>part.type==='image_url').map(part=>part.image_url.url),
   ['data:image/png;base64,'+png.toString('base64')]);
  assert.ok(JSON.stringify(bodies[1]).includes(note.id));
 });
}
for(const engine of [chromium,webkit]){
 test(`${engine.name()}: PRODUCT-14 the saved caption and transcript are distinct opt-in sources`,async t=>{
  const bodies=[];
  const provider=async(_url,{body})=>{
   bodies.push(JSON.parse(body));
   return Response.json({choices:[{message:{content:'Synthetic insight on the saved recording.'}}]});
  };
  const {page,app,user}=await fixture(t,engine,{provider});
  const caption='Synthetic caption for a saved recording.';
  const transcript='Synthetic transcript recommends two weeks of observation.';
  const note=app.store.createRecord(user.id,{kind:'audio',text:caption,
   meta:{text_layer:'original_text',transcript:{derived:true,text:transcript}}},randomUUID());
  await composeOnCard(page,note.id);
  const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
  await pane.getByRole('heading',{name:'Discuss note',exact:true}).waitFor();
  const consent=pane.getByRole('checkbox',{name:'Include both the saved caption and transcript',exact:true});
  assert.equal(await consent.isChecked(),false);
  await consent.check();
  await pane.getByRole('textbox',{name:'Message',exact:true}).fill('Review the complete synthetic recording context.');
  const sent=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/messages');
  await pane.getByRole('button',{name:'Send',exact:true}).click();
  assert.equal((await sent).postDataJSON().include_card_text_layers,true);
  await pane.getByText('Synthetic insight on the saved recording.',{exact:true}).waitFor();
  assert.equal(await consent.isChecked(),false);
  assert.equal(bodies.length,1);
  const prompt=JSON.stringify(bodies[0].messages);
  assert.ok(prompt.includes(caption)&&prompt.includes(transcript));
 });
 test(`${engine.name()}: discussion close stays on the right and Escape goes back one level without losing the draft`,async t=>{
  const {page}=await fixture(t,engine,{needCapture:false});
  const card=page.locator('[data-record]').first();
  const id=await card.getAttribute('data-record');
  const pane=page.locator('.card-discussion-pane');
  const draft=pane.getByRole('textbox',{name:'Message',exact:true});
  const source=pane.getByRole('button',{name:'View source',exact:true});
  const close=pane.locator('.discussion-close:visible');
  const back=pane.getByRole('button',{name:'Back to discussion',exact:true});
  const checkClose=async()=>{
   await close.waitFor();
   const [panel,button]=await Promise.all([pane.boundingBox(),close.boundingBox()]);
   assert.ok(button.width>=34&&button.height>=34);
   assert.ok(Math.abs(panel.x+panel.width-button.x-button.width-10)<=2);
   assert.ok(button.y-panel.y<12);
  };
  await composeOnCard(page,id);
  await draft.fill('Synthetic unsent question');
  await checkClose();
  assert.equal(await close.getAttribute('title'),'Close discussion (Esc)');
  assert.equal(await back.count(),0);
  await source.click();
  await back.waitFor();
  await checkClose();
  await page.keyboard.press('Escape');
  assert.equal(await draft.inputValue(),'Synthetic unsent question');
  await pane.locator('.conversation-agent-avatar').click();
  await back.waitFor();
  await page.setViewportSize({width:320,height:640});
  // The heading was already visible before resize. Wait for the new drawer
  // geometry before comparing the trailing edges of the panel and its button.
  await page.locator('.workspace[data-card-discussion-layout=drawer][data-companion-full] .discussion-agent-heading').waitFor();
  await checkClose();
  await close.click();
  await pane.waitFor({state:'detached'});
  await page.setViewportSize({width:1150,height:740});
  await composeOnCard(page,id);
  // The draft is restored before the composer accepts focus. WebKit would
  // otherwise dispatch Escape to the document body while the pane is busy.
  await page.waitForFunction(()=>document.querySelector('.card-discussion-pane[aria-busy="false"] .conversation-composer textarea:enabled')?.value==='Synthetic unsent question');
  await draft.press('Escape');
  await pane.waitFor({state:'detached'});
 });
 test(`${engine.name()}: a note discussion keeps Notes selected and its editor mounted`,async t=>{
  const {page,capture}=await fixture(t,engine);await capture.fill('Synthetic note before card discussion');
  const card=page.locator('[data-record]').first();
  const id=await card.getAttribute('data-record');
  assert.equal(await card.locator('[data-open-discussion]').count(),0,'the card has no separate discussion bubble');
  const insight=card.locator('.record-insight');
  const share=card.getByRole('button',{name:'Share card',exact:true});
  const opacity=locator=>locator.evaluate(node=>getComputedStyle(node).opacity);
  assert.equal((await insight.innerText()).trim(),'');
  assert.equal((await share.innerText()).trim(),'');
  await page.mouse.move(0,0);
  assert.deepEqual(await Promise.all([opacity(insight),opacity(share)]),['0','0']);
  await card.hover();
  assert.deepEqual(await Promise.all([opacity(insight),opacity(share)]),['1','1']);
  await page.mouse.move(0,0);
  await page.keyboard.press('Tab');
  await insight.focus();
  assert.deepEqual(await Promise.all([opacity(insight),opacity(share)]),['1','1']);
  await composeOnCard(page,id);
  await page.getByRole('heading',{name:'Discuss note',exact:true}).waitFor();
  assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
  assert.equal(await page.locator('.records-pane').isVisible(),true);
  const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
  const notes=page.locator('.records-pane');
  let noteBounds=await notes.boundingBox(),paneBounds=await pane.boundingBox();
  assert.ok(noteBounds.x+noteBounds.width<=paneBounds.x+1);
  await page.setViewportSize({width:650,height:700});
  await page.locator('.workspace[data-card-discussion-layout=drawer] .card-discussion-pane').waitFor();
  await pane.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  noteBounds=await notes.boundingBox();paneBounds=await pane.boundingBox();
  assert.ok(Math.abs(noteBounds.y-paneBounds.y)<=1);
  assert.ok(Math.abs(noteBounds.x+noteBounds.width-paneBounds.x-paneBounds.width)<=1);
  assert.ok(paneBounds.x>noteBounds.x && paneBounds.x<noteBounds.x+noteBounds.width);
  assert.equal(await notes.evaluate(n=>n.inert), true);
  assert.equal(await capture.innerText(),'Synthetic note before card discussion');
  await page.setViewportSize({width:1150,height:700});
  await page.locator('.workspace[data-card-discussion-layout=split] .card-discussion-pane').waitFor();
  assert.equal(await notes.evaluate(n=>n.inert), false);
  await capture.fill('Synthetic note edited with discussion visible');
  assert.equal(await pane.isVisible(),true);
  await page.getByRole('button',{name:'Back to note',exact:true}).click();await capture.waitFor();
  await pane.waitFor({state:'detached'});
  // Chromium on Linux reserves a scrollbar gutter inside the Notes border box.
  // The outer edges must align even when the two client widths differ.
  const [restored,frame]=await notes.evaluate(el=>[el,el.parentElement].map(node=>{
   const {left,right}=node.getBoundingClientRect();
   return {left,right};
  }));
  assert.ok(frame.right>frame.left);
  assert.deepEqual(restored,frame);
  assert.equal(await capture.innerText(),'Synthetic note edited with discussion visible');
 });
 test(`${engine.name()}: a note discussion gives source and Agent views the whole pane and restores the draft`,async t=>{
  const {page,app,user}=await fixture(t,engine);
  await page.setViewportSize({width:1150,height:740});
  await page.locator('[data-card-menu]').first().click();
  await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
  const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
  const message=pane.getByRole('textbox',{name:'Message',exact:true});
  const draft='Synthetic draft retained through the source and Agent views.';
  await message.fill(draft);
  assert.equal(await pane.locator('.discussion-miniature .record-body').innerText(),'Synthetic note for a separate discussion');
  assert.equal(await pane.locator('.message.user').count(),0);
  await message.evaluate(node=>window.discussionInput=node);
  const evidence=process.env.TORMIE_UI_EVIDENCE_DIR;
  const heading=pane.locator('.account-conversation-heading');
  assert.equal(await heading.getByRole('button',{name:'Back to note',exact:true}).isVisible(),true);
  assert.equal(await pane.locator('.desktop-workspace-heading').isVisible(),false);
  const source=pane.getByRole('button',{name:'View source',exact:true});
  assert.equal(await source.getAttribute('title'),'Synthetic note for a separate discussion · v1');
  assert.equal(await pane.locator('.discussion-reply-availability').evaluate(node=>getComputedStyle(node).position),'absolute');
  await pane.locator('.conversation-status.discussion-sr-only').getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
  const exactRead=page.waitForRequest(req=>req.method()==='GET'&&/\/api\/v1\/records\/[0-9a-f-]+\/versions\/1$/.test(new URL(req.url()).pathname));
  await source.click();
  await exactRead;
  await pane.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
  assert.equal(await message.isVisible(),false);
  const meta=pane.locator('.discussion-source-heading');
  assert.equal(await meta.locator('h3').innerText(),'Original text');
  assert.equal(await meta.locator('small').innerText(),'Version 1');
  const titleBox=await meta.locator('h3').boundingBox(),textBox=await pane.locator('.discussion-source-text').boundingBox();
  assert.ok(Math.abs(titleBox.x-textBox.x)<1 && titleBox.x-(await pane.boundingBox()).x>=16);
  if(evidence)await pane.screenshot({path:join(evidence,engine.name()+'-source.png')});
  assert.equal(await pane.locator('.discussion-inspection-body p').innerText(),'Synthetic note for a separate discussion');
  await page.keyboard.press('Escape');
  assert.equal(await source.evaluate(node=>node===document.activeElement),true);
  assert.equal(await message.inputValue(),draft);

  await pane.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
  const inspector=pane.getByRole('complementary',{name:'Agent space',exact:true});
  await inspector.getByRole('heading',{name:'Agent space',exact:true}).waitFor();
  assert.equal(await message.isVisible(),false);
  for(const [width,layout] of [[1150,'split'],[390,'drawer']]){
   await page.setViewportSize({width,height:740});
   await page.locator('.workspace[data-card-discussion-layout="'+layout+'"] .card-discussion-pane').waitFor();
   const [frame,view]=await Promise.all([pane.boundingBox(),inspector.boundingBox()]);
   assert.ok(Math.abs(view.width-frame.width)<=1);
   assert.ok(Math.abs(view.x-frame.x)<=1);
  }
  const back=inspector.getByRole('button',{name:'Back to discussion',exact:true});
  if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-agent-narrow.png')});
  const inspectorTop=(await back.boundingBox()).y;
  await inspector.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  assert.equal((await back.boundingBox()).y,inspectorTop);
  await inspector.getByRole('button',{name:'Back to discussion',exact:true}).click();
  assert.equal(await message.inputValue(),draft);
  assert.equal(await message.evaluate(node=>node===window.discussionInput),true);
  const composer=pane.locator('.conversation-composer');
  const fits=await composer.evaluate(form=>{
   const bounds=form.getBoundingClientRect();
   const controls=form.querySelectorAll('.conversation-composer-actions summary,.conversation-composer-actions button');
   return Array.from(controls).filter(control=>control.getClientRects().length).every(control=>{
    const {left,right}=control.getBoundingClientRect();
    return left>=bounds.left&&right<=bounds.right&&control.scrollWidth<=control.clientWidth;
   });
  });
  assert.equal(fits,true);

  app.store.createRecord(user.id,{text:'Synthetic second source'},randomUUID());
  const actions=pane.getByLabel('More',{exact:true});
  await actions.click();
  await pane.getByRole('button',{name:'Context',exact:true}).click();
  await pane.getByRole('button',{name:'Add notes',exact:true}).click();
  await pane.getByRole('checkbox',{name:'Synthetic second source',exact:true}).check();
  await pane.getByRole('button',{name:'Add selected',exact:true}).click();
  await pane.getByText('Unsent reference',{exact:true}).waitFor();
  assert.equal(await message.evaluate(node=>node===document.activeElement),true);
  assert.equal(await message.inputValue(),draft);

  const question='Could you find one idea worth keeping from these two notes?';
  const reply='Keep the concrete observation. You can turn it into a short note and revisit it later.';
  await message.fill(question);
  const send=pane.getByRole('button',{name:'Send',exact:true}).and(page.locator('button:enabled'));
  await send.waitFor();
  await send.focus();
  await send.press('Enter');
  const outgoing=pane.locator('.message.user').filter({hasText:question});
  await outgoing.waitFor().catch(async error=>{
   const status=await pane.locator('.conversation-status').textContent();
   throw Error(error.message+'\nSynthetic delivery status: '+status);
  });
  await outgoing.getByText(/^(?:Note · v1|[1-9]\d* sources?)$/).waitFor();
  const sentId=await outgoing.getAttribute('data-message-id');
  const sent=app.store.db.prepare('SELECT conversation_id FROM messages WHERE id=?').get(sentId);
  app.store.insertMessage(user.id,{conversation_id:sent.conversation_id,text:reply,agent_id:'tormie',agent_name:'Tormie'},'assistant');
  await actions.click();
  await heading.getByRole('button',{name:'Refresh',exact:true}).click();
  const incoming=pane.locator('.message.assistant').filter({hasText:reply});
  await incoming.waitFor();
  const [fromAgent,fromUser]=await Promise.all([incoming.boundingBox(),outgoing.boundingBox()]);
  assert.ok(fromAgent.x<fromUser.x,'Incoming and outgoing bubbles align to opposite edges');
  await actions.click();
  assert.equal(await pane.getByRole('button',{name:'New discussion',exact:true}).count(),0);
  await pane.getByRole('button',{name:'Archive',exact:true}).waitFor();
  await actions.press('Escape');
  assert.equal(await pane.getByRole('button',{name:'Archive',exact:true}).isVisible(),false);
  await message.fill('Let’s keep that. Can you make it shorter?');
  if(evidence){
   await page.screenshot({path:join(evidence,engine.name()+'-discussion-narrow.png')});
   await page.setViewportSize({width:1150,height:740});
   await page.screenshot({path:join(evidence,engine.name()+'-discussion.png')});
  }
  await actions.click();
  await heading.getByRole('button',{name:'Refresh',exact:true}).click();
  assert.equal(await message.inputValue(),'Let’s keep that. Can you make it shorter?');
  await heading.getByRole('button',{name:'Back to note',exact:true}).waitFor();
 });
 test(`${engine.name()}: Agent, navigation and Escape agree on the current page and retain both drafts`,async t=>{
  const {page,capture}=await fixture(t,engine);await capture.fill('Synthetic original stays in Notes');
  await capture.evaluate(node=>window.retainedNoteEditor=node);
  await openAgent(page);
  assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'false');
  assert.equal(await page.locator('#sidebar-nav-conversation').getAttribute('aria-current'),'page');
  assert.equal(await page.locator('.records-pane').isVisible(),false);
  const message=page.getByRole('textbox',{name:'Message',exact:true});await message.fill('Synthetic unsent conversation');
  await message.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true})));
  assert.equal(await page.locator('.web-conversations-page').count(),1,'IME Escape does not close the page');
  await page.keyboard.press('Escape');await page.locator('.desktop-workspace-dialog').waitFor({state:'detached'});
  assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
  assert.equal(await capture.innerText(),'Synthetic original stays in Notes');
  assert.equal(await capture.evaluate(node=>node===window.retainedNoteEditor),true);
  await page.locator('#sidebar-nav-conversation').click();await page.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic unsent conversation');
  await page.locator('#sidebar-nav-records').click();await capture.waitFor();
  assert.equal(await capture.innerText(),'Synthetic original stays in Notes');
 });
 test(`${engine.name()}: full conversations align with the host and keep search, header and Send usable across widths`,async t=>{
  const {page}=await fixture(t,engine,{enableAI:true});await openAgent(page);
  assert.match(await page.locator('meta[name="viewport"]').getAttribute('content'),/interactive-widget=resizes-content/,'a mobile keyboard resizes the layout viewport so the composer stays reachable');
  const frame=await page.locator('.card-main-frame').boundingBox(),dialog=await page.locator('.web-conversations-page').boundingBox();
  assert.ok(Math.abs(dialog.y-frame.y)<=1,'conversation starts below the host titlebar');
  assert.ok(dialog.y+dialog.height<=900+1,'conversation fits the viewport');
  assert.equal(await page.locator('.account-conversation-heading').getByRole('button',{name:'Sources',exact:true}).isVisible(),true);
  await page.getByRole('button',{name:'Chat history',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search chats'}).waitFor();
  assert.ok((await page.getByRole('searchbox',{name:'Search chats',exact:true}).boundingBox()).width>=170);
  await page.getByRole('searchbox',{name:'Search chats',exact:true}).fill('unmatched synthetic');
  await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/conversations'&&new URL(response.url()).searchParams.get('q')==='unmatched synthetic'),page.getByRole('searchbox',{name:'Search chats',exact:true}).press('Enter')]);
  await page.getByRole('searchbox',{name:'Search chats',exact:true}).fill('');
  await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/conversations'&&new URL(response.url()).searchParams.get('q')===''),page.getByRole('searchbox',{name:'Search chats',exact:true}).press('Enter')]);
  await page.keyboard.press('Escape');
  await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic draft across window sizes');
  await page.locator('.conversation-attachments summary').click();
  await page.locator('.conversation-composer').getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic attachment.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic original attachment')});
  await page.getByText('Synthetic attachment.txt',{exact:true}).waitFor();
  for(const {width,height} of [{width:999,height:760},{width:760,height:760},{width:390,height:760},{width:390,height:420},{width:1318,height:760}]){
   await page.setViewportSize({width,height});
   await page.waitForFunction(()=>{
    const frame=document.querySelector('.web-conversations-page').getBoundingClientRect();
    const send=document.querySelector('[data-chat-page] .conversation-composer .solid-button').getBoundingClientRect();
    return frame.right<=innerWidth+1&&frame.bottom<=innerHeight+1&&send.left>=0&&send.top>=0&&send.right<=innerWidth+1&&send.bottom<=innerHeight+1;
   });
   assert.equal(await page.locator('.web-conversations-page').evaluate(node=>node.matches(':modal')),false);
   const send=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();assert.ok(send.x>=0&&send.x+send.width<=width+1&&send.y>=0&&send.y+send.height<=height+1);
   assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic draft across window sizes');
   const centers=await page.locator('.conversation-composer-actions').evaluate(node=>
     ['.conversation-attachments>summary','.conversation-attachments+button','.solid-button'].map(selector=>{
      const rect=node.querySelector(selector).getBoundingClientRect();
      return rect.y+rect.height/2;
     }));
   assert.ok(Math.max(...centers)-Math.min(...centers)<2,'attachment, emoji and Send share one tool row');
   assert.equal(await page.locator('.conversation-composer').getByRole('checkbox',{name:/reply/i}).count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(width===390)assert.equal(await page.getByRole('button',{name:'Back to notes',exact:true}).isVisible(),true);
  }
  const out=resolve('.local/conversation-layout');await mkdir(out,{recursive:true});await page.screenshot({path:join(out,engine.name()+'-desktop.png')});
  await page.setViewportSize({width:390,height:760});await page.screenshot({path:join(out,engine.name()+'-mobile.png')});
  await page.getByRole('button',{name:'Back to notes',exact:true}).click();await page.locator('[data-mac-notes-capture]').waitFor().catch(async error=>{throw Error(error.message+'\nSynthetic return: '+await page.locator('body').innerText());});
 });
 test(`${engine.name()}: desktop chat has a framed transcript, clean bubbles and direct access to the latest message`,async t=>{
  const {page,app,user}=await fixture(t,engine,{enableAI:true});
  const primary=app.store.primaryConversation(user.id);
  for(let index=0;index<24;index++){
   app.store.insertMessage(user.id,{conversation_id:primary.id,text:`Synthetic chat message ${index} with enough words to test a long transcript.`,agent_id:'tormie',agent_name:'Tormie'},index%2?'assistant':'user');
  }
  await openAgent(page);
  const chat=page.locator('[data-chat-page]');
  const transcript=chat.locator('.message-scroller');
  const frame=chat.locator('.discussion-detail');
  const incoming=await chat.locator('.message.assistant > .message-body').first().evaluate(row=>getComputedStyle(row).backgroundColor);
  const outgoing=await chat.locator('.message.user').first().evaluate(row=>getComputedStyle(row).backgroundColor);
  assert.notEqual(incoming,'rgba(0, 0, 0, 0)');assert.notEqual(outgoing,incoming);
  assert.equal(await frame.evaluate(node=>parseFloat(getComputedStyle(node).borderTopWidth)>0),true);
  assert.equal(await chat.locator('.conversation-byline .author:visible').count(),0);
  await chat.getByRole('article',{name:'Reply from Tormie',exact:true}).first().waitFor();
  const composer=chat.getByRole('textbox',{name:'Message',exact:true});
  const initial=await composer.boundingBox();
  const draft='First line\nSecond line\nThird line';await composer.fill(draft);
  assert.ok((await composer.boundingBox()).height>initial.height);
  const send=chat.getByRole('button',{name:'Send',exact:true});
  assert.equal(await send.locator('svg').count(),1);
  const jump=chat.getByRole('button',{name:'Jump to latest',exact:true});
  await transcript.evaluate(node=>{node.scrollTop=0;});
  await jump.getByText(/\d+ below/).waitFor();
  await jump.click();await jump.waitFor({state:'hidden'});
  await transcript.evaluate(node=>{node.scrollTop=0;});await jump.waitFor();
  await transcript.press('Control+End');await jump.waitFor({state:'hidden'});
  assert.equal(await composer.inputValue(),draft);
  await page.setViewportSize({width:390,height:650});
  await composer.fill('A long unsent first line that should wrap naturally when the window is narrow.');
  await page.setViewportSize({width:320,height:650});
  await page.waitForFunction(()=>{const editor=document.querySelector('[data-chat-page] textarea');return editor.scrollHeight<=editor.clientHeight+1;});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 });
}

test('switching from Notes to an Agent finishes recording before hiding its controls',async t=>{
 const {page,context,capture}=await fixture(t,chromium);await context.grantPermissions(['microphone']);await capture.fill('Synthetic recording caption');
 // Retention needs a real nonempty original, rather than incidental navigation latency.
 await page.evaluate(()=>{const Recorder=MediaRecorder;window.MediaRecorder=class extends Recorder{constructor(...args){super(...args);this.addEventListener('dataavailable',event=>{if(event.data?.size)window.syntheticVoiceHasData=true;});}};});
 await page.getByRole('button',{name:'Record voice',exact:true}).click();await page.getByRole('button',{name:'Finish recording',exact:true}).waitFor();
 await page.waitForFunction(()=>window.syntheticVoiceHasData===true);
 await openAgent(page);await page.locator('#sidebar-nav-records').click();await capture.waitFor();
 assert.equal(await page.getByRole('button',{name:'Finish recording',exact:true}).count(),0);
 assert.equal(await capture.innerText(),'Synthetic recording caption');
 assert.ok(await page.locator('[data-capture-media] audio').count()>0,'the recorded original remains in Notes');
});

test('a failed pending Notes write keeps its editor and navigation visible',async t=>{
 const {page,capture}=await fixture(t,chromium);
 await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const save=WorkspaceDrafts.prototype.save;WorkspaceDrafts.prototype.save=function(key,value){if(window.failCaptureWrite&&key.startsWith('desktop-capture-v1:')&&!key.endsWith(':media'))return Promise.reject(Error('Synthetic capture persistence failed'));return save.call(this,key,value);};window.failCaptureWrite=true;});
 await capture.fill('Synthetic text survives a failed transition');
 await page.getByText('This draft was not confirmed on this device. Keep the editor open.',{exact:true}).waitFor();
 await page.locator('#sidebar-nav-conversation').click();
 await page.locator('[data-desktop-status]').getByText('Synthetic capture persistence failed',{exact:true}).waitFor();
 assert.equal(await page.locator('.desktop-workspace-dialog').count(),0);
 assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
 assert.equal(await capture.innerText(),'Synthetic text survives a failed transition');
 assert.equal(await capture.isVisible(),true);
 await page.evaluate(()=>window.failCaptureWrite=false);await capture.fill('Synthetic recovered transition draft');
});

test('a failed card draft blocks promotion to a full conversation without changing its presentation',async t=>{
 const {page}=await fixture(t,chromium);
 await page.locator('[data-card-menu]').first().click();await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await page.getByRole('heading',{name:'Discuss note',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const save=WorkspaceDrafts.prototype.save;WorkspaceDrafts.prototype.save=function(key,value){if(window.failCardWrite&&key.startsWith('account-conversation:'))return Promise.reject(Error('Synthetic card draft write failed'));return save.call(this,key,value);};window.failCardWrite=true;});
 const message=page.getByRole('textbox',{name:'Message',exact:true});await message.fill('Synthetic retained card draft');
 await page.locator('.conversation-status').getByText('Synthetic card draft write failed',{exact:true}).waitFor();
 await page.locator('#sidebar-nav-conversation').click();
 await page.locator('[data-desktop-status]').getByText('Synthetic card draft write failed',{exact:true}).waitFor();
 assert.equal(await page.locator('.card-discussion-pane').count(),1);
 assert.equal(await page.locator('.web-conversations-page').count(),0);
 assert.equal(await page.locator('.records-pane').isVisible(),true);
 assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
 assert.equal(await message.inputValue(),'Synthetic retained card draft');
 await page.evaluate(()=>window.failCardWrite=false);await message.fill('Synthetic recovered card draft');
 await page.locator('.conversation-status').getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 await openAgent(page);
 assert.equal(await page.locator('.account-conversation-heading').getByRole('button',{name:'Sources',exact:true}).isVisible(),true);
});

test('a delayed original cannot replace a later source in the full conversation', async t => {
 const {page,app,user}=await fixture(t,chromium);
 const first=app.store.createRecord(user.id,{text:'Synthetic slower original.'},'first-source');
 const second=app.store.createRecord(user.id,{text:'Synthetic latest selection.'},'second-source');
 const conversation_id=app.agents.sharedConversation(user.id).id;
 app.store.createMessage(user.id,{conversation_id,text:'Inspect these sources.',sources:[first,second].map(record=>({record_id:record.id,version:1}))},randomUUID());
 let release, arrived;
 const gate=new Promise(resolve=>{release=resolve;});
 const requested=new Promise(resolve=>{arrived=resolve;});
 t.after(release);
 const versionRoute='/api/v1/records/'+first.id+'/versions/1';
 await page.route('**'+versionRoute,async route=>{arrived();await gate;await route.continue();});
 await openAgent(page);
 const panel=page.locator('.web-conversations-page .chat-source-reader');
 await page.getByRole('button',{name:'2 sources',exact:true}).click();
 await requested;
 await panel.getByRole('button',{name:'Next source'}).click();
 await panel.locator('p.discussion-source-text').filter({hasText:second.text}).waitFor();
 const olderResponse=page.waitForResponse(response=>new URL(response.url()).pathname===versionRoute);
 release();
 const response=await olderResponse;
 await response.finished();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await panel.locator('p').textContent(),second.text);
});

test('a delayed Back cannot replace a newer explicit conversation navigation',async t=>{
 const {page}=await fixture(t,chromium);await openAgent(page);await page.setViewportSize({width:390,height:760});
 await page.locator('.web-conversations-page').evaluate(node=>window.previousConversationPage=node);
 await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const save=WorkspaceDrafts.prototype.save;let release;const gate=new Promise(r=>release=r);window.releaseChatWrite=()=>{window.holdChatWrite=false;release();};window.holdChatWrite=true;WorkspaceDrafts.prototype.save=async function(key,value){if(window.holdChatWrite&&key.startsWith('account-conversation:')){window.chatWriteHeld=true;await gate;}return save.call(this,key,value);};});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic draft during delayed navigation');
 await page.waitForFunction(()=>window.chatWriteHeld===true);
 await page.getByRole('button',{name:'Back to notes',exact:true}).click();
 await page.locator('#sidebar-toggle').click();await page.locator('#sidebar-nav-conversation').click();
 await page.evaluate(()=>window.releaseChatWrite());
 await page.waitForFunction(()=>!window.previousConversationPage.isConnected&&document.querySelector('#sidebar-nav-conversation')?.getAttribute('aria-current')==='page'&&document.querySelector('.conversation-composer textarea')?.value==='Synthetic draft during delayed navigation');
 assert.equal(await page.locator('.records-pane').isVisible(),false);
 assert.equal(await page.locator('.web-conversations-page').count(),1);
});

test('a blocked close preserves the conversation and Agent inspector as two readable columns',async t=>{
 const {page}=await fixture(t,chromium);await openAgent(page);
 await page.evaluate(async()=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const save=WorkspaceDrafts.prototype.save;WorkspaceDrafts.prototype.save=function(key,value){if(window.failInspectorChatWrite&&key.startsWith('account-conversation:'))return Promise.reject(Error('Synthetic inspector draft write failed'));return save.call(this,key,value);};window.failInspectorChatWrite=true;});
 const message=page.getByRole('textbox',{name:'Message',exact:true});await message.fill('Synthetic original while inspecting Agent');
 await page.locator('.conversation-status').getByText('Synthetic inspector draft write failed',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Close Agent space',exact:true}).waitFor();
 await page.locator('#sidebar-nav-records').click();await page.locator('[data-workspace-error]').getByText('Synthetic inspector draft write failed',{exact:true}).waitFor();
 const main=await page.locator('.workspace-conversation-panel').boundingBox(),inspector=await page.locator('[data-agent-inspector]').boundingBox();
 assert.ok(Math.abs(main.y-inspector.y)<=1&&inspector.x>=main.x+main.width-1);
 assert.ok(main.width>=400&&inspector.width>=200);
 assert.equal(await message.inputValue(),'Synthetic original while inspecting Agent');
 assert.equal(await page.locator('#sidebar-nav-conversation').getAttribute('aria-current'),'page');
 await page.evaluate(()=>window.failInspectorChatWrite=false);await message.fill('Synthetic inspector draft recovered');
 await page.getByRole('button',{name:'Close Agent space',exact:true}).click();
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open Tormie Agent space');
});

for(const engine of [chromium,webkit]){
 test(`${engine.name()}: the collapsed shared rail contains account text and exposes a usable More menu`,async t=>{
  const {page,capture}=await fixture(t,engine);await capture.fill('Synthetic writing remains while browsing menus');
  await page.locator('#sidebar-toggle').click();await page.mouse.move(800,20);
  const rail=page.locator('.shell');await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
  assert.equal(await page.locator('.account-row-copy').isVisible(),false);
  assert.equal(await page.locator('.account-caret').isVisible(),false);
  await page.locator('#sidebar-more-toggle').click();
  const menu=page.getByRole('menu',{name:'More',exact:true});await menu.waitFor();
  assert.equal(await rail.getAttribute('data-sidebar-state'),'rail');
  for(const item of await menu.getByRole('menuitem').all()){
   const box=await item.boundingBox();assert.ok(box.x>=60&&box.x+box.width<=1318&&box.y>=0&&box.y+box.height<=900);
   assert.equal(await item.evaluate(n=>document.elementFromPoint(n.getBoundingClientRect().x+10,n.getBoundingClientRect().y+10)?.closest('[role=menuitem]')===n),true);
  }
  await page.locator('#sidebar-more-toggle').press('ArrowDown');assert.equal(await page.getByRole('menuitem',{name:'Write a note',exact:true}).evaluate(n=>n===document.activeElement),true);
  await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  assert.equal(await page.locator('#sidebar-more-toggle').getAttribute('aria-expanded'),'false');
  await page.locator('#sidebar-nav-conversation').click();await page.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();await page.locator('#sidebar-more-toggle').click();await menu.waitFor();const settings=page.getByRole('menuitem',{name:'Settings',exact:true});assert.equal(await settings.evaluate(n=>document.elementFromPoint(n.getBoundingClientRect().x+10,n.getBoundingClientRect().y+10)?.closest('[role=menuitem]')===n),true,'menu remains above the conversation page');await settings.click();await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close workspace',exact:true}).click();
  assert.equal(await capture.innerText(),'Synthetic writing remains while browsing menus');
 });
 test(`${engine.name()}: the side chat drawer keeps note discussions out of ordinary chat`,async t=>{
  const {page,app,user,origin}=await fixture(t,engine);
  const record=app.store.createRecord(user.id,{text:'Synthetic draft source'},randomUUID());
  const session=app.store.issueSession(user.id);
  const post=(path,data)=>page.request.post(origin+'/api/v1'+path,{
   headers:{Authorization:'Bearer '+session.token,'Idempotency-Key':randomUUID()},data
  });
  const topicResponse=await post('/conversations',{kind:'topic',title:'Synthetic team chat'});
  assert.equal(topicResponse.status(),201);
  const {conversation:topic}=await topicResponse.json();
  assert.equal((await post('/messages',{conversation_id:topic.id,text:'Synthetic chat text',request_ai:false})).status(),201);
  const researchResponse=await post('/conversations',{kind:'topic',title:'Synthetic research history'});
  assert.equal(researchResponse.status(),201);
  const {conversation:research}=await researchResponse.json();
  const researchMessage=await post('/messages',{conversation_id:research.id,text:'Synthetic research question',request_ai:false});
  assert.equal(researchMessage.status(),201);
  const {message:question}=await researchMessage.json();
  (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user.id);
  app.runs.insert(user.id,{kind:'conversation',conversation_id:research.id,message_id:question.id,note_research:true,note_research_session:true});
  const response=await post('/messages',{text:'Synthetic note discussion question',
   card_context:{record_id:record.id,version:1},request_ai:false});
  assert.equal(response.status(),201);
  const {conversation:note}=await response.json();
  await openAgent(page);
  const editor=page.getByRole('textbox',{name:'Message',exact:true});
  await editor.fill('Synthetic main draft stays');
  await page.getByRole('button',{name:'Chat history',exact:true}).click();
  const drawer=page.locator('.conversation-directory');
  await drawer.getByRole('button',{name:topic.title,exact:true}).waitFor();
  assert.equal(await drawer.getByRole('button',{name:note.title,exact:true}).count(),0);
  assert.equal(await drawer.getByRole('button',{name:research.title,exact:true}).count(),0);
  const scope=drawer.getByRole('group',{name:'Switch chats'});
  assert.equal(await scope.getByRole('button',{name:'Chats',exact:true}).getAttribute('aria-pressed'),'true');
  const notes=scope.getByRole('button',{name:'Note discussions',exact:true});
  await notes.click();
  const discussion=drawer.getByRole('button',{name:note.title,exact:true});
  await discussion.waitFor();
  assert.equal(await notes.getAttribute('aria-pressed'),'true');
  assert.equal(await drawer.getByRole('button',{name:topic.title,exact:true}).count(),0);
  assert.equal(await editor.inputValue(),'Synthetic main draft stays');
  await discussion.click();
  await page.locator('.message-scroller').getByText('Synthetic note discussion question',{exact:true}).waitFor();
  await page.waitForFunction(title=>document.activeElement?.matches('.chat-identity h2')&&document.activeElement.textContent===title,note.title);
  await page.getByRole('button',{name:'Chat history',exact:true}).click();
  await notes.click();
  await drawer.getByRole('button',{name:research.title,exact:true}).click();
  await page.getByText('Synthetic research question',{exact:true}).waitFor();
  await page.getByText('Notes research history',{exact:true}).waitFor();
  assert.equal(await editor.count(),0);
  await page.getByRole('button',{name:'Back to main chat',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic main draft stays');
 });
 test(`${engine.name()}: Chat history and Sources share the corner without moving messages or losing drafts`,async t=>{
  const {page,app,user}=await fixture(t,engine);
  for(let n=0;n<16;n++){
   const topic=app.agents.contexts.topic(user.id,'tormie',{title:'Synthetic long conversation '+n+' · '+ '历史'.repeat(14)});
   app.store.insertMessage(user.id,{conversation_id:topic.id,text:'Synthetic chat'},'user');
  }
  await openAgent(page);
  const message=page.getByRole('textbox',{name:'Message',exact:true});
  await message.fill('Synthetic retained draft');
  const header=page.locator('.account-conversation-heading');
  const history=header.getByRole('button',{name:'Chat history',exact:true});
  const sources=header.getByRole('button',{name:'Sources',exact:true});
  const drawer=page.locator('.conversation-directory');
  const panel=page.locator('.discussion-inspection[data-sources]');
  const top=await header.boundingBox();
  await sources.click();
  await panel.getByRole('button',{name:'Add notes'}).click();
  await panel.getByRole('checkbox',{name:'Synthetic note for a separate discussion'}).check();
  await panel.getByRole('button',{name:'Add selected'}).click();
  await panel.getByText('Synthetic note for a separate discussion',{exact:true}).waitFor();
  assert.deepEqual(await header.boundingBox(),top);
  await history.click();
  await drawer.locator('time').first().waitFor();
  assert.equal(await panel.count(),0);
  assert.equal(await sources.getAttribute('aria-expanded'),'false');
  assert.equal(await drawer.locator('[aria-current=page]').innerText(),'Main chat');
  const search=drawer.getByRole('searchbox');
  const searchTop=(await search.boundingBox()).y;
  await drawer.locator('.chat-history-row').last().scrollIntoViewIfNeeded();
  assert.equal((await search.boundingBox()).y,searchTop);
  await search.fill('conversation 13');
  await drawer.getByText(/conversation 13/).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.chat-history-row').length===1);
  await sources.click();
  assert.equal(await drawer.isVisible(),false);
  await panel.getByRole('button',{name:'Remove from chat'}).click();
  await panel.getByText(/Add notes for the assistant/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await sources.evaluate(node=>document.activeElement===node),true);
  await header.getByLabel('Chat actions').click();
  await header.getByRole('button',{name:'New chat with notes'}).click();
  await panel.getByRole('textbox',{name:'Chat title'}).waitFor();
  await message.click();
  assert.equal(await panel.count(),0);
  assert.equal(await message.inputValue(),'Synthetic retained draft');
  assert.equal(await page.locator('.message.user').count(),0);
 });
 test(`${engine.name()}: the main chat keeps side chats out of the way and retains a side-chat draft`,async t=>{
  const {page,app}=await fixture(t,engine);await openAgent(page);
  const drawer=page.locator('.conversation-directory');
  const toggle=page.getByRole('button',{name:'Chat history',exact:true});
  const message=page.getByRole('textbox',{name:'Message',exact:true});
  assert.equal(await drawer.isVisible(),false);
  await message.fill('Synthetic primary draft');
  await toggle.click();await drawer.getByRole('searchbox').waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  assert.equal(await drawer.evaluate(node=>getComputedStyle(node.parentElement).display),'flex');
  await page.keyboard.press('Escape');assert.equal(await drawer.isVisible(),false);
  assert.equal(await toggle.evaluate(node=>node===document.activeElement),true);
  await toggle.click();await drawer.getByRole('button',{name:'New chat',exact:true}).click();
  await page.getByRole('heading',{name:'New chat',exact:true}).waitFor();
  assert.equal(await message.inputValue(),'');
  await message.fill('Explore the field notes together');
  await page.getByRole('button',{name:'Back to main chat',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic primary draft');
  assert.equal(app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='topic'").get().n,0);
  await toggle.click();await drawer.getByRole('button',{name:'New chat',exact:true}).click();
  await page.getByRole('heading',{name:'New chat',exact:true}).waitFor();await message.fill('A different unsent side chat');
  await page.getByRole('button',{name:'Back to main chat',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic primary draft');
  await page.route('**/api/v1/conversations?**',route=>route.fulfill({status:503,json:{error:{code:'unavailable'}}}),{times:1});
  await toggle.click();await drawer.getByRole('button',{name:'Retry',exact:true}).waitFor();
  await drawer.getByRole('button',{name:'Resume draft · A different unsent side chat',exact:true}).waitFor();
  await drawer.getByRole('button',{name:'Resume draft · Explore the field notes together',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Explore the field notes together');
  const words='Explore the field notes together';
  const [response]=await Promise.all([
   page.waitForResponse(response=>response.request().method()==='POST' && new URL(response.url()).pathname==='/api/v1/messages'
    && response.request().postDataJSON()?.text===words),
   page.getByRole('button',{name:'Send',exact:true}).click(),
  ]);
  assert.equal(response.status(),201);
  const {message:saved}=await response.json();
  const savedMessage=page.locator('.message.user[data-message-id="'+saved.id+'"]').getByText(words,{exact:true});
  await page.getByRole('heading',{name:'Explore the field notes together',exact:true}).waitFor();
  await savedMessage.waitFor();
  assert.equal(app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='topic'").get().n,1);
  await page.reload();await openAgent(page);
  await toggle.click();await drawer.getByRole('button',{name:'Explore the field notes together',exact:true}).click();
  await page.getByRole('heading',{name:'Explore the field notes together',exact:true}).waitFor();
  await savedMessage.waitFor();
  assert.equal(await drawer.isVisible(),false);
 });
}

test('reopening chat clears an interrupted draft after its exact message was saved',async t=>{
 const {page,app,user}=await fixture(t,chromium);await openAgent(page);
 const words='Synthetic delivered message with old local draft';
 await page.evaluate(async words=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const save=WorkspaceDrafts.prototype.save;
  WorkspaceDrafts.prototype.save=async function(key,value){
   const interrupted=value?.items?.find(item=>item.body.text===words);
   if(key==='workspace-delivery-v1'&&interrupted){
    window.interruptedMessage=interrupted.body;
    return new Promise(()=>{});
   }
   return save.call(this,key,value);
  };
 },words);
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await input.fill(words);await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.waitForFunction(()=>window.interruptedMessage);
 app.store.insertMessage(user.id,await page.evaluate(()=>window.interruptedMessage));
 await page.reload();await openAgent(page);
 const message=page.locator('.message-scroller .message.user').filter({hasText:words});
 await message.waitFor();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='');
 assert.equal(await message.count(),1);
});

for(const engine of [chromium,webkit]){
 test(engine.name()+': PRODUCT-15 the late card A reply and citation stay out of card B',{timeout:45000},async t=>{
  const firstGate=Promise.withResolvers(),secondGate=Promise.withResolvers();
  const received=Object.fromEntries(['A','B'].map(key=>[key,Promise.withResolvers()]));
  const notes={},requests=[],completions=[];
  const provider=async(_url,{body})=>{
   const input=JSON.parse(body);
   const question=input.messages.findLast(message=>message.role==='user').content;
   const key=question==='Analyze synthetic card A.'?'A':question==='Analyze synthetic card B.'?'B':null;
   assert.ok(key,'each provider request belongs to one submitted insight');
   requests.push(key);received[key].resolve(input);
   await (key==='A'?firstGate.promise:secondGate.promise);
   completions.push(key);
   return Response.json({choices:[{message:{content:'Synthetic insight '+key+' is ready. [Source '+key+
    '](#tormie-source/'+notes[key].id+'/1/original_text)'}}]});
  };
  const {page,app,user,origin}=await fixture(t,engine,{provider,providerTimeout:30000});
  const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
  for(const key of ['A','B'])notes[key]=app.store.createRecord(user.id,{text:'SYNTHETIC CARD '+key+' EVIDENCE'},randomUUID());
  const show=async key=>{
   await composeOnCard(page,notes[key].id);
   await pane.getByRole('textbox',{name:'Message',exact:true}).waitFor();
  };
  const back=async()=>{
   await pane.getByRole('button',{name:'Back to note',exact:true}).click();
   await pane.waitFor({state:'detached'});
  };
  const send=async key=>{
   await pane.getByRole('textbox',{name:'Message',exact:true}).fill('Analyze synthetic card '+key+'.');
   const response=page.waitForResponse(value=>value.request().method()==='POST'&&new URL(value.url()).pathname==='/api/v1/messages');
   await pane.getByRole('button',{name:'Send',exact:true}).click();
   const result=await response;
   assert.equal(result.status(),201,await result.text());
   return result.json();
  };
  const readRun=async id=>{
   const response=await page.request.get(origin+'/api/v1/runs/'+id,{headers:{'X-Tormie-User-ID':user.id}});
   assert.equal(response.status(),200,await response.text());
   return (await response.json()).run;
  };
  const citation=key=>pane.locator('a.card-citation').filter({hasText:'Source '+key});
  const assertCitation=async key=>{
   const link=citation(key);
   await link.waitFor();
   const ref=JSON.parse(await link.getAttribute('data-card-citation'));
   assert.equal(ref.record_id,notes[key].id);
   assert.equal(ref.version,1);
   assert.equal(ref.coordinate,'original_text');
  };
  try{
   await require('./helpers/ui.cjs').showAgentReplies(page);
   await show('A');
   const a=await send('A');
   await received.A.promise;
   assert.equal((await readRun(a.run.id)).status,'running');
   await back();
   await show('B');
   const b=await send('B');
   await received.B.promise;
   assert.notEqual(b.conversation.id,a.conversation.id);
   assert.notEqual(b.run.id,a.run.id);
   assert.equal((await readRun(a.run.id)).status,'running');
   assert.equal((await readRun(b.run.id)).status,'running');
   for(const [own,other] of [['A','B'],['B','A']]){
    const input=JSON.stringify(await received[own].promise);
    assert.ok(input.includes(notes[own].id)&&input.includes(notes[own].text));
    assert.equal(input.includes(notes[other].id)||input.includes(notes[other].text),false);
   }
   secondGate.resolve();
   await pane.getByText(/Synthetic insight B is ready/).waitFor();
   await assertCitation('B');
   assert.equal((await readRun(a.run.id)).status,'running');
   const before=await pane.locator('[data-account-messages]').innerText();
   firstGate.resolve();
   await expectRunComplete(a.run.id);
   await page.locator('[data-desktop-work="'+a.run.id+'"]').and(page.getByRole('button',{name:'Read result from Tormie · Completed',exact:true})).waitFor();
   assert.equal(await pane.locator('[data-account-messages]').innerText(),before);
   assert.equal(await citation('A').count(),0);
   await assertCitation('B');
   await back();
   await show('A');
   await pane.getByText(/Synthetic insight A is ready/).waitFor();
   assert.equal(await citation('B').count(),0);
   await assertCitation('A');
   assert.deepEqual(requests,['A','B']);
   assert.deepEqual(completions,['B','A']);
  }finally{
   firstGate.resolve();secondGate.resolve();
  }
  async function expectRunComplete(id){
   for(let attempt=0;attempt<100;attempt++){
    const run=await readRun(id);
    if(run.status==='complete')return;
    assert.equal(run.status,'running',JSON.stringify(run.error));
    await new Promise(resolve=>setTimeout(resolve,20));
   }
   assert.fail('The delayed card insight did not complete.');
  }
 });
}

for(const [engine,mac] of [[chromium,false],[webkit,true]])test(engine.name()+': Chat source reader keeps the turn and draft in place',async t=>{
 const {page,app,user}=await fixture(t,engine,{mac,needCapture:false});
 const primary=app.store.primaryConversation(user.id);
 const snippets=[
  '从码头走到老街，沿途有三处可以停下来休息。','周六的早市开得很早，八点前还能买到刚出炉的面包。',
  '河岸散步路线，傍晚从钟楼出发。','雨天备选路线，旧车站旁边有一家小书店。',
  '桥边的长椅正好能看日落。','渡船的末班时间要再确认一次。','在市场买的那把薄荷，回家后竟然生根了。',
  '沿河一路往北，经过两座桥就到植物园。','周日的露天电影搬到旧仓库了。','晨跑的时候发现一条穿过竹林的小路。',
  '码头附近的早餐店只开半天。','下次带相机，拍水面上的倒影。','老街上的明信片店每周一休息。','返程可以坐公交，车站在广场对面。',
 ];
 const sources=snippets.map(quote=>{
  const record=app.store.createRecord(user.id,{text:quote+'\n\n'+snippets.filter(line=>line!==quote).join('\n\n')},randomUUID());
  return {record_id:record.id,version:1,quote,coordinate:'original_text'};
 });
 app.store.insertMessage(user.id,{conversation_id:primary.id,text:'Synthetic walking notes',sources,agent_id:'tormie',agent_name:'Tormie'},'assistant');
 await openAgent(page,mac?'Chat':'With Tormie');
 const composer=page.locator('.conversation-composer textarea');
 await composer.fill('Synthetic unsent draft');
 const trigger=page.getByRole('button',{name:'14 sources'});
 const frame=page.locator('.discussion-detail');
 const before=await frame.boundingBox();
 await trigger.click();
 const reader=page.locator('.chat-source-reader');
 const body=reader.locator('.discussion-source-text');
 await body.waitFor();
 assert.ok((await body.textContent()).startsWith(sources[0].quote));
 assert.deepEqual(await frame.boundingBox(),before);
 await reader.locator('nav button').nth(2).click();
 await body.filter({hasText:sources[2].quote}).waitFor();
 assert.ok((await body.textContent()).startsWith(sources[2].quote));
 assert.equal(await reader.locator('nav [aria-current=true] span').textContent(),sources[2].quote);
 assert.ok(await reader.locator('article').evaluate(node=>node.scrollHeight>node.clientHeight));
 await reader.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({animations:'disabled',path:join(process.env.TORMIE_UI_EVIDENCE_DIR,engine.name()+'-reader.png')});
 await page.setViewportSize({width:400,height:650});
 await reader.getByRole('button',{name:'Previous source'}).click();
 await body.filter({hasText:sources[1].quote}).waitFor();
 assert.ok((await body.textContent()).startsWith(sources[1].quote));
 assert.ok(await reader.evaluate(node=>node.scrollWidth<=node.clientWidth));
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,engine.name()+'-compact.png')});
 await page.keyboard.press('Escape');
 await reader.waitFor({state:'detached'});
 assert.equal(await composer.inputValue(),'Synthetic unsent draft');
 assert.ok(await trigger.evaluate(node=>node===document.activeElement));
 await trigger.press('ArrowDown');
 await page.locator('.source-preview-open').nth(1).click();
 await body.filter({hasText:sources[1].quote}).waitFor();
 assert.ok((await body.textContent()).startsWith(sources[1].quote));
 await reader.getByRole('button',{name:'Draft note update'}).click();
 await reader.getByRole('alert').filter({hasText:'Finish or clear'}).waitFor();
 await reader.getByRole('button',{name:'Close details'}).click();
 assert.equal(await composer.inputValue(),'Synthetic unsent draft');
 await reader.waitFor({state:'detached'});
});

for (const [engine,mac] of [[chromium,false],[webkit,true]]) {
 test(`${engine.name()}: unsent chat attachments share one row above the caption, with local preview and removal`,async t=>{
  const {page}=await fixture(t,engine,{mac,enableAI:true,needCapture:false});
  await openAgent(page,mac?'Chat':'With Tormie');
  const composer=page.locator('.conversation-composer');
  const input=composer.locator('textarea');
  const picker=composer.getByLabel('Choose original files',{exact:true});
  const caption='这家书店适合办读书会吗？';
  await input.fill(caption);
  const selectionError=page.getByText('This file is empty. Choose another original.',{exact:true});
  await picker.setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
  await composer.locator('.capture-media-status').filter({hasText:'This file is empty'}).waitFor();
  assert.equal(await selectionError.count(),1);
  const photo=await require('sharp')({create:{width:360,height:640,channels:3,background:'#99b7cc'}}).png().toBuffer();
  const name='Reading club — December 2026.pdf';
  await picker.setInputFiles([
   {name:'bookshop.png',mimeType:'image/png',buffer:photo},
   {name,mimeType:'application/pdf',buffer:Buffer.alloc(184320,65)},
   {name:'window.mp4',mimeType:'video/mp4',buffer:require('node:fs').readFileSync(join(__dirname,'fixtures','synthetic-blue.mp4'))},
  ]);
  const rail=composer.locator('.chat-attachment-list');
  await rail.locator('img').evaluate(img=>img.decode());
  await composer.locator('.capture-media-status.capture-status-sr').filter({hasText:'Draft kept'}).waitFor();
  assert.equal(await selectionError.count(),0);
  assert.doesNotMatch(await rail.innerText(),/Download original|Remove|bookshop.png|not sent/);
  assert.match(await rail.innerText(),/PDF · 180 KB/);
  const evidence=process.env.TORMIE_UI_EVIDENCE_DIR;
  for (const width of [1318,390]) {
   await page.setViewportSize({width,height:780});
   await input.focus();
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   if(evidence)await composer.screenshot({path:join(evidence,`chat-${mac?'mac':'web'}-${width}.png`)});
   const rect=await rail.boundingBox();
   assert.ok(rect.height<=95 && rect.y+rect.height<=(await input.boundingBox()).y+1);
   assert.ok(await rail.evaluate(el=>el.scrollHeight<=el.clientHeight+1 && el.closest('form').scrollWidth<=el.closest('form').clientWidth+1));
   assert.equal(await composer.locator('.capture-media-status').evaluate(el=>getComputedStyle(el).position),'absolute');
  }
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  if(evidence)await composer.screenshot({path:join(evidence,`chat-${mac?'mac':'web'}-dark.png`)});
  await rail.getByRole('button',{name:'Preview bookshop.png'}).click();
  const preview=page.getByRole('dialog',{name:'Preview bookshop.png'});
  await preview.locator('img').evaluate(img=>img.decode());
  assert.equal(await preview.locator('img').evaluate(img=>img.naturalHeight),640);
  await page.keyboard.press('Escape');
  await preview.waitFor({state:'detached'});
  await page.emulateMedia({colorScheme:'light'});
  await rail.getByRole('button',{name:'Remove '+name}).click();
  assert.equal(await rail.locator('li').count(),2);
  assert.equal(await input.inputValue(),caption);
  await rail.getByRole('button',{name:'Preview window.mp4'}).click();
  const movie=page.getByRole('dialog',{name:'Preview window.mp4'});
  await movie.getByText('Download original',{exact:true}).waitFor();
  await movie.getByRole('button',{name:'Close preview'}).click();
  await rail.getByRole('button',{name:'Remove window.mp4'}).click();
  if(evidence)await composer.screenshot({path:join(evidence,`chat-${mac?'mac':'web'}-single.png`)});
  await rail.getByRole('button',{name:'Remove bookshop.png'}).click();
  assert.equal(await rail.isVisible(),false);
  assert.equal(await input.inputValue(),caption);
 });
}

for(const mac of [false,true])test((mac?'Mac':'Web')+' note shortcut opens silently and uses the main chat bubbles',async t=>{
 const question='Synthetic bubble comparison';
 const answer='Synthetic assistant answer';
 let requests=0;
 const provider=async()=>{requests++;return Response.json({choices:[{message:{content:answer}}]});};
 const {page,app,user}=await fixture(t,mac?webkit:chromium,{mac,provider,needCapture:false});
 const conversation_id=app.store.primaryConversation(user.id).id;
 app.store.insertMessage(user.id,{conversation_id,text:question},'user');
 app.store.insertMessage(user.id,{conversation_id,text:answer,agent_id:'tormie',agent_name:'Tormie'},'assistant');
 const noteID=await page.locator('[data-record]').first().getAttribute('data-record');
 await composeOnCard(page,noteID);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const input=pane.locator('textarea[name=message]:enabled');
 await input.waitFor();
 // The hint is assigned synchronously before insertion. Check the actual
 // enabled composer in this dialog without waiting on a new animation frame.
 assert.equal(await input.evaluate(el=>!!el.closest('.card-discussion-pane')),true);
 assert.equal(requests,0);
 assert.equal(await pane.locator('.message.user').count(),0);
 assert.equal(await input.getAttribute('enterkeyhint'),'send');
 await input.fill(question);
 await input.press('Enter');
 async function styles(root){
  const result=[];
  for(const [role,text] of [['user',question],['assistant',answer]]){
   const row=root.locator('.message.'+role+'[data-message-id]').filter({hasText:text}).first();
   await row.waitFor();
   result.push(await row.evaluate(el=>{
    const body=el.querySelector('.message-body');
    const bubble=el.classList.contains('user')?el:body.querySelector('.reply-piece')||body;
    const style=getComputedStyle(bubble),words=getComputedStyle(body.querySelector('p')||body);
    return [getComputedStyle(el).justifySelf,style.backgroundColor,style.color,style.borderRadius,
     style.boxShadow,style.padding,words.fontSize,words.lineHeight,words.fontWeight];
   }));
  }
  result.push(await root.locator('textarea[name=message]').first().evaluate(input=>{
   input.blur();
   return [input.closest('.conversation-fields'),input,input.closest('form').querySelector('.conversation-composer-actions>.solid-button')].map(el=>{
    const s=getComputedStyle(el);
    return [s.backgroundColor,s.color,s.borderRadius,s.padding,s.fontSize,s.lineHeight,s.minHeight];
   });
  }));
  return result;
 }
 async function variants(root){
  const regular=await styles(root);
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  if(!mac)await page.setViewportSize({width:390,height:844});
  const compact=await styles(root);
  if(!mac)await page.setViewportSize({width:1318,height:900});
  await page.emulateMedia({colorScheme:'light'});
  return {regular,compact};
 }
 const discussion=await variants(pane);
 assert.equal(requests,1);
 if(mac)await pane.locator('.discussion-close').click();
 else await pane.getByRole('button',{name:'Back to note',exact:true}).click();
 await pane.waitFor({state:'detached'});
 await openAgent(page,mac?'Chat':'With Tormie');
 const main=await variants(page.locator('[data-chat-page]'));
 assert.deepEqual(discussion,main);
});

test('Mac card discussion offers a reviewed change from ordinary chat and keeps the original',async t=>{
 const initial='週末讀書會 · 十二月\n\n週六上午十點，在河邊的小書店見。\n帶一本最近喜歡的書，一起讀幾頁。\n\n活動結束後，我們會沿著河岸散步。';
 const revised=initial.replace('週六上午十點','週日上午十點')+'\n\n简体中文版\n\n周日上午十点，在河边的小书店见。\n带一本最近喜欢的书，一起读几页。\n\n活动结束后，我们会沿着河岸散步。';
 const calls=[];
 const provider=async(_url,{body})=>{
  const request=JSON.parse(body);
  calls.push(request);
  if(calls.length===1)return Response.json({choices:[{message:{content:'可以加一版简体中文，放在原文后面。'}}]});
  const message=calls.length===2?{content:null,tool_calls:[{id:'edit',type:'function',function:{
    name:'tormie_edit_note',arguments:JSON.stringify({action:'rewrite',text:revised})
  }}]}:{content:'已拟好修改，把活动时间改到周日，并在文末加上简体中文版。'};
  return Response.json({choices:[{message,finish_reason:calls.length===2?'tool_calls':'stop'}]});
 };
 let note;
 const {page,app,user}=await fixture(t,webkit,{mac:true,needCapture:false,provider,beforeNavigation:({app,user})=>{
  note=app.store.createRecord(user.id,{text:initial},randomUUID());
 }});
 await composeOnCard(page,note.id);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 await pane.locator('.conversation-composer textarea').fill('还有其他版本建议吗？');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await pane.getByText('可以加一版简体中文，放在原文后面。',{exact:true}).waitFor();
 assert.equal(await pane.getByRole('button',{name:'Review note update'}).count(),0);
 await pane.locator('.conversation-composer textarea').fill('把读书会改到周日，后面再补一版简体中文。');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 const review=pane.getByRole('button',{name:'Review note update'});
 await review.waitFor();
 assert.ok(calls[1].tools.some(tool=>tool.function.name==='tormie_edit_note'));
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,1);
 const inline=pane.locator('.nr-card');
 const apply=inline.getByRole('button',{name:'Apply changes'});
 await apply.waitFor();
 assert.equal(await page.locator('dialog.note-review').count(),0);
 assert.deepEqual(await inline.locator('mark').allTextContents(),['六','日']);
 assert.equal(await pane.getByText('Drafted a note update',{exact:true}).count(),0);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await inline.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'inline.png')});
 await review.click();
 const panel=page.locator('dialog.note-review');
 await panel.waitFor();
 assert.equal(await panel.locator('.nr-line.nr-add').count(),8);
 assert.equal(await panel.locator('.nr-line.nr-remove').count(),1);
 assert.deepEqual(await panel.locator('mark').allTextContents(),['六','日']);
 const frame=await panel.boundingBox();
 await panel.getByRole('button',{name:'Original text',exact:true}).click();
 assert.deepEqual(await panel.boundingBox(),frame);
 await panel.getByRole('button',{name:'Revised',exact:true}).click();
 assert.deepEqual(await panel.boundingBox(),frame);
 assert.ok(await panel.locator('.agent-note-surface:visible').evaluate(node=>node.scrollWidth<=node.clientWidth));
 assert.ok((await panel.locator('.agent-note-surface:visible').innerText()).includes('简体中文版'));
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'revised.png')});
 await page.keyboard.press('Escape');
 await panel.waitFor({state:'detached'});
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,1);
 await apply.click();
 await inline.getByText('Saved · v2',{exact:true}).waitFor();
 assert.equal(await page.locator('dialog.note-review').count(),0);
 assert.equal(await apply.count(),0);
 await page.locator('[data-record="'+note.id+'"] .record-body').first().getByText('简体中文版',{exact:true}).first().waitFor();
 await review.click();
 await panel.getByText('Saved as note version 2.',{exact:true}).waitFor();
 assert.equal(await panel.locator('.nr-line.nr-add').count(),8);
 assert.equal(await panel.getByRole('button',{name:'Save note version'}).count(),0);
 assert.equal(app.store.getCurrentRecord(user.id,note.id).text,revised);
 assert.equal(app.store.getRecordVersion(user.id,note.id,1).record.text,initial);
});

for(const mac of [false,true])test((mac?'Mac':'Web')+' card session restores history and draft before the service responds',async t=>{
 let calls=0;
 const provider=async()=>Response.json({choices:[{message:{content:'Synthetic local reply '+(++calls)}}]});
 const {page}=await fixture(t,mac?webkit:chromium,{mac,provider,needCapture:false});
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const input=pane.locator('textarea[name=message]:enabled');
 const noteID=await page.locator('[data-record]').first().getAttribute('data-record');
 await composeOnCard(page,noteID);
 await input.fill('Draft before the first message');
 if(mac)await pane.locator('.discussion-close').click();
 else await pane.getByRole('button',{name:'Back to note',exact:true}).click();
 await pane.waitFor({state:'detached'});
 let release;
 const delay=new Promise(resolve=>{release=resolve;});
 const contextPath='**/conversations/card-context?*';
 await page.route(contextPath,async route=>{await delay;await route.continue().catch(()=>{});});
 try{
  await composeOnCard(page,noteID);
  await input.waitFor({timeout:5000});
  assert.equal(await input.inputValue(),'Draft before the first message');
  assert.equal(calls,0);
 }finally{release();await page.unroute(contextPath);}
 await input.fill('Synthetic local card');
 await input.press('Enter');
 await pane.getByText('Synthetic local reply 1',{exact:true}).first().waitFor();
 await input.fill('Keep this next draft');
 await page.waitForLoadState('networkidle');
 if(mac)await pane.locator('.discussion-close').click();
 else await pane.getByRole('button',{name:'Back to note',exact:true}).click();
 await pane.waitFor({state:'detached'});
 const path=mac?'**/api/shared/**':'**/api/v1/**';
 const blocked=[];
 let unblock;
 const gate=new Promise(resolve=>{unblock=resolve;});
 await page.route(path,async route=>{
  const url=new URL(route.request().url());
  if(/\/(conversations\/card-context|messages|privacy|records\/)/.test(url.pathname)){
   blocked.push(url.pathname);await gate;
  }
  await route.continue().catch(()=>{});
 });
 try{
  await composeOnCard(page,noteID);
  await input.waitFor({timeout:5000});
  assert.equal(await input.inputValue(),'Keep this next draft');
  await pane.getByText('Synthetic local reply 1',{exact:true}).first().waitFor({timeout:3000});
  assert.ok(blocked.some(path=>path.endsWith('card-context')));
  assert.equal(calls,1);
  await input.fill('Queued follow-up');
  await input.press('Enter');
  await page.waitForFunction(()=>document.querySelector('[data-note-discussion] textarea[name=message]')?.value==='',
    undefined,{timeout:4000});
  await input.fill('Draft written before delivery');
  assert.equal(calls,1);
 }finally{unblock();}
 await pane.getByText('Synthetic local reply 2',{exact:true}).first().waitFor();
 assert.equal(await input.inputValue(),'Draft written before delivery');
 assert.equal(calls,2);
});

for(const stale of [false,true])test('Web inline edit '+(stale?'rejects changes to the original':'applies a fenced addition with one click'),async t=>{
 const initial='Threads · Synthetic\n\n```text\n繁體介紹\n```';
 let note,calls=0;
 const provider=async(_url,{body})=>{
  if(++calls===1){
   const anchor=JSON.parse(body).messages.find(m=>m.content?.startsWith?.('Discussion anchor'));
   assert.equal(JSON.parse(anchor.content.split('\n').slice(1).join('\n')).quote,initial);
   return Response.json({choices:[{message:{content:null,tool_calls:[{id:'draft',type:'function',function:{
    name:'tormie_edit_note',arguments:JSON.stringify({action:'append',text:'简体介绍'})
   }}]},finish_reason:'tool_calls'}]});
  }
  return Response.json({choices:[{message:{content:'Added a translation.'}}]});
 };
 const {page,app,user}=await fixture(t,chromium,{provider,needCapture:false,beforeNavigation:({app,user})=>{
  note=app.store.createRecord(user.id,{text:initial},randomUUID());
 }});
 await composeOnCard(page,note.id);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 const input=pane.locator('textarea[name=message]:enabled');
 await input.fill('Append a Simplified Chinese version.');
 await input.press('Enter');
 const inline=pane.locator('.nr-card');
 await inline.getByText('简体介绍',{exact:true}).waitFor();
 const apply=inline.getByRole('button',{name:'Apply changes'});
 if(stale)app.store.updateRecord(user.id,note.id,{text:'Other device',expected_version:1},randomUUID());
 await apply.click();
 await inline.getByText(stale?/out of date/:/Saved · v2/).waitFor();
 assert.equal(await page.locator('dialog.note-review').count(),0);
 assert.equal(await apply.count(),0);
 assert.equal(app.store.getCurrentRecord(user.id,note.id).text,stale?'Other device':initial+'\n\n```text\n简体介绍\n```');
});

test('narrow Chat headers keep the responder name on one line with icon-only history and Sources actions', async t => {
  const { page } = await fixture(t, chromium, { needCapture: false });
  await openAgent(page);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await page.waitForFunction(width => { const heading = document.querySelector('[data-chat-page] .account-conversation-heading'); return innerWidth === width && heading && heading.getBoundingClientRect().width >= width - 30 && getComputedStyle(heading.querySelector('.chat-identity h2')).whiteSpace === 'nowrap'; }, width);
    const layout = await page.evaluate(() => {
      const heading = document.querySelector('[data-chat-page] .account-conversation-heading');
      const title = heading.querySelector('.chat-identity h2');
      const history = heading.querySelector('.side-chats-toggle');
      const sources = heading.querySelector('.chat-header-icon');
      const box = node => { const rect = node.getBoundingClientRect(); return { width: Math.round(rect.width), height: Math.round(rect.height) }; };
      return {
        heading: box(heading), title: box(title), history: box(history), sources: box(sources),
        titleWrap: getComputedStyle(title).whiteSpace,
        historyLabel: getComputedStyle(history.querySelector('span')).display,
        historyIcon: getComputedStyle(history.querySelector('svg')).display,
        sourcesLabel: getComputedStyle(sources.querySelector('span')).display,
        sourcesIcon: getComputedStyle(sources.querySelector('svg')).display,
        overflow: document.documentElement.scrollWidth > innerWidth
      };
    });
    assert.equal(layout.overflow, false);
    assert.equal(layout.titleWrap, 'nowrap');
    assert.ok(layout.title.height <= 24, 'responder name stays on one line at ' + width);
    assert.ok(layout.title.width >= 70, 'responder name keeps usable width at ' + width);
    assert.ok(layout.heading.height <= 60, 'compact header stays one row at ' + width);
    assert.equal(layout.historyLabel, 'none');
    assert.equal(layout.historyIcon, 'block');
    assert.equal(layout.sourcesLabel, 'none');
    assert.equal(layout.sourcesIcon, 'block');
    assert.ok(layout.history.width >= 36 && layout.history.height >= 36);
    assert.ok(layout.sources.width >= 36 && layout.sources.height >= 36);
    assert.equal(await page.locator('.account-conversation-heading').getByRole('button', { name: 'Chat history', exact: true }).isVisible(), true);
    assert.equal(await page.locator('.account-conversation-heading').getByRole('button', { name: 'Sources', exact: true }).isVisible(), true);
  }
  await page.getByRole('button', { name: 'Chat history', exact: true }).click();
  await page.locator('.conversation-directory').waitFor();
  assert.equal(await page.locator('.side-chats-toggle').getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  await page.locator('.discussion-inspection[data-sources]').waitFor();
  await page.locator('.conversation-directory').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.discussion-inspection[data-sources]').isVisible(), true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-chat-page] .side-chats-toggle span')).display === 'block');
  assert.equal(await page.locator('.account-conversation-heading').getByRole('button', { name: 'Sources', exact: true }).isVisible(), true);
});

test('coarse touch keeps 44px Chat controls while the narrow responder and agent name fit', async t => {
  const { page } = await fixture(t, chromium, { needCapture: false, hasTouch: true });
  await openAgent(page);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await page.waitForFunction(width => {
      const heading = document.querySelector('[data-chat-page] .account-conversation-heading');
      return innerWidth === width && heading && heading.getBoundingClientRect().width >= width - 20;
    }, width);
    const layout = await page.evaluate(() => {
      const heading = document.querySelector('[data-chat-page] .account-conversation-heading');
      const title = heading.querySelector('.chat-identity h2');
      const avatar = heading.querySelector('.conversation-agent-avatar');
      const responder = document.querySelector('select.conversation-responder');
      const style = getComputedStyle(responder);
      const box = node => { const rect = node.getBoundingClientRect(); return { width: Math.round(rect.width), height: Math.round(rect.height) }; };
      return {
        heading: box(heading), title: box(title), gap: getComputedStyle(heading).gap,
        avatar: getComputedStyle(avatar).display,
        controls: [...heading.querySelectorAll('.conversation-back,.conversation-header-tools button,.conversation-header-tools summary')].map(box),
        responder: box(responder),
        responderPadding: [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)],
        responderMark: getComputedStyle(document.querySelector('.conversation-responder-mark')).display,
        responderArrow: style.backgroundImage,
        overflow: document.documentElement.scrollWidth > innerWidth
      };
    });
    assert.equal(layout.overflow, false);
    assert.equal(layout.title.height <= 24, true);
    assert.ok(layout.controls.length >= 4 && layout.controls.every(control => control.width >= 44 && control.height >= 44), 'header controls stay 44px touch targets at ' + width);
    const content = layout.responder.width - layout.responderPadding[0] - layout.responderPadding[1];
    assert.ok(content >= 40, 'responder text keeps room for the agent name at ' + width + ': ' + content);
    assert.equal(layout.responderArrow, 'none', 'the responder keeps its own avatar and chevron instead of the global select gutter');
    if (width === 320) {
      assert.ok(layout.title.width >= 106, 'With Tormie stays readable at 320: ' + layout.title.width);
      assert.equal(layout.avatar, 'none');
      assert.equal(layout.gap, '2px');
      assert.equal(layout.responderMark, 'none');
    } else {
      assert.ok(layout.title.width >= 92, 'With Tormie stays readable at 360: ' + layout.title.width);
      assert.equal(layout.avatar, 'grid');
      assert.equal(layout.gap, '4px');
      assert.equal(layout.responderMark, 'grid');
    }
  }
});
