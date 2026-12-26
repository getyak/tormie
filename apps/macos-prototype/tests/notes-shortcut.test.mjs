import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {join} from 'node:path';

test('Notes returns from a local Agent to the account feed and keeps local search explicit',async t=>{
 let holdNotes=false,releaseNotes;
 const pendingNotes=new Promise(resolve=>{releaseNotes=resolve;});
 t.after(releaseNotes);
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  searchPage:async({route,params,state})=>{
   if(holdNotes&&!params.get('q'))await pendingNotes;
   return route.fulfill({json:{records:state.records.filter(note=>
    note.text.toLowerCase().includes((params.get('q')||'').toLowerCase())),tag_scope:null,next_cursor:null}});
  }});
 const thread={id:'direct-one',direct:true,agentId:'one',agentRevision:1,messages:[]};
 state.threads.push(thread);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 await capture.fill('Synthetic account capture draft');
 const pi=page.locator('[data-desktop-agent="one"]');
 await pi.click();
 const reply=page.getByRole('textbox',{name:'Reply to Pi',exact:true});
 await reply.waitFor();
 assert.equal(await page.locator('.common-desktop-root').count(),1);
 assert.equal(await page.getByRole('button',{name:'Account workspace',exact:true}).count(),0);
 await reply.fill('Synthetic unsent Pi reply');
 holdNotes=true;
 const requestedNotes=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/shared/records');
 await page.keyboard.press('Meta+k');
 await requestedNotes;

 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await page.keyboard.type('ordinaryx');
 await page.keyboard.press('Backspace');
 await page.keyboard.press('Meta+k');
 assert.equal(await search.count(),1);
 assert.equal(await search.inputValue(),'ordinary');
 releaseNotes();
 await search.press('Enter');
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.getByText('An ordinary synthetic note.',{exact:true}).waitFor();
 await feed.getByText('Synthetic current version.',{exact:true}).waitFor({state:'detached'});
 assert.equal(await page.locator('#mac-note-search-panel').count(),0);
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic account capture draft');
 await search.press('Escape');
 await reply.waitFor();
 assert.equal(await reply.evaluate(node=>node===document.activeElement),true);
 await page.locator('#sidebar-nav-records').click();
 await feed.getByText('Synthetic current version.',{exact:true}).waitFor();

 await pi.click();
 assert.equal(await reply.inputValue(),'Synthetic unsent Pi reply');
 await page.locator('#sidebar-nav-tags').click();
 await page.locator('#sidebar-nav-tags[aria-expanded="true"]').waitFor();

 await page.getByText('More',{exact:true}).click();
 await page.getByRole('menuitem',{name:'Local notes',exact:true}).click();
 await page.getByRole('heading',{name:'Local notes',exact:true}).waitFor();
 await page.keyboard.press('Meta+k');
 await page.getByRole('region',{name:'Search notes',exact:true}).getByRole('searchbox').waitFor();
 await page.locator('#sidebar-nav-records').click();
 await search.waitFor();
 assert.equal(await page.locator('#mac-note-search-panel').count(),0);
 assert.deepEqual(errors,[]);
});

test('opening Local notes waits for the latest unsent account card edit',async t=>{
 const {page,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 let markWriteStarted,releaseWrite;
 const writeStarted=new Promise(resolve=>{markWriteStarted=resolve;});
 const heldWrite=new Promise(resolve=>{releaseWrite=resolve;});
 t.after(releaseWrite);
 let writes=0;
 await page.route('**/api/client-drafts?**',async route=>{
  const request=route.request();
  const key=new URL(request.url()).searchParams.get('key');
  if(request.method()==='PUT'&&key?.includes('account-record-edit:note')&&++writes===1){
   markWriteStarted();
   await heldWrite;
  }
  await route.fallback();
 });
 const card=page.locator('[data-record="note"]');
 await card.locator('.record-body').dblclick();
 const editor=card.getByRole('textbox',{name:'Edit note'});
 await editor.fill('First synthetic card edit');
 await writeStarted;
 const latest='Latest synthetic card edit';
 await editor.fill(latest);
 try{
  await page.getByText('More',{exact:true}).click();
  await page.getByRole('menuitem',{name:'Local notes',exact:true}).click();
  assert.equal(await editor.isVisible(),true);
 }finally{releaseWrite();}
 await page.getByRole('heading',{name:'Local notes',exact:true}).waitFor();
 assert.equal([...drafts.entries()].find(([key])=>key.includes('account-record-edit:note'))?.[1]?.text,latest);
 assert.deepEqual(errors,[]);
});

test('Mac local research freezes searched versions, retains the draft and links inspected evidence',async t=>{
 const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  searchPage:({route,state,params})=>route.fulfill({json:{records:params.get('q')?state.records.slice(0,1):state.records,sort_scope:'newest',next_cursor:null}})});
 const id='44a7bb35-ce67-4ed8-aac7-006ff1ae019e';
 state.records[0].id=id;
 state.agents[0].capabilities={connections:[{id:'tormie-cards',tools:['tormie_notes_read']}]};
 const thread={id:'existing-local-chat',direct:true,agentId:'one',agentRevision:1,messages:[
  {id:'earlier-message',role:'assistant',text:'Previous local reply',at:'2026-11-10T01:00:00Z'}]};
 state.threads.push(thread);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 await page.locator('[data-desktop-agent="one"]').click();
 const reply=page.getByRole('textbox',{name:'Reply to Pi',exact:true});
 await page.getByText('Previous local reply').waitFor();
 await reply.fill('Compare the selected note with my question.');
 await page.getByRole('button',{name:'Search Notes',exact:true}).click();
 await page.getByRole('searchbox',{name:'Search Notes',exact:true}).fill('synthetic');
 await page.getByRole('button',{name:'Use notes in chat',exact:true}).click();
 await page.getByText('1 exact note versions selected').waitFor();
 assert.equal(await reply.inputValue(),'Compare the selected note with my question.');
 assert.equal(await page.locator('.common-desktop-root').count(),1);
 const ref={record_id:id,version:2,coordinate:'original_text'};
 const run={id:'research-turn',threadId:thread.id,agentId:'one',status:'completed',researchRefs:[{record_id:id,version:2}],
  toolRequests:[{status:'completed',connectionId:'tormie-cards',name:'tormie_notes_read',result:{ref,text:'Synthetic inspected source.'}}]};
 const citation='[Saved note](#tormie-source/'+id+'/2/original_text)';
 await page.route('**/api/threads/'+thread.id+'/messages',async route=>{
  assert.deepEqual(route.request().postDataJSON().research_refs,run.researchRefs);
  thread.messages.push({id:'reply-with-source',role:'assistant',runId:run.id,text:citation,at:'2026-11-10T01:05:00Z'});
  state.runs.push(run);
  await route.fulfill({json:{threadId:thread.id,runId:run.id,state}});
 });
 await page.getByRole('button',{name:'Send follow-up',exact:true}).click();
 await page.getByText('1 of 1 selected notes inspected').waitFor();
 assert.equal(await page.locator('[data-citation-run="research-turn"] a[data-card-citation]').count(),2);
 assert.equal(await reply.inputValue(),'');
 assert.deepEqual(errors,[]);
});

test('Mac duplicate review scans first and moves only the confirmed version to Trash',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const older={id:'first',version:1,kind:'text',assets:[],tags:['#qa'],text:'Synthetic repeated note.',createdAt:'2026-11-10T00:00:00Z'};
 const newer={...older,id:'second',version:2,createdAt:'2026-11-11T00:00:00Z'};
 state.records=[older,newer,{...newer,id:'has-attachment',assets:[{id:'synthetic'}]}];
 const thread={id:'local-chat',direct:true,agentId:'one',agentRevision:1,messages:[]};
 state.threads.push(thread);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 const writes=[];
 await page.route('**/api/shared/records/second',async route=>{
  if(route.request().method()!=='DELETE')return route.fallback();
  writes.push(route.request().postDataJSON());state.records=state.records.filter(note=>note.id!=='second');
  await route.fulfill({json:{deleted:true,record_id:'second',version:2,deleted_at:'2026-11-12T00:00:00Z',expires_at:'2026-11-19T00:00:00Z'}});
 });
 await page.locator('[data-desktop-agent="one"]').click();
 await page.getByRole('button',{name:'Review duplicates',exact:true}).click();
 const review=page.getByRole('dialog',{name:'Review duplicate notes'});
 const confirm=review.getByRole('button',{name:'Confirm move to Trash'});
 await confirm.waitFor();
 assert.equal(await confirm.count(),1);
 assert.deepEqual(writes,[]);
 await confirm.click();
 await review.getByText('Duplicate moved to Trash.').waitFor().catch(async error=>{
  throw new Error('Duplicate review status: '+await review.getByRole('status').innerText()+'; delete requests: '+writes.length,{cause:error});
 });
 assert.deepEqual(writes,[{expected_version:2}]);
 assert.deepEqual(errors,[]);
});

test('shipping Mac account entry supports the compact Notes shortcut without stealing modal input',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await capture.fill('Synthetic Mac note draft.');
 assert.equal(await search.getAttribute('placeholder'),'Search');
 await search.click();assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await capture.click();
 // The native title bar replaces the search affordance. A focused but clipped input would be unusable.
 await page.evaluate(()=>document.documentElement.setAttribute('data-native-note-actions',''));
 const searchClip=()=>search.evaluate(input=>getComputedStyle(input.closest('.desktop-notes-search')).clipPath);
 assert.equal(await searchClip(),'inset(50%)');
 await page.keyboard.press('Meta+f');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await searchClip(),'none');
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true,'A Notes window with body focus accepts the shortcut');
 await search.fill('Synthetic');await page.keyboard.press('Meta+k');
 assert.equal(await search.inputValue(),'Synthetic');
 await search.press('Escape');
 assert.equal(await search.inputValue(),'');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 assert.equal(await searchClip(),'inset(50%)');
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  assert.equal(await capture.evaluate((node,detail)=>{const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});if(handled)event.preventDefault();node.dispatchEvent(event);return document.activeElement===node;},detail),true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.evaluate(()=>{const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','Synthetic Ask AI');dialog.innerHTML='<textarea aria-label="Synthetic AI draft">Synthetic Mac AI draft.</textarea>';document.querySelector('.common-desktop-root').append(dialog);dialog.show();dialog.querySelector('textarea').focus();});
 const ai=page.getByRole('textbox',{name:'Synthetic AI draft'});
 for(const chord of ['Meta+f','Meta+k']){
  await page.keyboard.press(chord);assert.equal(await ai.evaluate(node=>node===document.activeElement),true);
 }
 await page.evaluate(()=>document.querySelector('dialog[aria-label="Synthetic Ask AI"]').remove());
 await search.focus();
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-account-focused.png')});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac note draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});

test('On this Mac keeps its existing search panel behind the named shortcut',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,localNotes:true});
 const trigger=page.getByRole('button',{name:'Search Notes',exact:true});
 assert.equal(await trigger.innerText(),'');
 await trigger.click();
 const panel=page.getByRole('region',{name:'Search notes',exact:true});
 const search=panel.getByRole('searchbox');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.fill('Synthetic');
 await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await search.inputValue(),'Synthetic');
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+f');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-panel.png')});
 await search.press('Escape');assert.equal(await panel.count(),0);
 await page.setViewportSize({width:390,height:820});
 assert.equal(await trigger.innerText(),'');
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-hint-390.png')});
 assert.equal(await page.locator('#app.common-desktop-root').count(),1);
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});

test('Mac Notes guide opens real tools and Quick Note keeps its draft', async t => {
 const {page,errors,mutations}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,
  capabilities:{voice_jobs:true,voice:true,ai:true,conversation_context_management:true,focused_card_discussions:true},
  account:{configuration:{voice:{live_captions:true}}},initScript:()=>{
  window.calls=[];
  const shortcuts=[
   {id:'quick',title:'Quick Note',keys:['⌃','⌥','⌘','N'],enabled:true,active:true,global:true},
   {id:'voice',title:'Voice Note',keys:['⌃','⌥','⌘','V'],enabled:true,active:true,global:true},
   {id:'new',title:'New note',keys:['⌘','N'],enabled:true,active:true,global:false},
   {id:'search',title:'Search Notes',keys:['⌘','K'],alternateKeys:[['⌘','F']],enabled:true,active:true,global:false},
   {id:'save',title:'Save',keys:['⌘','S'],enabled:true,active:true,global:false},
  ];
  window.webkit={messageHandlers:{tormie:{postMessage(message){
   window.calls.push(message);
   const result={id:message.id,ok:true,...(message.kind==='keyboardShortcuts'?{shortcuts,canPresent:true}:{})};
   queueMicrotask(()=>{
    dispatchEvent(new CustomEvent('tormie-native-result',{detail:result}));
    if(message.kind==='keyboardShortcuts'&&message.operation==='capture')
     dispatchEvent(new CustomEvent('tormie-open-shortcut-capture',{detail:{action:message.action},cancelable:true}));
   });
  }}}};
 }});
 const conversationID='98765432-1234-4234-8234-000000000001';
 await page.route('**/api/shared/conversation',route=>route.fulfill({json:{conversation:{id:conversationID,agent_id:'tormie',kind:'daily',is_primary:true}}}));
 await page.route('**/api/shared/agents',route=>route.fulfill({json:{agents:[]}}));
 await page.route('**/api/shared/conversations?*',route=>route.fulfill({json:{conversations:[]}}));
 await page.route('**/api/shared/conversations/'+conversationID+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 await page.route('**/api/shared/messages?*',route=>route.fulfill({json:{conversation_id:conversationID,messages:[],runs:[]}}));
 const guide=page.getByRole('complementary',{name:'Getting started with Notes'});
 await guide.waitFor();
 assert.equal(await guide.getByRole('heading',{name:'Welcome to Tormie'}).isVisible(),true);
 const screenshot=async name=>{
  if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,name)});
 };
 await screenshot('notes-welcome-wide.png');
 await guide.getByRole('button',{name:'Formatting',exact:true}).click();
 await guide.getByText('**Bold**',{exact:true}).waitFor();
 assert.equal(await guide.getByRole('heading',{name:'Welcome to Tormie'}).isVisible(),false);
 await screenshot('notes-formatting-wide.png');
 await guide.getByRole('button',{name:'Open editor'}).click();
 const composer=page.locator('[data-desktop-capture]');
 await composer.getByRole('textbox',{name:'New record',exact:true}).waitFor();
 const desktopSave=composer.locator('[data-capture-save]');
 const hint=composer.locator('.capture-save-hint');
 const saveSize=await desktopSave.evaluate(node=>[node.offsetLeft,node.offsetTop,node.offsetWidth,node.offsetHeight]);
 assert.equal(await desktopSave.isDisabled(),true);
 assert.equal(await desktopSave.getAttribute('aria-keyshortcuts'),'Meta+S');
 assert.equal(await hint.isVisible(),false);
 await desktopSave.hover();
 assert.equal(await hint.isVisible(),false);
 await hint.waitFor();
 assert.equal(await hint.textContent(),'⌘S');
 assert.deepEqual(await desktopSave.evaluate(node=>[node.offsetLeft,node.offsetTop,node.offsetWidth,node.offsetHeight]),saveSize);
 await screenshot('notes-save-shortcut.png');
 const recordingOptions=composer.locator('summary[aria-label="Recording options"]');
 const composerAudioOnly=composer.getByRole('button',{name:'Record audio only',exact:true});
 const liveVideo=composer.getByRole('button',{name:'Record video with live captions',exact:true});
 const cloudDisclosure=composer.getByText('Sends audio to Doubao for captions');
 assert.equal(await composerAudioOnly.isVisible(),false);
 assert.equal(await liveVideo.isVisible(),false);
 assert.equal(await cloudDisclosure.isVisible(),false);
 await recordingOptions.click();
 await composerAudioOnly.waitFor();
 await liveVideo.waitFor();
 await cloudDisclosure.waitFor();
 assert.equal(await hint.isVisible(),false);
 await screenshot('notes-recording-options.png');
 await recordingOptions.press('Escape');
 await liveVideo.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Close editor'}).click();
 await guide.getByRole('button',{name:'AI search',exact:true}).click();
 const find=guide.getByRole('button',{name:'Search Notes',exact:true});
 assert.deepEqual(await find.locator('.keyboard-caps').allTextContents(),['⌘K','⌘F']);
 await page.setViewportSize({width:400,height:700});
 await screenshot('notes-ai-search-narrow.png');
 await page.setViewportSize({width:1200,height:820});
 await find.click();
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 assert.equal(await search.evaluate(input=>document.activeElement===input),true);
 await search.fill('ordinary');
 await guide.waitFor({state:'hidden'});
 await search.press('Escape');
 await guide.waitFor();
 await guide.getByRole('button',{name:'Try a question'}).click();
 const ai=page.getByRole('dialog',{name:'Ask AI',exact:true});
 await ai.waitFor();
 await page.waitForFunction(()=>document.querySelector('dialog[aria-label="Ask AI"] textarea[name="message"]')?.value==='What decisions did I write down last week?');
 assert.ok(!mutations.includes('/api/shared/messages'));
 await ai.getByRole('textbox',{name:'Message',exact:true}).press('Escape');
 await ai.waitFor({state:'hidden'});
 await guide.getByRole('button',{name:'Dismiss Notes guide'}).click();
 await guide.waitFor({state:'detached'});
 await page.waitForFunction(()=>window.calls.some(({operation})=>operation==='dismissGuide'));
 await page.evaluate(()=>window.dispatchEvent(new Event('tormie-open-notes-guide')));
 await guide.waitFor();
 await guide.getByRole('button',{name:/View all shortcuts/}).click();
 const settings=page.getByRole('dialog',{name:'Keyboard Shortcuts'});
 await settings.getByRole('switch',{name:'Quick Note'}).waitFor();
 await settings.getByRole('button',{name:'Close shortcut settings'}).click();
 await guide.getByRole('button',{name:/Quick Note/}).click();
 const quick=page.getByRole('dialog',{name:'Quick Note'});
 const editor=quick.getByRole('textbox',{name:'New record',exact:true});
 await editor.waitFor();
 const file=quick.getByRole('button',{name:'Add files',exact:true});
 const microphone=quick.getByRole('button',{name:'Record voice',exact:true});
 const more=quick.locator('summary[aria-label="More tools"]');
 const save=quick.locator('[data-capture-save]');
 for(const [width,height] of [[420,214],[336,178]]){
  await page.setViewportSize({width,height});
  const boxes=await Promise.all([file,microphone,more,save].map(control=>control.boundingBox()));
  assert.ok(boxes.every(box=>box&&box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height),'The compact footer remains in the window');
  const centers=boxes.map(box=>box.y+box.height/2);
  assert.ok(Math.max(...centers)-Math.min(...centers)<=2,'All four controls are on a single line');
  assert.equal(await quick.evaluate(dialog=>dialog.scrollHeight<=dialog.clientHeight),true,'An empty note does not scroll');
  assert.equal(await save.evaluate(button=>button.scrollWidth<=button.clientWidth),true,'The Save label fits');
 }
 assert.equal(await quick.getByRole('button',{name:'Record audio only'}).isVisible(),false);
 await more.click();
 const audioOnly=quick.getByRole('button',{name:'Record audio only'});
 const modes=quick.getByRole('button',{name:'Recording options',exact:true});
 await modes.click();
 await audioOnly.waitFor();
 await quick.getByRole('button',{name:'Back to more tools'}).click();
 await quick.getByRole('button',{name:'Photo',exact:true}).waitFor();
 await quick.getByRole('button',{name:'Record video',exact:true}).waitFor();
 await quick.getByRole('button',{name:'Add location',exact:true}).click();
 const place=quick.getByRole('textbox',{name:'Place name or address'});
 await place.fill('Synthetic station');
 await quick.getByRole('button',{name:'Add',exact:true}).click();
 await quick.getByRole('button',{name:'Change location, Synthetic station',exact:true}).waitFor();
 await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-close-shortcut-capture',{detail:{reason:'escape'}})));
 await audioOnly.waitFor({state:'hidden'});
 assert.equal(await quick.isVisible(),true,'Native Escape dismisses More tools before Quick Note');
 await editor.fill('Synthetic Quick Note retained prior to sending.');
 await more.click();
 await modes.click();
 await audioOnly.waitFor();
 await page.evaluate(()=>dispatchEvent(new Event('tormie-close-shortcut-capture')));
 await quick.waitFor({state:'detached'});
 await page.waitForFunction(()=>window.calls.some(({operation})=>operation==='dismissCapture'));
 await guide.getByRole('button',{name:/Quick Note/}).click();
 await quick.getByRole('textbox',{name:'New record',exact:true}).waitFor();
 assert.equal(await quick.getByRole('textbox',{name:'New record',exact:true}).innerText(),'Synthetic Quick Note retained prior to sending.');
 assert.deepEqual(errors,[]);
});

test('Floating Capture keeps drafts separate, respects IME and closes only after Enter saves', async t=>{
 const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,initScript:()=>{
  window.captureResults=[];
  window.webkit={messageHandlers:{tormie:{postMessage(message){
   if(message.operation==='dismissCapture')window.captureResults.push(message.saved);
   queueMicrotask(()=>dispatchEvent(new CustomEvent('tormie-native-result',{detail:{id:message.id,ok:true}})));
  }}}};
 }});
 const main=page.getByRole('textbox',{name:'New record',exact:true});
 await main.fill('Synthetic main draft');
 const saves=[];
 await page.route('**/api/records?receipt=local',route=>{
  const payload=route.request().postDataJSON();
  saves.push(payload);
  if(saves.length===1)return route.fulfill({status:500,json:{error:'Synthetic save failure'}});
  const id='930c838d-8cb8-467d-b99f-5dd95c24efed';
  return route.fulfill({json:{recordId:id,record:{id,text:payload.text,version:1,createdAt:new Date().toISOString()}}});
 });
 const open=()=>page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-open-shortcut-capture',{detail:{action:'quick',floating:true},cancelable:true})));
 await open();
 const dialog=page.locator('#mac-shortcut-capture[data-floating-text]');
 const input=dialog.getByRole('textbox',{name:'New record',exact:true});
 await input.fill('Synthetic short thought');
 await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
 await input.press('Shift+Enter');
 await page.keyboard.insertText('第二行');
 await page.evaluate(()=>dispatchEvent(new CustomEvent('tormie-close-shortcut-capture',{detail:{reason:'escape'}})));
 await dialog.waitFor({state:'detached'});
 await open();
 await input.waitFor();
 await page.waitForFunction(()=>document.querySelector('[data-floating-text] [data-capture-editor]')?.innerText.includes('第二行'));
 await input.press('Enter');
 await dialog.getByText('Synthetic save failure',{exact:true}).first().waitFor();
 assert.deepEqual(await page.evaluate(()=>window.captureResults),[false]);
 await input.press('Enter');
 await dialog.waitFor({state:'detached',timeout:5000});
 assert.deepEqual(await page.evaluate(()=>window.captureResults),[false,true]);
 assert.equal(saves.length,2);
 assert.equal(saves[0].receipt,saves[1].receipt);
 assert.match(saves[1].text,/Synthetic short thought\n+第二行/);
 assert.equal(await main.evaluate(node=>node.value??node.textContent),'Synthetic main draft');
 assert.deepEqual(errors,[]);
});
