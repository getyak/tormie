'use strict';
const {waitForRange}=require('./helpers/notes-window.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {workspace}=require('./helpers/workspace.cjs');
const {showAgentReplies}=require('./helpers/ui.cjs');
async function current(t,options={}){
 const fixture=await workspace(t,{count:120,...options});
 await fixture.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,record_trash:true,ai:false,...options.capabilities}}}));
 await fixture.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await fixture.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await fixture.page.reload();return fixture;
}
async function openOtherDrafts(page){
 const more=page.locator('#sidebar-more-toggle');
 if(await more.getAttribute('aria-expanded')!=='true'){
  if(await more.evaluate(node=>!!node.closest('[inert]')))await page.locator('#sidebar-toggle').click();
  await more.click();
 }
 await page.getByRole('menuitem',{name:'Other drafts',exact:true}).click();
}
async function captureDefault(page,value){
 await page.locator('#accountButton[data-desktop-route="settings"]').click();await page.locator('[data-settings-section="capture"]').click();
 const select=page.getByRole('combobox',{name:'Request a brief reply',exact:true});
 if(value!==undefined){await select.selectOption(value);await page.locator('[data-settings-status]').getByText('Saved on this device.',{exact:true}).waitFor();await page.locator('[data-workspace-close]').click();}
 return select;
}

test('Web keeps the sidebar toggle out of the content row across modules, rail and drawer',async t=>{
 const {page}=await current(t,{count:0,capabilities:{shared_library:true}});
 const toggle=page.locator('#sidebar-toggle');
 const desktop=async()=>{
  await page.locator('#workspace-sidebar #sidebar-toggle').waitFor();
  const [button,side,main]=await Promise.all([toggle.boundingBox(),page.locator('#workspace-sidebar').boundingBox(),page.locator('.shell > .workspace').boundingBox()]);
  assert.equal(side.y,0);
  assert.equal(main.y,0);
  assert.ok(button.x>=side.x && button.x+button.width<=side.x+side.width);
  assert.equal(await toggle.count(),1);
 };
 await desktop();
 await toggle.click();
 await page.locator('[data-sidebar-state=rail]').waitFor();
 await desktop();
 await page.locator('#sidebar-nav-library').click();
 // The loading header is replaced when the library resolves. Measure a live frame.
 await page.waitForFunction(()=>{
  const title=document.querySelector('.library-title');
  return title?.offsetHeight>0 && title.getBoundingClientRect().y<=32;
 });
 await desktop();
 await page.setViewportSize({width:390,height:760});
 await page.locator('#application > .desktop-app-titlebar #sidebar-toggle').waitFor();
 await toggle.click();
 await page.locator('[data-sidebar-state=open]').waitFor();
 await page.keyboard.press('Escape');
 await page.locator('[data-sidebar-state=closed]').waitFor();
 assert.ok(await toggle.evaluate(el=>document.activeElement===el));
 await page.setViewportSize({width:1440,height:900});
 await desktop();
 assert.ok(await toggle.evaluate(el=>document.activeElement===el));
 await toggle.press('Enter');
 await page.locator('[data-sidebar-state=expanded]').waitFor();
 await page.locator('#sidebar-nav-records').click();
 await page.locator('.feed-heading').waitFor();
 await desktop();
});

test('Web sidebar control names expose the account once and keep Chat available', async t => {
 const {page}=await current(t,{count:0});
 const settings=page.locator('#accountButton');
 await settings.waitFor();
 assert.equal(await settings.and(page.getByRole('button',{name:/synthetic.*signed in/i})).count(),1);
 const nav=page.locator('#workspace-sidebar');
 await nav.locator('#sidebar-nav-conversation').waitFor();
 assert.equal(await nav.locator('.agent-group').isVisible(),false);
 assert.equal(await nav.locator('[data-desktop-agent="tormie"]').count(),0);
 assert.doesNotMatch(await nav.innerText(),/Your agents|Your account/i);
});

test('pasted note URLs open without turning adjacent prose, tags or code into links', async t => {
 const {page,context,records}=await current(t,{count:1,viewport:{width:640,height:780}});
 const url='https://example.test/routes/vietnam?mode=track&view=full#day2';
 const authored='http://example.test/tickets';
 const code='https://example.test/literal';
 records[0].text='旅程 '+url+'，回头再补。\n[车票]('+authored+')\n`'+code+'`\n#idea';
 records[0].tags=['#idea'];
 const requests=[];
 await context.route('**://example.test/**',route=>{
  requests.push(route.request());
  return route.fulfill({body:'Synthetic link destination'});
 });
 await page.reload();
 const card=page.locator('[data-record="'+records[0].id+'"]');
 const pasted=card.getByRole('link',{name:url,exact:true});
 const labeled=card.getByRole('link',{name:'车票',exact:true});
 await pasted.waitFor();
 assert.equal(await pasted.getAttribute('href'),url);
 assert.equal(await labeled.getAttribute('href'),authored);
 assert.equal(await card.getByRole('link').count(),2);
 assert.equal(await card.locator('code').textContent(),code);
 assert.equal(await card.getByRole('button',{name:'Filter by #idea',exact:true}).count(),1);
 assert.match(await card.locator('.record-body').textContent(),/，回头再补。/);
 assert.equal(requests.length,0);

 const opened=page.waitForEvent('popup');
 await pasted.click();
 const destination=await opened;
 await destination.waitForURL(url);
 assert.equal(requests[0].headers().referer,undefined);
 assert.equal(await card.locator('[data-inline-editor]').count(),0);
 await destination.close();

 const keyboardOpened=page.waitForEvent('popup');
 await labeled.focus();
 await page.keyboard.press('Enter');
 const keyboardDestination=await keyboardOpened;
 await keyboardDestination.waitForURL(authored);
 assert.equal(await card.locator('[data-inline-editor]').count(),0);
 await keyboardDestination.close();
});
test('desktop save distinguishes same-name Agent tasks and preserves a note after reply failure',async t=>{
 const {page,context,records,calls}=await current(t,{count:0});
 const {randomUUID}=require('node:crypto'),agents=[randomUUID(),randomUUID()];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:true},
 }}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:agents.map((id,index)=>({
  id,name:'Synthetic same name',location:'cloud',status:'online',created_at:`2026-11-${index+1<10?'0':''}${index+1}T00:00:00Z`,
 }))}}));
 await page.reload();
 const picker=await captureDefault(page);
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await picker.getByRole('option').nth(2).waitFor({state:'attached'});
 const options=await picker.locator('option').allTextContents();
 assert.equal(options[0],'No default Agent');
 assert.notEqual(options[1],options[2]);
 assert.match(options[1],/Brief reply · By Synthetic same name/);
 await page.locator('[data-workspace-close]').click();
 await page.locator('[data-capture-rest]').click();
 await editor.fill('Synthetic save without AI');
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.getByText('Saved to your account.',{exact:true}).waitFor();
 await page.locator('[data-capture-rest]').click();
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,0);
 await editor.fill('Synthetic save with reply');
 await captureDefault(page,agents[1]);
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.getByText('Reply did not finish.',{exact:true}).waitFor();
 assert.equal(await page.getByText('Saved to your account.',{exact:true}).isVisible(),true);
 const replies=calls.filter(call=>call.endpoint.endsWith('/feedback'));
 assert.equal(replies.length,1);
 assert.equal(replies[0].body.agent_id,agents[1]);
 const saved=records.find(record=>record.text.startsWith('Synthetic save with reply'));
 assert.ok(saved);
 await page.getByRole('region',{name:'Saved notes'}).getByText('Synthetic save with reply',{exact:true}).waitFor();
 const retained=await captureDefault(page);assert.equal(await retained.inputValue(),agents[1]);await page.locator('[data-workspace-close]').click();
 await captureDefault(page,agents[1]);
 await page.locator('[data-capture-rest]').click();
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Attachment only.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,1,255])});
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.getByRole('status').filter({hasText:'No reply requested. Add note text to ask for a reply.'}).waitFor();
 assert.equal(await page.getByText('Saved to your account.',{exact:true}).isVisible(),true);
 assert.equal(records.some(record=>!record.text&&record.assets?.length===1),true);
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/feedback')).length,1);
});

test('a desktop note reply opens with its source and returns directly to the same note',async t=>{
 const {page,context,records,calls}=await current(t,{count:25});
 const {randomUUID}=require('node:crypto');
 const [runID,conversationID,messageID,dailyID,otherRunID]=Array.from({length:5},()=>randomUUID());
 const record=records[7],tick='Synthetic result source, eighth note';
 record.text=tick;
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,conversation_context_management:true,focused_card_discussions:true,shared_agent_conversation:true,feedback_quotation:true},
 }}));
 const work=[{
  record_id:record.id,run_id:runID,kind:'feedback',conversation_id:conversationID,agent_id:'tormie',agent_name:'Tormie',version:1,status:'complete',text:'Synthetic result preview',
 }];
 work.push({...work[0],run_id:otherRunID,text:'Synthetic different result'});
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work}}));
 let release,requested,runStatus='running';
 const pending=new Promise(resolve=>release=resolve),started=new Promise(resolve=>requested=resolve);
 t.after(()=>release());
 await context.route('**/api/v1/runs/'+runID,async route=>{
  requested();await pending;
  await route.fulfill({json:{run:{id:runID,kind:'feedback',status:runStatus,...(runStatus==='complete'?{message_id:messageID}:{})}}}).catch(()=>{});
 });
 await context.route('**/api/v1/conversation',route=>route.fulfill({json:{conversation:{id:dailyID,is_primary:true}}}));
 await context.route('**/api/v1/conversations/'+dailyID+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 await context.route('**/api/v1/conversations?*',route=>route.fulfill({json:{conversations:[],note_work:[]}}));
 await context.route('**/api/v1/messages/'+messageID+'/inspection',route=>route.fulfill({json:{message:{
  id:messageID,conversation_id:conversationID,agent_id:'tormie',agent_name:'Tormie',text:'Synthetic completed reply',sources:[],
 }}}));
 await page.reload();
 const feed=page.getByRole('region',{name:'Saved notes'});
 await showAgentReplies(page);
 const result=feed.locator('[data-desktop-work="'+runID+'"]');
 await feed.locator('[data-record="'+record.id+'"]').scrollIntoViewIfNeeded();
 await result.scrollIntoViewIfNeeded();
 await feed.evaluate(node=>{
  node.addEventListener('click',()=>{
   const top=node.getBoundingClientRect().top;
   const anchor=[...node.querySelectorAll('[data-record]')].find(card=>card.getBoundingClientRect().bottom>top);
   node.replyReadingPosition={id:anchor.dataset.record,offset:anchor.getBoundingClientRect().top-top,scrollTop:node.scrollTop};
  },{capture:true,once:true});
 });
 await result.click();
 const openingPosition=await feed.evaluate(node=>node.replyReadingPosition);
 assert.ok(openingPosition.scrollTop>0);
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 await pane.getByText('Loading reply…',{exact:true}).waitFor();
 await started;
 await pane.getByText(tick,{exact:true}).waitFor();
 assert.equal(await pane.getByRole('button',{name:'Back to note',exact:true}).count(),1);
 assert.equal(await pane.getByRole('button',{name:'Back to discussion',exact:true}).isVisible(),false);
 work.reverse();
 await page.waitForFunction(id=>document.querySelector('[data-record="'+id+'"] [data-desktop-work]')?.textContent.includes('Synthetic different result'),record.id);
 release();
 const refresh=pane.getByRole('button',{name:'Refresh reply',exact:true});
 await refresh.waitFor();
 runStatus='complete';
 await refresh.click();
 await pane.getByRole('heading',{name:'Reply from Tormie',exact:true}).waitFor();
 await pane.getByText('Synthetic completed reply',{exact:true}).waitFor();
 await feed.evaluate(node=>{node.scrollTop=0;});
 await pane.getByRole('button',{name:'Back to note',exact:true}).click();
 await pane.waitFor({state:'hidden'});
 await page.waitForFunction(({id,offset})=>{
  const node=document.querySelector('#saved-notes');
  const anchor=node?.querySelector('[data-record="'+CSS.escape(id)+'"]');
  return anchor&&Math.abs(anchor.getBoundingClientRect().top-node.getBoundingClientRect().top-offset)<=1;
 },openingPosition);
 const latest=feed.locator('[data-desktop-work="'+otherRunID+'"]');
 assert.equal(await latest.evaluate(button=>document.activeElement===button),true);
 assert.equal(await result.count(),0);
 work.reverse();
 await result.waitFor();
 // Deliver the reply only after the user has moved into a new note.
 let deliver;
 const held=new Promise(resolve=>{deliver=resolve;});
 await context.route('**/api/v1/messages/'+messageID+'/inspection',async route=>{
  await held;
  await route.fallback();
 },{times:1});
 await result.click();
 await pane.getByText('Loading reply…',{exact:true}).waitFor();
 await page.locator('[data-capture-rest]').click();
 const draft=page.getByRole('textbox',{name:'New record',exact:true});
 await draft.waitFor();
 await draft.focus();
 deliver();
 await pane.getByText('Synthetic completed reply',{exact:true}).waitFor();
 assert.equal(await draft.evaluate(node=>node.contains(document.activeElement)),true);
 await page.evaluate(async()=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs'),save=WorkspaceDrafts.prototype.save;
  WorkspaceDrafts.prototype.save=function(key,value){
   if(window.failCaptureWrite&&key.startsWith('desktop-capture-v1:')&&!key.endsWith(':media'))return Promise.reject(Error('Synthetic capture write interrupted'));
   return save.call(this,key,value);
  };
  window.failCaptureWrite=true;
 });
 await draft.fill('Synthetic Notes draft retained beside the result');
 await page.getByText('This draft was not confirmed on this device. Keep the editor open.',{exact:true}).waitFor();
 await pane.getByRole('button',{name:'Continue in conversation',exact:true}).click();
 await page.locator('[data-desktop-status]').getByText('Synthetic capture write interrupted',{exact:true}).waitFor();
 assert.equal(await pane.getByRole('button',{name:'Continue in conversation',exact:true}).isVisible(),true);
 assert.equal(await draft.innerText(),'Synthetic Notes draft retained beside the result');
 await page.evaluate(()=>{window.failCaptureWrite=false;});
 await draft.fill('Synthetic durable Notes draft beside the result');
 await pane.getByRole('button',{name:'Continue in conversation',exact:true}).click();
 const quote=page.locator('.web-conversations-page .conversation-reply-context').getByText('Synthetic completed reply',{exact:true});
 await quote.waitFor();
 await page.locator('#sidebar-nav-records').click();
 assert.equal(await draft.innerText(),'Synthetic durable Notes draft beside the result');
 await page.locator('#sidebar-nav-conversation').click();
 await quote.waitFor();
 assert.equal(calls.filter(call=>call.method==='POST').length,0);
});

test('AI note previews show readable words without exposing citation syntax or live links',async t=>{
 const {page,context,records}=await current(t,{count:1}),id=records[0].id;
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[{record_id:id,run_id:'synthetic-preview',kind:'conversation',conversation_id:'synthetic-discussion',agent_id:'tormie',version:1,status:'complete',text:'**Next step:** walk.\n\nSee [morning note](#tormie-source/'+id+'/1/original_text). <img src="https://example.invalid/private" onerror="window.previewExecuted=true">'}]}}));
 await page.reload();
 await showAgentReplies(page);
 const preview=page.locator('[data-desktop-work="synthetic-preview"]');await preview.waitFor();
 const excerpt=preview.locator('.note-work-excerpt');
 const text=await excerpt.innerText();assert.ok(text.startsWith('Next step: walk. See morning note.'));
 assert.ok(!text.includes('#tormie-source')&&!text.includes('**'));assert.ok(text.includes('<img'));
 assert.equal(await excerpt.locator('a,img,script').count(),0);
 assert.equal(await preview.locator('.note-work-avatar img').getAttribute('src'),'/design/assets/tormie/idle.png');
 assert.equal(await preview.getAttribute('aria-describedby'),await excerpt.getAttribute('id'));
 assert.equal(await preview.getAttribute('aria-label'),'Read result from Tormie · Completed');
 assert.equal(await preview.innerText(),text);
 assert.equal(await preview.evaluate(node=>getComputedStyle(node).textAlign),'left');
 assert.equal(await page.evaluate(()=>window.previewExecuted),undefined);
 assert.equal((await page.locator('[data-record="'+id+'"] .record-body').innerText()).trim(),records[0].text);
});
test('desktop capture exposes writing and primary tools before secondary actions',async t=>{
 const {page,records}=await current(t,{count:0,viewport:{width:1280,height:800}});
 await page.locator('[data-capture-rest]').click();
 await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
 const composer=page.locator('#captureForm');
 const input=composer.getByRole('textbox',{name:'New record',exact:true});
 assert.equal(await composer.getByText('More tools',{exact:true}).count(),0);
 const save=composer.getByRole('button',{name:'Save',exact:true});
 assert.equal(await input.getAttribute('aria-placeholder'),'Write a note…');
 assert.equal(await composer.getByRole('button',{name:'Add files',exact:true}).isVisible(),true);
 assert.equal(await composer.getByRole('button',{name:'Record voice',exact:true}).isVisible(),true);
 for(const name of ['Markdown source','Add a tag','Bold','Bulleted list','Numbered list','Code block']){
  assert.equal(await composer.getByRole('button',{name,exact:true}).isVisible(),false,name+' stays behind Formatting');
 }
 for(const name of ['Photo','Record video','Add location']){
  assert.ok(await composer.getByRole('button',{name,exact:true}).isVisible(),name);
 }
 await composer.getByRole('button',{name:'Formatting',exact:true}).click();
 for(const name of ['Markdown source','Add a tag','Bold','Bulleted list','Numbered list','Code block']){
  assert.ok(await composer.getByRole('button',{name,exact:true}).isVisible(),name);
 }
 await composer.getByRole('button',{name:'Formatting',exact:true}).click();
 for(const name of ['Bold','Bulleted list']){
  assert.equal(await composer.getByRole('button',{name,exact:true}).isVisible(),false,name+' collapses again');
 }
 await input.click();
 await input.pressSequentially('First characters');
 assert.equal(await composer.locator('[data-capture-count]').textContent(),'16');
 assert.equal(await input.innerText(),'First characters');
 await input.fill('   ');
 assert.equal(await save.isDisabled(),true);
 await input.fill('Synthetic authored note');
 await save.click();
 await page.getByText('Saved to your account.',{exact:true}).waitFor();
 assert.deepEqual(records.map(record=>record.text.trimEnd()),['Synthetic authored note']);
});

test('desktop microphone denial restores the toolbar without permission messages',async t=>{
 const {page}=await current(t,{count:0});
 await page.locator('[data-capture-rest]').click();
 await page.locator('[data-desktop-capture][data-capture-ready="true"]').waitFor();
 const record=page.getByRole('button',{name:'Record voice',exact:true});
 await record.waitFor();
 await page.evaluate(()=>{
  navigator.mediaDevices.getUserMedia=()=>new Promise((_resolve,reject)=>{
   window.denyMicrophone=()=>reject(new DOMException('Synthetic denial','NotAllowedError'));
  });
 });
 await record.press('Enter');
 await page.waitForFunction(()=>typeof window.denyMicrophone==='function');
 await page.evaluate(()=>window.denyMicrophone());
 await record.waitFor();
 assert.equal(await page.getByText(/microphone access|synthetic denial/i).count(),0);
});

test('desktop recording starts from the microphone and puts live captions in Recording options',async t=>{
 const {page,context}=await current(t,{count:0});
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true},voice:{live_captions:true},
 }}));
 await page.reload();
 await page.locator('[data-capture-rest]').click();
 const record=page.getByRole('button',{name:'Record voice',exact:true});
 const live=page.getByRole('button',{name:'Record with live captions',exact:true});
 const more=page.locator('[data-recording-options] summary');
 await record.waitFor();
 assert.equal(await live.isVisible(),false);
 await more.click();
 await live.waitFor();
 await page.getByRole('button',{name:'Record video with live captions',exact:true}).waitFor();
 assert.match(await live.evaluate(button=>document.getElementById(button.getAttribute('aria-describedby')).textContent),/Doubao/);
 await more.press('Escape');
 await page.evaluate(()=>{
  navigator.mediaDevices.getUserMedia=()=>new Promise((_resolve,reject)=>{
   window.rejectSyntheticMicrophoneRequest=()=>reject(new DOMException('Synthetic permission rejection','NotAllowedError'));
  });
 });
 await record.press('Enter');
 await page.waitForFunction(()=>typeof window.rejectSyntheticMicrophoneRequest==='function');
 assert.equal(await page.getByRole('button',{name:'Start recording',exact:true}).count(),0);
 assert.equal(await page.getByRole('checkbox',{name:/Live text/}).count(),0);
 const cancel=page.getByRole('button',{name:'Cancel recording',exact:true});
 assert.equal(await cancel.evaluate(button=>button===document.activeElement),true);
 await cancel.press('Enter');
 assert.equal(await record.evaluate(button=>button===document.activeElement),true);
 await page.evaluate(()=>window.rejectSyntheticMicrophoneRequest());
});

test('desktop search exposes its full query and suppresses empty results during a pending read',async t=>{
 const {page}=await current(t,{count:4,viewport:{width:1280,height:800}});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.getByText('Synthetic imported note 1.',{exact:true}).waitFor();
 const unfocused=(await search.boundingBox()).width;
 await search.press('Control+k');
 assert.ok((await search.boundingBox()).width>=unfocused+100);
 const query='Synthetic missing note query with a long context 中文 Français';
 let release,started;
 const pending=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(()=>release());
 await page.route('**/api/v1/records?*',async route=>{
  if(new URL(route.request().url()).searchParams.get('q')===query){
   started();await pending;
  }
  await route.fallback().catch(()=>{});
 });
 const debounce=await search.evaluate((input,text)=>{
  input.value='  '+text+'  ';
  input.dispatchEvent(new Event('input',{bubbles:true}));
  const results=document.querySelector('[data-desktop-feed]');
  return {busy:results.getAttribute('aria-busy'),visibility:getComputedStyle(results.querySelector('.records-list')).visibility};
 },query);
 assert.deepEqual(debounce,{busy:'true',visibility:'visible'});
 assert.equal(await search.getAttribute('maxlength'),'500');
 await requested;
 assert.equal(await feed.getByText('No matching notes.',{exact:true}).isVisible(),false);
 assert.equal(await feed.getByText('No notes match “'+query+'”.',{exact:true}).isVisible(),false);
 await page.getByText('Searching notes…',{exact:true}).waitFor();
 release();
 await feed.getByRole('status').filter({hasText:'No notes match “'+query+'”.'}).waitFor();
 assert.equal(await feed.getAttribute('aria-busy'),'false');
 const emptyVisual=await feed.locator('.no-records').evaluate(node=>{const title=node.querySelector('[role=status]'),mark=node.querySelector('.no-records-mark');const t=getComputedStyle(title),m=getComputedStyle(mark);return{font:t.fontFamily,size:t.fontSize,mark:m.width,markBg:m.backgroundColor};});
 assert.match(emptyVisual.font,/ui-serif|Georgia|serif/i);
 assert.equal(emptyVisual.size,'24px');
 assert.equal(emptyVisual.mark,'43px');
 assert.notEqual(emptyVisual.markBg,'rgba(0, 0, 0, 0)');
 await search.press('Escape');
 await feed.getByText('Synthetic imported note 1.',{exact:true}).waitFor();
 assert.equal(await search.inputValue(),'');
 assert.equal(await search.evaluate(input=>document.activeElement===input),false);
});

test('touch Notes keeps quick actions, search feedback and inline Save reachable at 390px',async t=>{
 const {page,records}=await current(t,{count:2,hasTouch:true,viewport:{width:390,height:780}});
 const card=page.locator('[data-record="'+records[0].id+'"]');
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await page.locator('[data-capture-ready]').waitFor({state:'attached'});
 await card.waitFor();
 for(const name of ['Discuss with AI','Share card','Note actions']){
  const button=card.getByRole('button',{name,exact:true});
  const hit=await button.evaluate(node=>{
   const rect=node.getBoundingClientRect();
   return rect.width>=40&&rect.height>=40&&getComputedStyle(node).opacity==='1'
    &&node.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
  });
  assert.ok(hit,name);
 }
 const query='x'.repeat(500);
 await search.fill(query);await search.press('Enter');
 const clear=page.getByRole('button',{name:'Clear this search'});
 await clear.waitFor();
 assert.equal(await search.inputValue(),query);
 assert.equal(await page.locator('#saved-notes').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
 const {y,height}=await clear.boundingBox();
 assert.ok(y+height<=780);
 await clear.tap();
 await card.getByRole('button',{name:'Note actions'}).tap();
 await page.getByRole('menuitem',{name:'Edit',exact:true}).tap();
 const cancel=card.getByRole('button',{name:'Cancel editing'});
 const save=card.getByRole('button',{name:'Save changes'});
 await save.waitFor();
 const [left,right]=await Promise.all([cancel.boundingBox(),save.boundingBox()]);
 assert.ok(Math.abs(left.y-right.y)<2&&left.x+left.width<=right.x&&left.height>=44&&right.height>=44);
 await cancel.tap();
 await card.locator('.record-body').waitFor();
});

test('touch Notes controls keep a 44px target through search and writing',async t=>{
 const {page}=await current(t,{count:2,hasTouch:true,viewport:{width:390,height:780}});
 await page.locator('[data-capture-ready]').waitFor({state:'attached'});
 const small=selector=>page.evaluate(selector=>[...document.querySelectorAll(selector)]
  .filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
  .map(el=>{const r=el.getBoundingClientRect();return {name:el.getAttribute('aria-label')||el.textContent.trim()||el.type,w:Math.round(r.width),h:Math.round(r.height)};})
  .filter(box=>box.w<44||box.h<44),selector);
 const header='.desktop-app-titlebar button,.feed-heading button,.feed-heading input,.feed-heading summary,.feed-heading .notes-ask-actions button,[data-clear-search],.mac-capture-rest button';
 assert.deepEqual(await small(header),[]);
 assert.deepEqual(await small('#saved-notes [data-record] .record-actions > button'),[]);
 const field=page.locator('.desktop-notes-search .desktop-search-field');
 await field.tap();
 await page.locator('.desktop-notes-search input').fill('note');
 await page.locator('.desktop-notes-search input').press('Enter');
 const clear=page.locator('[data-clear-search]');
 await clear.waitFor();
 assert.equal(await page.locator('[data-desktop-note-heading]').isVisible(),false);
 assert.deepEqual(await small(header),[]);
 assert.equal(await page.locator('.desktop-notes-tools').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 await clear.tap();
 await page.locator('[data-desktop-note-heading]').waitFor({state:'visible'});
 await page.locator('[data-capture-rest]').tap();
 await page.locator('#captureForm').waitFor({state:'visible'});
 assert.deepEqual(await small('#captureForm button,#captureForm summary,.mac-composer-close'),[]);
});

test('touch drawer calendar keeps 44px targets for days and month controls',async t=>{
 const {page}=await current(t,{count:2,hasTouch:true,viewport:{width:360,height:780}});
 await page.locator('#sidebar-toggle').tap();
 await page.locator('.shell[data-sidebar-state="open"] > .sidebar').waitFor();
 await page.locator('.month-grid button').first().waitFor();
 const small=await page.evaluate(()=>[...document.querySelectorAll('#workspace-sidebar button,#workspace-sidebar summary')]
  .filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
  .map(el=>{const r=el.getBoundingClientRect();return {name:el.getAttribute('aria-label')||el.textContent.trim(),w:r.width,h:r.height};})
  .filter(box=>box.w<44||box.h<44));
 assert.deepEqual(small,[]);
 const day=await page.locator('.month-grid button').first().boundingBox();
 assert.ok(day.width>=44&&day.height>=44,JSON.stringify(day));
 const title=await page.locator('.month-title button:not([data-action-key="browse"])').evaluateAll(buttons=>buttons.map(button=>{const r=button.getBoundingClientRect();return {w:r.width,h:r.height};}));
 assert.ok(title.length>=4&&title.every(box=>box.w>=44&&box.h>=44),JSON.stringify(title));
});

test('touch Calendar keeps month controls and day cells at 44px',async t=>{
 const {page}=await current(t,{count:2,hasTouch:true,viewport:{width:360,height:780}});
 await page.locator('#sidebar-toggle').tap();
 await page.locator('#sidebar-nav-calendar-page').tap();
 await page.locator('.desktop-calendar .cal-month button').first().waitFor();
 const small=await page.evaluate(()=>[...document.querySelectorAll('.desktop-calendar button')]
  .filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
  .map(el=>{const r=el.getBoundingClientRect();return {name:el.getAttribute('aria-label')||el.textContent.trim(),w:r.width,h:r.height};})
  .filter(box=>box.w<44||box.h<44));
 assert.deepEqual(small,[]);
 const day=await page.locator('.desktop-calendar .cal-month button').first().boundingBox();
 assert.ok(day.width>=44&&day.height>=44,JSON.stringify(day));
});

test('keyboard search opens a saved original and restores focus to the draft on Escape',async t=>{
 const {page,calls,records}=await current(t,{count:3});
 await page.locator('[data-capture-rest]').click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const note=page.locator('[data-record="'+records[1].id+'"]');
 await editor.fill('Synthetic unsent note.');
 await editor.press('Control+k');
 await search.fill('note 2');await search.press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 await search.press('ArrowDown');
 assert.equal(await note.evaluate(n=>n===document.activeElement),true);
 await page.keyboard.press('Enter');
 const reader=page.locator('[data-workspace-kind="records"]');
 await reader.getByText(records[1].text,{exact:false}).first().waitFor();
 await page.keyboard.press('Escape');
 await reader.waitFor({state:'hidden'});
 await page.waitForFunction(id=>document.activeElement?.dataset.record===id,records[1].id);
 await page.keyboard.press('Escape');
 assert.equal(await search.inputValue(),'');
 assert.equal(await editor.evaluate(n=>n===document.activeElement),true);
 assert.equal(await editor.evaluate(n=>n.value??n.textContent),'Synthetic unsent note.');
 assert.equal(calls.some(c=>c.method==='POST'&&['/records','/messages'].includes(c.endpoint)),false);
});

test('Notes keyboard results reveal a deep match and return through the query to the unsaved writer',async t=>{
 const {page,records,calls}=await current(t,{count:3,viewport:{width:920,height:680}});
 records[0].text='Synthetic pier at dawn.';
 records[1].text='A long synthetic entry.\n\n'.repeat(55)+'The pier at sunset.\n\n'+'More field notes.\n\n'.repeat(50);
 await page.locator('[data-capture-rest]').click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const status=page.locator('.desktop-search-context [role=status]');
 await editor.fill('Keep this unfinished thought.');
 await editor.press('Control+k');
 await search.fill('pier');await search.press('Enter');
 await status.getByText('2 notes',{exact:true}).waitFor();
 const openHint=page.locator('.notes-result-keys [data-interface="settings.open"]');
 assert.equal(await openHint.isVisible(),false);
 const focused=()=>page.evaluate(()=>document.activeElement?.dataset.record);
 await search.press('ArrowDown');
 assert.equal(await focused(),records[0].id);
 assert.equal(await openHint.isVisible(),true);
 await page.keyboard.press('ArrowDown');
 assert.equal(await focused(),records[1].id);
 const hit=await page.evaluate(()=>{
  const frame=document.querySelector('#saved-notes').getBoundingClientRect();
  const ranges=[...CSS.highlights.get('tormie-notes-search')];
  const match=ranges.find(range=>document.activeElement.contains(range.startContainer));
  const rect=match.getBoundingClientRect();
  const date=document.activeElement.querySelector('.card-record-time').getBoundingClientRect();
  return {word:match.toString(),visible:rect.top>=frame.top&&rect.bottom<=frame.bottom,
   dated:date.top>=frame.top&&date.bottom<=rect.top};
 });
 assert.deepEqual(hit,{word:'pier',visible:true,dated:true});
 const tall=page.locator('[data-desktop-feed] [data-record="'+records[1].id+'"]');
 const time=tall.locator('.card-record-time');
 const before=await time.boundingBox();
 await tall.getByRole('button',{name:'Note actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'Edit',exact:true}).waitFor();
 assert.deepEqual(await time.boundingBox(),before);
 await page.keyboard.press('Escape');
 await tall.focus();
 await page.keyboard.press('ArrowUp');
 assert.equal(await focused(),records[0].id);
 await page.keyboard.press('ArrowUp');
 assert.ok(await search.evaluate(n=>n===document.activeElement));
 await search.press('Escape');
 assert.ok(await editor.evaluate(n=>n===document.activeElement));
 assert.equal(await editor.evaluate(n=>n.value??n.textContent),'Keep this unfinished thought.');
 await page.locator('.mac-composer-close').click();
 await page.locator('[data-capture-rest-state]').getByText('Draft kept · not written yet',{exact:true}).waitFor();
 await page.locator('[data-capture-rest]').click();
 assert.equal(await editor.evaluate(n=>n.value??n.textContent),'Keep this unfinished thought.');
 assert.equal(calls.some(c=>c.method==='POST'&&['/records','/messages'].includes(c.endpoint)),false);
});

test('arrow keys move through Notes and enter the next loaded page',async t=>{
 const {page,records}=await current(t,{count:15});
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.locator('[data-record]').first().waitFor();
 const focused=()=>page.evaluate(()=>document.activeElement?.dataset?.record);
 await feed.focus();
 await page.keyboard.press('ArrowDown');
 assert.equal(await focused(),records[0].id);
 await page.keyboard.press('ArrowDown');
 assert.equal(await focused(),records[1].id);
 await page.keyboard.press('ArrowUp');
 assert.equal(await focused(),records[0].id);
 await page.keyboard.press('ArrowUp');
 assert.equal(await focused(),records[0].id);
 for(let i=1;i<12;i++)await page.keyboard.press('ArrowDown');
 assert.equal(await focused(),records[11].id);
 await page.keyboard.press('ArrowDown');
 await page.waitForFunction(id=>document.activeElement?.dataset?.record===id,records[12].id);
 assert.equal(await focused(),records[12].id);
 assert.ok(await feed.locator('[data-record]').count()>=13);
});

test('Notes keeps hidden quick actions in the menu instead of the Tab order',async t=>{
 const {page,records}=await current(t,{count:2});
 const feed=page.getByRole('region',{name:'Saved notes'});
 const card=feed.locator('[data-record="'+records[0].id+'"]');
 await card.waitFor();
 assert.equal(await card.getByRole('button',{name:'Share card',exact:true}).getAttribute('tabindex'),'-1');
 assert.equal(await card.getByRole('button',{name:'Explore connections',exact:true}).getAttribute('tabindex'),'-1');
 const stops=await card.evaluate(node=>[...node.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
  .filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length).map(el=>el.getAttribute('aria-label')||el.textContent.trim()));
 assert.deepEqual(stops,['Discuss with AI','Note actions']);
 await card.focus();
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Discuss with AI');
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Note actions');
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement?.dataset?.record),records[1].id);
 await card.getByRole('button',{name:'Note actions',exact:true}).click();
 const menu=page.getByRole('menu',{name:'Note actions'});
 await menu.waitFor();
 assert.equal(await menu.getByRole('menuitem',{name:'Share',exact:true}).count(),1);
 assert.equal(await menu.getByRole('menuitem',{name:'Explore connections',exact:true}).count(),1);
 await page.keyboard.press('Escape');
});

test('IME start and direct text input open the next note from the focused writer',async t=>{
 const {page}=await current(t,{count:1});
 const rest=page.locator('[data-capture-rest]');
 await rest.click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('IME first note');
 await editor.press('Control+Enter');
 await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-capture-rest'));
 await page.keyboard.insertText('中');
 await page.waitForFunction(()=>document.querySelector('#captureForm')?.innerText.includes('中'));
 assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#captureForm')),true);
 await page.keyboard.press('Control+Enter');
 await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-capture-rest'));
 await rest.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',bubbles:true,cancelable:true})));
 await page.waitForFunction(()=>document.querySelector('.records-pane')?.hasAttribute('data-composer-open'));
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'New record');
});

test('right-click and ContextMenu open note actions at the pointer and keep native text menus',async t=>{
 const {page,records}=await current(t,{count:2});
 const feed=page.getByRole('region',{name:'Saved notes'});
 const card=feed.locator('[data-record="'+records[0].id+'"]');
 await card.waitFor();
 const box=await card.boundingBox();
 const x=Math.round(box.x+box.width/2),y=Math.round(box.y+60);
 await page.mouse.move(x,y);
 await page.mouse.click(x,y,{button:'right'});
 const menu=page.locator('.card-menu:not([hidden])');
 await menu.waitFor({state:'visible'});
 const rect=await menu.boundingBox();
 assert.ok(Math.abs(rect.x-x)<2&&Math.abs(rect.y-y)<2,JSON.stringify({rect,x,y}));
 assert.ok(rect.x+rect.width<=1440&&rect.y+rect.height<=960);
 await menu.getByRole('menuitem',{name:'Edit',exact:true}).click();
 await page.waitForSelector('.note-card.is-editing');
 await page.getByRole('button',{name:'Cancel editing',exact:true}).click();
 await page.waitForTimeout(100);
 const body=card.locator('.record-body');
 await body.evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
 const bodyBox=await body.boundingBox();
 await page.mouse.click(Math.round(bodyBox.x+30),Math.round(bodyBox.y+20),{button:'right'});
 await page.waitForTimeout(100);
 assert.equal(await page.locator('.card-menu').count(),0);
 await page.evaluate(()=>getSelection().removeAllRanges());
 await card.focus();
 await page.keyboard.press('Shift+F10');
 await menu.waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Share');
 await page.keyboard.press('ArrowDown');
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Edit');
 await page.keyboard.press('Enter');
 await page.waitForSelector('.note-card.is-editing');
 await page.getByRole('button',{name:'Cancel editing',exact:true}).click();
 await page.waitForTimeout(100);
 await card.focus();
 await card.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true,cancelable:true})));
 await menu.waitFor({state:'visible'});
 await page.keyboard.press('Escape');
 await page.waitForTimeout(100);
 assert.equal(await page.locator('.card-menu').count(),0);
 assert.ok(await card.locator('[data-desktop-menu]').evaluate(node=>node===document.activeElement));
});

test('typing after a save opens the next note without losing characters',async t=>{
 const {page,records}=await current(t,{count:1});
 const rest=page.locator('[data-capture-rest]');
 await rest.click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('First synthetic note');
 await editor.press('Control+Enter');
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-capture-rest'));
 await page.keyboard.type('Second quick note');
 await page.waitForFunction(()=>document.querySelector('#captureForm')?.innerText.includes('Second quick note'));
 assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#captureForm')),true);
 assert.equal(records.some(record=>record.text.trim()==='Second quick note'),false);
 const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/records'&&response.request().method()==='POST');
 await page.keyboard.press('Control+Enter');
 await saved;
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.getByText('First synthetic note',{exact:true}).waitFor();
 await feed.getByText('Second quick note',{exact:true}).waitFor();
 assert.equal(records.filter(record=>record.text.trim()==='Second quick note').length,1);
});

test('leaving a Notes result restores the exact draft insertion point and selection',async t=>{
 const {page,calls}=await current(t,{count:3});
 await page.locator('[data-capture-rest]').click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const paragraph=editor.locator('p').first();
 const roundTrip=async()=>{
  await search.fill('note 2');await search.press('Enter');
  await page.locator('.desktop-search-context [role=status]').getByText('1 note',{exact:true}).waitFor();
  await search.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.ok(await editor.evaluate(node=>node===document.activeElement));
 };
 await editor.fill('Before after.');
 await paragraph.evaluate(p=>getSelection().collapse(p.firstChild,7));
 await editor.press('Control+k');
 await roundTrip();
 await page.keyboard.insertText('again ');
 assert.equal((await editor.innerText()).replaceAll('\u00a0',' '),'Before again after.');
 await editor.fill('Before during after.');
 await paragraph.evaluate(p=>getSelection().setBaseAndExtent(p.firstChild,13,p.firstChild,7));
 await search.click();
 await roundTrip();
 assert.equal(await page.evaluate(()=>getSelection().toString()),'during');
 await page.keyboard.insertText('and');
 assert.equal(await editor.innerText(),'Before and after.');
 assert.equal(calls.some(c=>c.method==='POST'&&['/records','/messages'].includes(c.endpoint)),false);
});

test('Notes never presents a staged or cached result count as complete',async t=>{
 const {page,records}=await current(t,{count:3});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const status=page.locator('.desktop-search-context [role=status]');
 let release;
 const wait=new Promise(resolve=>release=resolve);
 t.after(release);
 await page.route('**/api/v1/records?*',async route=>{
  const params=new URL(route.request().url()).searchParams;
  if(params.get('q')==='offline')return route.fulfill({json:{records,total:3,cached:true,next_cursor:null}});
  if(params.get('q')!=='pier')return route.fallback();
  if(!params.has('cursor'))return route.fulfill({json:{
   records:records.slice(0,1),total:1,next_cursor:'more',search_stage:'exact',next_search_stage:'spelling',
  }});
  await wait;
  return route.fulfill({json:{records:records.slice(1),total:null,next_cursor:null,search_stage:'spelling'}});
 });
 await search.fill('pier');await search.press('Enter');
 await status.getByText('1+ notes',{exact:true}).waitFor();
 await search.press('ArrowDown');
 await page.keyboard.press('ArrowDown');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.record),records[0].id);
 release();
 await status.getByText('3 notes',{exact:true}).waitFor();
 await page.waitForFunction(id=>document.activeElement.dataset.record===id,records[1].id);
 await search.fill('offline');await search.press('Enter');
 await page.locator('[data-note-cache]').waitFor();
 assert.equal(await status.textContent(),'Search results');
});

test('a delayed result page does not take focus back from an unsaved draft',async t=>{
 const {page,records}=await current(t,{count:3});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const status=page.locator('.desktop-search-context [role=status]');
 let release,started;
 const wait=new Promise(resolve=>release=resolve);
 const requested=new Promise(resolve=>started=resolve);
 t.after(release);
 await page.route('**/api/v1/records?*',async route=>{
  const params=new URL(route.request().url()).searchParams;
  if(params.get('q')!=='pier')return route.fallback();
  if(!params.has('cursor'))return route.fulfill({json:{records:records.slice(0,1),total:3,next_cursor:'more'}});
  started();
  await wait;
  return route.fulfill({json:{records:records.slice(1),total:3,next_cursor:null}});
 });
 await search.fill('pier');await search.press('Enter');
 await status.getByText('3 notes',{exact:true}).waitFor();
 await search.press('ArrowDown');
 await page.keyboard.press('ArrowDown');
 await requested;
 await page.locator('[data-capture-rest]').click();
 const editor=page.getByRole('textbox',{name:'New record',exact:true});
 await editor.fill('One unfinished sentence.');
 release();
 await page.locator('[data-desktop-feed] [data-record="'+records[1].id+'"]').waitFor();
 assert.ok(await editor.evaluate(node=>node===document.activeElement));
 assert.equal(await editor.evaluate(node=>node.value??node.textContent),'One unfinished sentence.');
});

test('returning from search restores the previous Notes reading position before revalidation',async t=>{
 const {page}=await current(t,{count:80});
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.locator('[data-record]').first().waitFor();
 const position=await feed.evaluate(node=>{node.scrollTop=750;return node.scrollTop;});
 // Scrolling within a viewport of the end starts the next twelve-card page.
 await waitForRange(page,24);
 const beforeSearch=await feed.locator('[data-record]').count();
 assert.ok(position>0);
 await search.fill('Synthetic absent result');
 await feed.getByText('No notes match “Synthetic absent result”.',{exact:true}).waitFor();
 let release,started;
 const held=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(release);
 await page.route('**/api/v1/records?*',async route=>{
  if(!new URL(route.request().url()).searchParams.get('q')){started();await held;}
  await route.fallback().catch(()=>{});
 });
 await search.press('Escape');
 await requested;
 const snapshot=await feed.evaluate(node=>({count:node.querySelectorAll('[data-record]').length,top:node.scrollTop}));
 assert.equal(snapshot.count,beforeSearch);
 assert.ok(Math.abs(snapshot.top-position)<2,JSON.stringify({position,snapshot}));
 assert.equal(await feed.getByText('Loading notes…',{exact:true}).count(),0);
 release();
});

test('desktop note typography and keyboard targets hold up at both audit sizes',async t=>{
 const {page,context,records}=await current(t,{count:5,viewport:{width:1920,height:1072}});
 const {randomUUID}=require('node:crypto'),{join}=require('node:path');
 records[0].text='长中文笔记可以自然换行。'.repeat(31)+' Mixed English and 中文, résumé and 2026.';
 records[1].text='1. Synthetic numbered item one\n2. Includes a longer second item with 中文 text.\n3. Synthetic final item.';
 records[2].assets=[{id:randomUUID(),filename:'Synthetic unavailable.png',mime_type:'image/png'}];
 await context.route('**/api/v1/assets/'+records[2].assets[0].id+'*',route=>route.fulfill({status:404}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[{
  record_id:records[3].id,run_id:randomUUID(),kind:'feedback',agent_id:'tormie',version:1,status:'complete',text:'Synthetic reply excerpt',
 }]}}));
 await page.reload();
 const feed=page.getByRole('region',{name:'Saved notes'});
 const cards=records.map(record=>feed.locator('[data-record="'+record.id+'"]'));
 await cards[0].waitFor();
 const samples=[];
 for(const [width,height] of [[1920,1072],[1280,800]]){
  await page.setViewportSize({width,height});
  await feed.evaluate(node=>node.scrollTop=0);
  const actions=cards[0].getByRole('button',{name:'Note actions',exact:true});
  const metrics=await cards[0].evaluate(card=>{
   const text=card.querySelector('.record-body p'),body=getComputedStyle(text),surface=getComputedStyle(card);
   const luminance=color=>color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number)
    .map(channel=>channel/255).map(channel=>channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4)
    .reduce((sum,channel,index)=>sum+channel*[.2126,.7152,.0722][index],0);
   const contrast=(first,second)=>{const values=[luminance(first),luminance(second)].sort((a,b)=>b-a);return(values[0]+.05)/(values[1]+.05);};
   return {font:parseFloat(body.fontSize),line:parseFloat(body.lineHeight)/parseFloat(body.fontSize),width:card.getBoundingClientRect().width,
    bodyContrast:contrast(body.color,surface.backgroundColor),metaContrast:contrast(getComputedStyle(card.querySelector('time')).color,surface.backgroundColor),
    textWidth:text.clientWidth,scrollWidth:text.scrollWidth};
  });
  await page.keyboard.press('Tab');
  await actions.focus();
  const focus=await actions.evaluate(button=>{const css=getComputedStyle(button);return {visible:button.matches(':focus-visible'),outline:css.outlineStyle,width:button.offsetWidth};});
  const save=await page.locator('[data-capture-rest]').boundingBox();
  assert.ok(save.y>=0&&save.y+save.height<height);
  assert.equal(await cards[1].locator('ol > li').count(),3);
  const size=await cards[1].locator('ol > li').first().evaluate(item=>{
   const css=getComputedStyle(item);return parseFloat(css.marginBlockEnd)/parseFloat(css.fontSize);
  });
  if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({
   path:join(process.env.TORMIE_UI_EVIDENCE_DIR,(process.env.TORMIE_AUDIT_PHASE||'after')+'-'+width+'.png'),animations:'disabled',
  });
  samples.push({width,metrics,focus,listGap:size});
 }
 t.diagnostic(JSON.stringify(samples));
 for(const {metrics,focus,listGap} of samples){
  assert.ok(metrics.font>=15&&metrics.font<=16);
  assert.ok(metrics.line>=1.6&&metrics.line<=1.75);
  assert.equal(metrics.width,768);
  assert.ok(metrics.bodyContrast>=4.5&&metrics.metaContrast>=4.5);
  assert.equal(metrics.textWidth,metrics.scrollWidth);
  assert.ok(focus.visible&&focus.outline==='solid'&&focus.width>=32);
  assert.ok(listGap>=.4&&listGap<=.6);
 }
});

test('Web enters the common persistent desktop application and reads beyond one page',async t=>{
 const {page,records}=await current(t);await page.locator('[data-desktop-application]').waitFor({timeout:5000});
 await page.locator('[data-capture-rest]').click();
 await page.locator('[data-capture-ready]').waitFor();const live=page.getByRole('textbox',{name:'New record',exact:true});await live.waitFor();await captureSourceToggle(page);const input=page.getByRole('textbox',{name:'New record Markdown source',exact:true});await input.fill('Synthetic retained original 中文  ');
 const feed=page.locator('[data-desktop-feed]');
 await feed.locator('[data-record]').nth(11).waitFor({state:'attached'});
 // Exercise the cursor chain across the old 50-item boundary as well.
 for(const size of [24,36,48,60]){
  await feed.evaluate(node=>node.scrollTop=node.scrollHeight);
  // The viewport can be smaller than two pages. Verify each page by its
  // first new record instead of requiring all earlier pages to stay mounted.
  await feed.locator('[data-record="'+records[size-12].id+'"]').waitFor({state:'attached'});
 }
 const ids=await feed.locator('[data-record]').evaluateAll(nodes=>nodes.map(node=>node.dataset.record));
 assert.equal(new Set(ids).size,ids.length);
 assert.equal(await input.inputValue(),'Synthetic retained original 中文  ');
 assert.equal(await page.locator('#olderPage').count(),0);assert.equal(await page.locator('[data-desktop-navigation]').count(),1);
});

test('Notes reads reply status for the final scroll position after a slow request', async t => {
 const {page,records}=await current(t,{count:45});
 const [first,middle,last]=[records[0],records[14],records[31]];
 const firstReply = 'synthetic-first-reply';
 const lastReply = 'synthetic-last-reply';
 const held = Promise.withResolvers();
 const headRefresh = Promise.withResolvers();
 t.after(() => { held.resolve(); headRefresh.resolve(); });
 let holdHead = false;
 const lastRanges = [];
 await page.route('**/api/v1/records?*', async route => {
  if (holdHead && !new URL(route.request().url()).searchParams.has('cursor')) await headRefresh.promise;
  await route.fallback().catch(() => {});
 });
 await page.route('**/api/v1/record-work?*', async route => {
  const ids = new URL(route.request().url()).searchParams.get('record_ids').split(',');
  if (ids.includes(middle.id)) await held.promise;
  if (ids.includes(last.id)) lastRanges.push(ids.join(','));
  const work = [[first,firstReply],[last,lastReply]].filter(([record]) => ids.includes(record.id))
   .map(([record, id]) => ({record_id:record.id,run_id:id,kind:'feedback',agent_id:'tormie',version:1,status:'complete',text:'Synthetic result'}));
  await route.fulfill({json:{work}}).catch(() => {});
 });
 await page.reload();
 const feed = page.getByRole('region',{name:'Saved notes'});
 await showAgentReplies(page);
 await feed.locator('[data-desktop-work="'+firstReply+'"]').waitFor();
 holdHead = true;
 const scrollTo = async record => {
  const target=feed.locator('[data-record="'+record.id+'"]');
  while(!await target.count()){
   const tail=await feed.locator('[data-record]').last().getAttribute('data-record');
   await feed.evaluate(node=>node.scrollTop=node.scrollHeight);
   await page.waitForFunction(id=>Array.from(document.querySelectorAll('[data-desktop-feed] [data-record]')).at(-1)?.dataset.record!==id,tail);
  }
  await feed.evaluate(async (scroller,id)=>{
  const card = scroller.querySelector('[data-record="'+CSS.escape(id)+'"]');
  scroller.scrollTop += card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, record.id);
 };
 const middleRead = page.waitForRequest(request => {
  const url = new URL(request.url());
  return url.pathname.endsWith('/record-work') && url.searchParams.get('record_ids')?.split(',').includes(middle.id);
 });
 await scrollTo(middle);
 await middleRead;
 await scrollTo(last);
 held.resolve();
 await feed.locator('[data-desktop-work="'+lastReply+'"]').waitFor();
 // A scroll notification without a changed visible range needs no new request.
 await feed.evaluate(async scroller => {
  scroller.dispatchEvent(new Event('scroll'));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
 });
 assert.deepEqual(lastRanges, [...new Set(lastRanges)]);
});

async function captureSourceToggle(page){
 const writer=page.locator('#captureForm');
 const source=writer.getByRole('button',{name:'Markdown source',exact:true});
 if(!await source.isVisible())await writer.getByLabel('More tools',{exact:true}).click();
 await source.click();
}
async function sourceInput(page){
 await page.locator('[data-capture-ready]').waitFor({state:'attached'});
 if(await page.locator('[data-capture-rest]').isVisible())await page.locator('[data-capture-rest]').click();
 await page.locator('[data-capture-ready][data-editor-ready="true"]').waitFor();
 const raw=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
 if(!await raw.isVisible()){await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();await captureSourceToggle(page);}
 return raw;
}
async function editSource(container){
 const source=container.getByRole('button',{name:'Markdown source',exact:true});
 const more=container.locator('.capture-more-tools:has([data-source]) > summary');
 await source.or(more).first().waitFor();
 if(!await source.isVisible())await more.click();
 if(await source.getAttribute('aria-pressed')==='false')await source.click();
 const input=container.getByRole('textbox',{name:'Edit note Markdown source',exact:true});
 await input.waitFor();
 return input;
}
test('Return puts the caret on the new line before the Notes toolbar settles',async t=>{
 const {page}=await current(t,{count:3});
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('[data-capture-rest]').click();
 const field=page.getByRole('textbox',{name:'New record',exact:true});
 await field.focus();
 await page.keyboard.insertText('第一行');
 // Scrub the actual movement instead of sampling a timer on a busy test host.
 await field.evaluate(input=>{
  const slot=input.closest('[data-capture-editor]');
  window.lineMotions=[];
  slot.animate=(...args)=>{
   const motion=Element.prototype.animate.apply(slot,args);
   motion.pause();
   window.lineMotions.push(motion);
   return motion;
  };
 });
 const measure=progress=>field.evaluate((input,progress)=>{
  const motion=window.lineMotions.at(-1);
  if(motion && progress!=null)motion.currentTime=motion.effect.getTiming().duration*progress;
  const top=node=>node.getBoundingClientRect().top;
  const caret=getComputedStyle(input,'::after');
  return {first:top(input.firstElementChild),line:top(input.lastElementChild),
   caret:top(input)+parseFloat(caret.top)+parseFloat(caret.height)/2,
   lineHeight:parseFloat(getComputedStyle(input).lineHeight),
   footer:top(document.querySelector('#captureForm .capture-footer')),
   card:top(document.querySelector('.note-card'))};
 },progress);
 const start=await measure(null);
 await field.press('Enter');
 await page.waitForFunction(()=>window.lineMotions.length && document.querySelector('[data-writing-line]'));
 const first=await measure(0),middle=await measure(.35),end=await measure(1);
 assert.ok(Math.abs(start.footer-first.footer)<1);
 assert.ok(first.footer<middle.footer && middle.footer<end.footer);
 for(const frame of [first,middle,end]){
  assert.equal(frame.first,start.first);
  assert.equal(frame.line,end.line);
  assert.ok(Math.abs(frame.caret-frame.line-frame.lineHeight/2)<1);
  assert.ok(frame.line+frame.lineHeight<=frame.footer);
  assert.ok(Math.abs((frame.card-start.card)-(frame.footer-start.footer))<1);
 }
 await page.keyboard.insertText('第二行');
 await page.locator('[data-writing-line]').waitFor({state:'detached'});
 assert.deepEqual(await field.locator('p').allTextContents(),['第一行','第二行']);
 await page.emulateMedia({reducedMotion:'reduce'});
 await field.press('Enter');
 await page.locator('[data-writing-line]').waitFor();
 assert.equal(await page.evaluate(()=>window.lineMotions.length),1);
 await page.setViewportSize({width:680,height:420});
 for(let i=0;i<12;i++)await field.press('Enter');
 await page.waitForFunction(()=>{
  const input=document.activeElement,body=input.closest('.capture-document');
  return body?.scrollTop>0 && input.lastElementChild.getBoundingClientRect().bottom<=body.getBoundingClientRect().bottom;
 });
 await page.keyboard.insertText('末行');
 assert.equal(await field.locator('p').last().textContent(),'末行');
});

test('Notes fits multiline Markdown in either editing mode without nested scrollbars',async t=>{
 const {page}=await current(t,{count:1,viewport:{width:1280,height:960}});
 const source=await sourceInput(page);
 const body=page.locator('#captureForm .capture-document');
 const overflow=node=>node.scrollHeight-node.clientHeight;
 const text=Array.from({length:16},(_,i)=>'Synthetic paragraph '+(i+1)).join('\n');
 await source.fill(text);
 assert.equal(await source.evaluate(overflow),0);
 assert.equal(await body.evaluate(overflow),0);
 await captureSourceToggle(page);
 await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
 assert.equal(await body.evaluate(overflow),0);
 await page.setViewportSize({width:1280,height:400});
 assert.ok(await body.evaluate(overflow)>0);
 await captureSourceToggle(page);
 assert.equal(await source.inputValue(),text);
 assert.equal(await source.evaluate(overflow),0);
 assert.ok(await body.evaluate(overflow)>0);
 await source.fill('Short again');
 assert.equal(await body.evaluate(overflow),0);
});

test('a compact Notes workspace keeps Save, media and search reachable without changing the draft',async t=>{
 const {page}=await current(t,{count:3,viewport:{width:320,height:640},hasTouch:true,capabilities:{conversation_context_management:true}});
 const save=page.locator('[data-capture-save]'),draft=await sourceInput(page);
 assert.equal(await save.isDisabled(),true);
 await draft.fill('Draft kept across resizing and search');
 assert.equal(await save.isEnabled(),true);
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 const writingAI=page.getByRole('button',{name:'Ask Tormie',exact:true});
 for(const width of [320,390,820,1440]){
  await page.setViewportSize({width,height:640});
  await page.waitForFunction(mode=>{
   const shell=document.querySelector('.shell');
   return shell?.dataset.sidebarMode===mode && shell.getAnimations().every(animation=>animation.playState!=='running');
  },width<700?'drawer':'desktop');
  const [title,searchField,writingTrigger,composer,headerTools]=await Promise.all([
   page.locator('.feed-heading .wordmark').boundingBox(),
   search.boundingBox(),
   writingAI.boundingBox(),
   page.locator('.capture').boundingBox(),
   page.locator('.desktop-notes-tools').boundingBox(),
  ]);
  assert.ok(title.x+title.width<searchField.x&&searchField.x+searchField.width<=writingTrigger.x,width+'px header actions follow the wordmark');
  assert.ok(searchField.width>=24,width+'px search input has room for typing');
  assert.ok(searchField.y+searchField.height<composer.y&&writingTrigger.y+writingTrigger.height<composer.y,width+'px header actions sit above the composer');
  assert.ok(Math.abs(headerTools.x+headerTools.width-composer.x-composer.width)<1,width+'px header actions align with the composer');
  const outside=await page.locator('.capture-footer :is(button,select)').evaluateAll(controls=>controls.filter(control=>control.getClientRects().length).filter(control=>{
   const box=control.getBoundingClientRect(),card=control.closest('.capture').getBoundingClientRect();
   return box.left<card.left||box.right>card.right||box.bottom>card.bottom||box.width<24||box.height<24;
  }).map(control=>control.getAttribute('aria-label')||control.textContent));
  assert.deepEqual(outside,[],width+'px capture controls');
 }
 await page.setViewportSize({width:320,height:640});
 await page.waitForFunction(()=>document.querySelector(".shell")?.dataset.sidebarState==="closed");
 await openOtherDrafts(page);
 const find=page.getByRole('button',{name:'Find other drafts',exact:true});
 await find.waitFor();
 const panel=await page.locator('.desktop-draft-panel').boundingBox();
 assert.ok(panel.x>=0&&panel.x+panel.width<=320,'draft popover fits the compact window');
 await find.focus();
 await page.keyboard.press('Escape');
 assert.equal(await find.isVisible(),false);
 assert.equal(await page.locator('#sidebar-toggle').evaluate(node=>node===document.activeElement),true);
 await page.keyboard.press('Control+k');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
 await search.fill('note 2');
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] .record').length===1);
 await page.getByRole('button',{name:'Clear search',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] .record').length===3);
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await draft.inputValue(),'Draft kept across resizing and search');
});
test('typing an existing tag ranks exact and nested spellings and keeps the selected canonical path',async t=>{
 const {tagCompletion}=await import('../../apps/web/record-tags.mjs');
 assert.equal(tagCompletion('See #tor+extra',8),null);
 assert.equal(tagCompletion('See #tor𠀀',8),null);
 const url='https://example.com/(#tor';
 assert.equal(tagCompletion(url,url.length),null);
 const {page,context,records}=await current(t,{count:0});
 await context.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[
  {path:'#Work/Tormie',count:15},{path:'#Tormie',count:2},{path:'#项目/设计',count:3},{path:'#Home Projects/Tormie',count:4}
 ]}}));
 const input=await sourceInput(page);
 await input.pressSequentially('#tormei');
 const suggestions=page.getByRole('group',{name:'Suggested tags',exact:true});
 await suggestions.getByRole('button',{name:'#Tormie',exact:true}).waitFor();
 const [picker,toolbar]=await Promise.all([suggestions.boundingBox(),page.locator('.capture-footer').boundingBox()]);
 assert.ok(picker.y+picker.height<=toolbar.y,'tag suggestions leave the capture toolbar unobstructed');
 await input.press('Enter');
 assert.equal(await input.inputValue(),'#Work/Tormie ');
 await input.fill('');
 await input.pressSequentially('#tor');
 await suggestions.getByRole('button',{name:'#Tormie',exact:true}).waitFor();
 await input.press('Enter');
 assert.equal(await input.inputValue(),'#Tormie ');
 await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records[0].text,'#Tormie ');
 await page.locator('[data-capture-rest]').click();
 await input.fill('See ()  ');
 await input.evaluate(node=>node.setSelectionRange(5,5));
 await input.pressSequentially('#hom');
 await suggestions.getByRole('button',{name:'#Home Projects/Tormie',exact:true}).waitFor();
 await input.press('Enter');
 assert.equal(await input.inputValue(),'See (#Home Projects/Tormie)  ');
 await Promise.all([
  page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/records'&&response.request().method()==='POST'),
  page.locator('[data-capture-save]').click()
 ]);
 assert.equal(records[0].text,'See (#Home Projects/Tormie)  ');
 assert.deepEqual(records[0].tags,['#Home Projects/Tormie']);
 await page.locator('[data-capture-rest]').click();
 await captureSourceToggle(page);
 const live=page.getByRole('textbox',{name:'New record',exact:true});
 await live.pressSequentially('Filed #tor');
 await suggestions.getByRole('button',{name:'#Tormie',exact:true}).waitFor();
 await live.press('Enter');
 assert.match(await live.innerText(),/Filed #Tormie/);
});

test('a single exact tag keeps the writer compact, while alternatives remain selectable',async t=>{
 const {page,context}=await current(t,{count:0});
 await context.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[{path:'#Walks',count:7}]}}));
 const input=await sourceInput(page);
 const suggestions=page.getByRole('group',{name:'Suggested tags',exact:true});
 await input.pressSequentially('#Wal');
 await suggestions.getByRole('button',{name:'#Walks',exact:true}).waitFor();
 await input.pressSequentially('ks');
 assert.equal(await suggestions.count(),0);
 assert.ok(await input.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{
  key:'ArrowUp',bubbles:true,cancelable:true
 }))));
 await input.press('Enter');
 assert.equal(await input.inputValue(),'#Walks ');
});

test('tag search starts with recent tags and Return confirms a new inline tag',async t=>{
 const {page,context,records}=await current(t,{count:0});
 await context.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[
  {path:'#Popular',name:'Popular',count:100,last_used_at:'2026-10-01T00:00:00.000Z'},
  {path:'#项目/计划',name:'计划',count:1,last_used_at:'2026-11-25T00:00:00.000Z'}
 ]}}));
 await page.locator('[data-capture-rest]').click();
 const live=page.getByRole('textbox',{name:'New record',exact:true});
 await live.fill('Plan () tomorrow');
 await live.locator('p').evaluate(node=>getSelection().collapse(node.firstChild,6));
 await live.pressSequentially('#');
 const suggestions=page.getByRole('group',{name:'Suggested tags',exact:true});
 await suggestions.getByRole('button',{name:'#项目/计划',exact:true}).waitFor();
 assert.equal(await suggestions.locator('[aria-current]').textContent(),'#项目/计划');
 await live.pressSequentially('新标签');
 assert.equal(await suggestions.count(),0,'an already highlighted new tag needs no duplicate button');
 assert.equal(await live.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{
  key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true
 }))),true,'IME confirmation is left to the input method');
 await live.press('Enter');
 assert.equal(await live.locator('p').count(),1);
 assert.equal((await live.innerText()).trim(),'Plan (#新标签) tomorrow');
 assert.deepEqual(await live.evaluate(node=>Array.from(CSS.highlights.get('tormie-capture-tags')||[],range=>range.toString())),['#新标签']);
 assert.equal(await suggestions.count(),0,'confirming an inline tag closes its suggestions');
 await live.locator('p').evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);});
 await live.press('Enter');
 await live.pressSequentially('Next line');
 assert.equal(await live.locator('p').count(),2);
 await page.locator('[data-capture-save]').click();
 await page.getByText('Saved to your account.',{exact:true}).waitFor();
 assert.deepEqual(records[0].tags,['#新标签']);
 await page.locator('#sidebar-nav-tags').click();
 const recent=page.getByRole('group',{name:'Recent tags',exact:true});
 await recent.waitFor();
 assert.deepEqual(await recent.getByRole('button').allTextContents(),['#项目/计划','#Popular']);
 const search=page.getByRole('searchbox',{name:'Find a tag'});
 await search.fill('popular');
 assert.equal(await recent.count(),0);
 await search.press('Enter');
 await page.waitForFunction(()=>document.querySelector('[data-note-scope]')?.textContent.includes('Popular'));
 await search.fill('');
 await recent.getByRole('button',{name:'#项目/计划',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-note-scope]')?.textContent.includes('项目/计划'));
});

test('saved photo groups stay compact and open the selected photo in order',async t=>{
 const {page,context,records}=await current(t,{count:3});
 const {randomUUID}=require('node:crypto'),sharp=require('sharp');
 const portrait=await sharp({create:{width:240,height:320,channels:3,background:'#a65c40'}}).png().toBuffer();
 const landscape=await sharp({create:{width:320,height:180,channels:3,background:'#608b80'}}).png().toBuffer();
 const photos=Array.from({length:8},(_,index)=>({id:randomUUID(),filename:`Synthetic photo ${index+1}.png`,mime_type:'image/png'}));
 const attachment={id:randomUUID(),filename:'Synthetic receipt.pdf',mime_type:'application/pdf'};
 records[0].assets=photos.slice(0,2);
 records[1].assets=[photos[0],photos[0],photos[2],attachment,...photos.slice(3)];
 records[2].assets=[photos[0]];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true},identity_policy:'email-scoped-v1'},
  capabilities:{desktop_application:true,shared_workspace:true,image_previews:true}
 }}));
 let failedPreviews=0;
 await context.route('**/api/v1/assets/**',route=>{
  const url=new URL(route.request().url()),index=photos.findIndex(asset=>url.pathname.split('/')[4]===asset.id);
  // Photo 2 falls back to the original. Photo 7 is unavailable from both routes.
  if(index===1&&url.pathname.endsWith('/preview')){failedPreviews++;return route.fulfill({status:422});}
  if(index===6)return route.fulfill({status:422});
  return route.fulfill({body:index%2===0?portrait:landscape,contentType:'image/png'});
 });
 await page.reload();
 const card=index=>page.locator('[data-record="'+records[index].id+'"]');
 const pair=card(0).getByRole('group',{name:'2 note photos',exact:true});
 const pairTiles=pair.getByRole('button');
 await pair.waitFor();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('[aria-label="2 note photos"] img')).every(photo=>photo.naturalWidth>0));
 const fallback=pairTiles.nth(1).locator('img');
 assert.equal(new URL(await fallback.getAttribute('src')).pathname,'/api/v1/assets/'+photos[1].id);
 const originalFailedCount=failedPreviews;
 records[0].text='Synthetic refreshed photo note.';
 await card(0).getByText(records[0].text,{exact:true}).waitFor();
 assert.equal(new URL(await fallback.getAttribute('src')).pathname,'/api/v1/assets/'+photos[1].id);
 assert.equal(failedPreviews,originalFailedCount,'feed refresh retains the fallback without retrying the broken preview');
 for(const width of [1440,380]){
  await page.setViewportSize({width,height:760});
  const mode=width<700?'drawer':'desktop';
  await page.locator('.shell[data-sidebar-mode="'+mode+'"]').waitFor({state:'attached'});
  const [first,second]=await pairTiles.evaluateAll(tiles=>tiles.map(tile=>tile.getBoundingClientRect().toJSON()));
  assert.equal(first.y,second.y,'the portrait and landscape sit side by side');
  assert.equal(first.height,second.height);
  assert.ok(first.height<170&&second.right<=width,JSON.stringify({width,first,second}));
 }
 await page.setViewportSize({width:1440,height:900});
 const second=pairTiles.nth(1);
 await second.click();
 const viewer=page.getByRole('dialog',{name:'Note photos'});
 await viewer.getByRole('img',{name:photos[1].filename,exact:true}).waitFor();
 const segments=viewer.locator('.desktop-photo-pager > span');
 assert.equal(await segments.count(),2);
 assert.notEqual(await segments.nth(1).getAttribute('data-current'),null);
 assert.equal(await viewer.locator('[data-photo-position]').textContent(),'2 of 2');
 assert.equal(await viewer.getByRole('button',{name:'Inspect original note',exact:true}).innerText(),'');
 assert.equal(await viewer.locator('img').evaluate(photo=>getComputedStyle(photo).objectFit),'contain');
 await page.keyboard.press('ArrowLeft');
 await viewer.getByRole('img',{name:photos[0].filename,exact:true}).waitFor();
 assert.notEqual(await segments.nth(0).getAttribute('data-current'),null);
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await viewer.locator('img').evaluate(photo=>getComputedStyle(photo).animationName),'none');
 await page.keyboard.press('Escape');
 await viewer.waitFor({state:'hidden'});
 await page.waitForFunction(id=>document.activeElement?.dataset.asset===id,photos[1].id+'/0');

 const album=card(1).getByRole('group',{name:'8 note photos',exact:true});
 assert.equal(await album.getByRole('button').count(),6);
 await album.getByRole('button',{name:'Open photo 2 of 8: '+photos[0].filename}).click();
 assert.equal(await viewer.locator('[data-photo-position]').textContent(),'2 of 8');
 await viewer.getByRole('button',{name:'Close photos',exact:true}).click();
 await viewer.waitFor({state:'hidden'});
 assert.equal(await page.getByRole('button',{name:attachment.filename,exact:true}).count(),1);
 const more=album.getByRole('button',{name:'Open photo 6 of 8, 2 more photos'});
 assert.equal(await more.innerText(),'+2');
 await more.click();
 assert.equal(await viewer.locator('[data-photo-position]').textContent(),'6 of 8');
 await viewer.getByRole('button',{name:'Next photo',exact:true}).click();
 await viewer.getByText('Preview unavailable',{exact:true}).waitFor();
 assert.equal(await viewer.locator('[data-photo-position]').textContent(),'7 of 8');
 await viewer.getByRole('button',{name:'Next photo',exact:true}).click();
 await viewer.getByRole('img',{name:photos[7].filename,exact:true}).waitFor();
 await viewer.getByRole('button',{name:'Close photos',exact:true}).click();
 await viewer.waitFor({state:'hidden'});

 const single=card(2).getByRole('img',{name:photos[0].filename,exact:true});
 await card(2).locator('[data-note-photo]').scrollIntoViewIfNeeded();
 await single.evaluate(photo=>photo.decode());
 const box=await single.boundingBox();
 assert.ok(Math.abs(box.width/box.height-240/320)<0.01,'single photo retains its proportions');
});
test('unavailable desktop photo previews keep their tile and offer safe retry and verified originals',async t=>{
 const {page,context,records,calls}=await current(t,{count:3});
 const {randomUUID}=require('node:crypto'),sharp=require('sharp');
 const heic=await readFile(require('node:path').join(__dirname,'fixtures/synthetic-photo.heic'));
 const png=await sharp({create:{width:192,height:128,channels:3,background:'#769b7f'}}).png().toBuffer();
 const jpeg=await sharp(png).jpeg().toBuffer();
 const assets=['HEIC','PNG','JPEG','missing PNG'].map((name,index)=>({
  id:randomUUID(),filename:'Synthetic '+name,mime_type:['image/heic','image/png','image/jpeg','image/png'][index],
 }));
 records[0].assets=assets.slice(0,2);
 records[1].assets=[assets[2]];
 records[2].assets=[assets[3]];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,image_previews:true},
 }}));
 let available=false,derivedHEICReads=0,offline=true;
 await context.route('**/api/v1/assets/**',route=>{
  const parts=new URL(route.request().url()).pathname.split('/');
  const index=assets.findIndex(asset=>asset.id===parts[4]);
  const preview=parts[5]==='preview';
  const method=route.request().method();
  if(index===0&&preview){derivedHEICReads++;return available?route.fulfill({body:png,contentType:'image/png'}):route.fulfill({status:422});}
  // Simulate a response Chrome and Safari both fail to decode. HEAD still
  // verifies that the known valid source is available through the original URL.
  if(index===0)return route.fulfill(method==='HEAD'
   ?{headers:{'content-length':String(heic.length)}}
   :{body:heic.subarray(0,48),contentType:'application/octet-stream'});
  if(index===1&&offline)return route.abort('internetdisconnected');
  if(index===3)return route.fulfill({status:404});
  return route.fulfill({body:index===2?jpeg:png,contentType:index===2?'image/jpeg':'image/png'});
 });
 await page.reload();
 const tile=asset=>page.locator('[data-record] [data-note-photo][data-asset="'+asset.id+'/0"]');
 await tile(assets[0]).getByText('Preview unavailable',{exact:true}).waitFor();
 await tile(assets[1]).getByText('Preview unavailable',{exact:true}).waitFor();
 await tile(assets[2]).scrollIntoViewIfNeeded();
 await tile(assets[2]).getByRole('img',{name:assets[2].filename,exact:true}).waitFor();
 assert.ok(derivedHEICReads>0);
 const before=await tile(assets[0]).boundingBox();
 await tile(assets[0]).click();
 const viewer=page.getByRole('dialog',{name:'Note photos'});
 await viewer.getByRole('link',{name:'Download original',exact:true}).waitFor();
 const retry=viewer.getByRole('button',{name:'Retry preview',exact:true});
 await retry.waitFor();
 available=true;
 await retry.focus();
 await retry.press('Enter');
 const close=viewer.getByRole('button',{name:'Close photos',exact:true});
 assert.equal(await close.evaluate(button=>document.activeElement===button),true);
 await viewer.getByRole('img',{name:assets[0].filename,exact:true}).waitFor();
 await viewer.getByRole('button',{name:'Close photos',exact:true}).click();
 await viewer.waitFor({state:'hidden'});
 await tile(assets[0]).getByRole('img',{name:assets[0].filename,exact:true}).waitFor();
 const after=await tile(assets[0]).boundingBox();
 assert.equal(before.height,after.height);
 offline=false;
 await tile(assets[1]).click();
 await viewer.getByRole('img',{name:assets[1].filename,exact:true}).waitFor();
 await viewer.getByRole('button',{name:'Close photos',exact:true}).click();
 await viewer.waitFor({state:'hidden'});
 await tile(assets[3]).scrollIntoViewIfNeeded();
 await tile(assets[3]).getByText('Preview unavailable',{exact:true}).waitFor();
 await tile(assets[3]).click();
 await viewer.getByRole('button',{name:'Retry preview',exact:true}).waitFor();
 assert.equal(await viewer.getByRole('link',{name:'Open original',exact:true}).isVisible(),false);
 assert.equal(calls.filter(call=>['POST','PATCH','DELETE'].includes(call.method)).length,0);
});

test('attached photos stay compact while writing and remain visible while editing a saved card',async t=>{
 const {page,context,records}=await current(t,{count:1});
 const original=records[0];
 const png=await require('sharp')({create:{width:160,height:90,channels:3,background:'#819b86'}}).png().toBuffer();
 const asset={id:'4cfc4804-c451-4efd-bcfb-4047329f343c',filename:'Saved.png',mime_type:'image/png',size_bytes:png.length};
 original.assets=[asset];
 original.meta={capture_context:{place:{city:'Synthetic City',district:'North District'}}};
 await context.route('**/api/v1/assets/'+asset.id+'*',route=>route.fulfill({body:png,contentType:'image/png'}));
 await page.reload();
 const draft=await sourceInput(page);
 await draft.fill('Synthetic photo draft');
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Pending.png',mimeType:'image/png',buffer:png});
 const media=page.locator('[data-capture-media]');
 const preview=media.getByRole('button',{name:'Preview Pending.png',exact:true});
 await preview.locator('img').evaluate(image=>image.decode());
 await media.locator('.capture-media-status.capture-status-sr').getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 assert.equal(await media.locator('ul').innerText(),'');
 const size=await media.locator('ul').boundingBox();
 assert.ok(size.height>0&&size.height<=84);
 await preview.click();
 const dialog=page.getByRole('dialog',{name:'Preview Pending.png',exact:true});
 await dialog.getByRole('img',{name:'Pending.png'}).waitFor();
 const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Download original'}).click()]);
 assert.deepEqual(await readFile(await download.path()),png);
 await page.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 const card=page.locator('[data-record="'+original.id+'"]');
 await card.getByText('Synthetic City · North District',{exact:true}).waitFor();
 await card.getByText(original.text,{exact:true}).dblclick();
 const edit=await editSource(card);
 await edit.waitFor();
 await card.getByRole('img',{name:'Saved.png',exact:true}).waitFor();
 await card.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Edit.png',mimeType:'image/png',buffer:png});
 await card.getByRole('button',{name:'Preview Edit.png'}).waitFor();
 await card.getByRole('button',{name:'Remove Edit.png'}).click();
 assert.equal(await card.getByRole('button',{name:'Preview Edit.png'}).count(),0);
 await preview.waitFor();
 await edit.fill('Synthetic caption revision');
 assert.equal(await card.getByRole('img',{name:'Saved.png',exact:true}).isVisible(),true);
 assert.equal(await draft.inputValue(),'Synthetic photo draft');
 const place=await page.evaluate(async()=>{
  const {noteDocument,shareMetadata}=await import('/share-core.mjs');
  const document=noteDocument('Synthetic caption',{captureContext:{place:{city:'Synthetic City',district:'North District'}}});
  return [shareMetadata(document,{}),shareMetadata(document,{showsLocation:true})];
 });
 assert.deepEqual(place,['','Synthetic City · North District']);
 await edit.fill('');
 await card.getByRole('button',{name:'Save changes',exact:true}).click({timeout:2500});
 await edit.waitFor({state:'hidden'});
 assert.equal(original.text,'');
 assert.equal(original.version,2);
 assert.deepEqual(original.assets,[asset]);
 await card.getByText('Synthetic City · North District',{exact:true}).waitFor();
 await card.getByRole('img',{name:'Saved.png',exact:true}).waitFor();
 await card.hover();
 await card.getByRole('button',{name:'Share card',exact:true}).click();
 const studio=page.locator('.share-studio');
 await studio.waitFor();
 await page.waitForFunction(()=>!document.querySelector('.share-studio [data-share]').disabled);
 await studio.locator('.share-refinements > summary').click();
 await studio.getByText('Information',{exact:true}).click();
 const location=studio.getByRole('checkbox',{name:'Include location',exact:true});
 assert.equal(await location.isChecked(),false);
 const clean=await studio.locator('canvas').evaluate(canvas=>canvas.toDataURL());
 await location.check();
 await page.waitForFunction(before=>document.querySelector('.share-studio canvas').toDataURL()!==before,clean);
});
test('recording has an explicit finish and keeps Save disabled until the original is retained',async t=>{
 const {page,context}=await current(t,{count:0});await context.grantPermissions(['microphone']);const input=await sourceInput(page);await input.fill('Synthetic microphone caption');
 await page.getByRole('button',{name:'Record voice',exact:true}).click();await page.getByRole('button',{name:'Finish recording',exact:true}).waitFor({timeout:5000});
 assert.equal(await page.locator('[data-capture-save]').isDisabled(),true);
 await page.getByRole('button',{name:'Finish recording',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-capture-save]').disabled);
 assert.equal(await input.inputValue(),'Synthetic microphone caption');
});
test('holding the microphone keeps a compact playable draft on release and the crosses discard only audio', async t => {
 const {page,context,calls}=await current(t,{count:2});
 await context.grantPermissions(['microphone']);
 const input=await sourceInput(page);
 await input.fill('Synthetic voice caption');
 const mic=page.getByRole('button',{name:'Record voice',exact:true});
 const panel=page.locator('.capture-recording-panel');
 const media=page.locator('[data-capture-media]');
 const row=media.locator('.capture-audio-draft');
 const startHold=async()=>{
  await mic.scrollIntoViewIfNeeded();
  const box=await mic.boundingBox();
  const footer=page.locator('.capture-footer');
  const before=await footer.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  await page.locator('.capture-voice-slot[data-state="held"]').waitFor();
  await panel.locator('[data-recording-clock]').filter({hasText:/^0:0[1-9]$/}).waitFor();
  const after=await footer.boundingBox();
  const finish=await panel.getByRole('button',{name:'Finish recording',exact:true}).boundingBox();
  assert.ok(Math.abs(after.y-before.y)<1&&Math.abs(after.height-before.height)<1,'recording keeps the writing surface fixed');
  assert.ok(Math.abs(finish.x+finish.width/2-box.x-box.width/2)<1,'the stop control stays under the original pointer');
 };
 await startHold();
 await page.mouse.up();
 const play=row.getByRole('button',{name:'Play original audio',exact:true});
 await play.waitFor();
 await panel.waitFor({state:'hidden'});
 const audio=await row.locator('audio').elementHandle();
 await play.click();
 await page.waitForFunction(audio=>audio.currentTime>0,audio);
 assert.doesNotMatch(await row.innerText(),/voice-[0-9a-f-]+\.|Download original|Create transcript/);
 assert.equal(await media.locator('.capture-status-sr').evaluate(el=>el.getBoundingClientRect().height),1);
 const options=row.getByRole('button',{name:'Audio options',exact:true});
 await options.press('Enter');
 await row.getByRole('button',{name:'Download original',exact:true}).or(row.getByRole('link',{name:'Download original',exact:true})).waitFor();
 await row.getByRole('button',{name:'Transcribe after saving',exact:true}).click();
 await row.locator('.capture-audio-actions').waitFor({state:'hidden'});
 assert.equal(await options.getAttribute('aria-expanded'),'false');
 assert.equal(await row.getAttribute('data-transcription-requested'),'');
 assert.equal(await audio.evaluate(el=>el===document.querySelector('.capture-audio-draft audio')),true);
 await page.setViewportSize({width:390,height:760});
 // The viewport changes before the resize handler moves the sidebar into its drawer.
 await page.locator('.shell[data-sidebar-mode="drawer"]').waitFor();
 const bounds=await row.boundingBox();
 assert.ok(bounds.x>=0&&bounds.x+bounds.width<=390);
 await row.getByRole('button',{name:'Remove audio',exact:true}).waitFor();
 assert.equal(await row.locator('.capture-audio-heading').innerText(),'Full transcript on save');
 const aligned=await row.evaluate(el=>{
  const top=selector=>el.querySelector(selector).getBoundingClientRect().top;
  return Math.abs(top('.capture-remove-audio')-top('.capture-audio-options'))<2;
 });
 assert.ok(bounds.height<86&&aligned,'the transcription label sits above one row of playback controls');
 await startHold();
 const cancel=panel.getByRole('button',{name:'Cancel recording',exact:true});
 const box=await cancel.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 assert.equal(await cancel.getAttribute('data-armed'),'');
 await page.mouse.up();
 await panel.waitFor({state:'hidden'});
 assert.equal(await row.count(),1,'release over the cross does not keep another clip');
 await mic.click();
 await panel.getByRole('button',{name:'Finish recording',exact:true}).waitFor();
 await cancel.click();
 await panel.waitFor({state:'hidden'});
 assert.equal(await row.count(),1,'cancel during recording leaves the earlier attachment');
 await row.getByRole('button',{name:'Remove audio',exact:true}).click();
 await row.waitFor({state:'detached'});
 assert.equal(await input.inputValue(),'Synthetic voice caption');
 assert.equal(calls.filter(call=>call.method==='POST'&&/assets|records|transcri/.test(call.endpoint)).length,0);
});
test('Notes streams time-local captions and replaces the retained preview with the saved transcript', async t => {
 const {page,context,calls,records,user}=await current(t,{count:0});
 const {randomUUID}=require('node:crypto');
 const first='Synthetic words live.',revised='Synthetic words live, updated as I speak.',final='Synthetic confirmed words.';
 let allowed=true, socket, streams=0, binaryFrames=0, admissions=0;
 let finish;const gate=new Promise(resolve=>{finish=resolve;});t.after(finish);
 await context.grantPermissions(['microphone']);
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true},identity_policy:'email-scoped-v1'},
  capabilities:{desktop_application:true,shared_workspace:true,voice:true,voice_jobs:true,voice_waveforms:true},
  voice:{live_captions:true},
 }}));
 await context.route('**/api/v1/privacy',route=>route.fulfill({json:{user_id:user.id,voice_transcription:allowed}}));
 await context.route('**/api/v1/assets/*/waveform',route=>route.fulfill({json:{
  waveform:{schema_version:1,status:'complete',duration_seconds:1,start_seconds:0,end_seconds:1,peaks:[.08,.19,.42,.64,.46,.32,.55,.4,.18,.1],rms:[]},
 }}));
 await page.routeWebSocket(/\/voice\/live/,ws=>{
  socket=ws;streams++;
  let started=false;
  ws.send(JSON.stringify({type:'ready'}));
  ws.onMessage(frame=>{
   if(typeof frame==='string')return;
   binaryFrames++;
   if(!started){started=true;ws.send(JSON.stringify({type:'caption',text:first}));}
  });
 });
 await context.route('**/api/v1/records/*/transcription',async route=>{
  const id=new URL(route.request().url()).pathname.split('/').at(-2);
  const saved=records.find(record=>record.id===id);
  admissions++;
  assert.equal(route.request().method(),'POST');
  assert.deepEqual(route.request().postDataJSON(),{expected_version:1,asset_ids:[saved.assets[0].id]});
  assert.equal(saved.meta.transcript,undefined,'partial text stays local until the final result');
  await gate;
  const job={id:randomUUID(),record_id:saved.id,status:'complete',asset_ids:[saved.assets[0].id]};
  saved.version=2;
  saved.meta.transcript={text:final,derived:true,original_asset_id:saved.assets[0].id};
  saved.voice_processing=job;
  await route.fulfill({status:202,json:{job,record:saved}});
 });
 await page.reload();
 await page.locator('[data-capture-rest]').click();
 await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
 const input=page.getByRole('textbox',{name:'New record',exact:true});
 await input.fill('Synthetic typed original.');
 const original=await input.innerText();
 const mic=page.getByRole('button',{name:'Record voice',exact:true});
 const bar=page.locator('.capture-recording-panel');
 await mic.scrollIntoViewIfNeeded();
 const start=await mic.boundingBox();
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
 await page.mouse.down();
 const live=page.getByRole('region',{name:'Live transcript',exact:true});
 await live.getByText(first,{exact:true}).waitFor();
 const before=await bar.boundingBox();
 socket.send(JSON.stringify({type:'caption',text:revised}));
 await live.getByText(revised,{exact:true}).waitFor();
 if(process.env.TORMIE_LIVE_EVIDENCE)await page.locator('#captureForm').screenshot({path:process.env.TORMIE_LIVE_EVIDENCE+'/transcript-live.png'});
 assert.equal((await bar.boundingBox()).y,before.y,'the words do not shift the microphone dock');
 await page.mouse.up();
 const draft=page.locator('.capture-audio-draft');
 const words=draft.getByText(revised,{exact:true});
 await words.waitFor();
 assert.ok((await words.boundingBox()).y<(await draft.locator('.voice-player').boundingBox()).y);
 assert.equal(await input.innerText(),original);
 await page.getByRole('button',{name:'Save',exact:true}).click();
 const notes=page.getByRole('region',{name:'Saved notes'});
 const card=notes.locator('[data-record]').filter({hasText:'Synthetic typed original.'});
 await card.getByText(revised,{exact:true}).waitFor();
 finish();
 await card.getByText(final,{exact:true}).waitFor();
 if(process.env.TORMIE_LIVE_EVIDENCE){
  await card.locator('[data-waveform=complete]').waitFor();
  await card.screenshot({path:process.env.TORMIE_LIVE_EVIDENCE+'/transcript-saved.png'});
 }
 assert.equal(await card.getByText(revised,{exact:true}).count(),0);
 assert.ok((await card.getByText(final,{exact:true}).boundingBox()).y<(await card.locator('.voice-player').boundingBox()).y);
 assert.equal(records[0].text.trim(),'Synthetic typed original.');
 assert.equal(admissions,1);
 assert.equal(streams,1);
 assert.ok(binaryFrames>0);
 assert.equal(calls.filter(call=>/feedback$/.test(call.endpoint)).length,0);

 await page.locator('[data-capture-rest]').click();
 await mic.click();
 await live.getByText(first,{exact:true}).waitFor();
 await bar.getByRole('button',{name:'Cancel recording',exact:true}).click();
 await bar.waitFor({state:'hidden'});
 assert.equal(await draft.count(),0);
 assert.equal(await live.isVisible(),false);
 assert.equal(streams,2);
 assert.equal(admissions,1);

 allowed=false;
 await mic.click();
 await live.getByText('Enable transcription in Settings → Privacy.',{exact:true}).waitFor();
 await bar.locator('[data-recording-clock]').filter({hasText:/^0:0[1-9]$/}).waitFor();
 await bar.getByRole('button',{name:'Finish recording',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] [data-record]:not([data-local-pending]) .voice-player').length===2);
 assert.equal(records.length,2);
 assert.equal(records[0].meta.transcript,undefined);
 assert.equal(streams,2);
 assert.equal(admissions,1);
});

test('a voice note plays offline and keeps playing when Notes sees the account copy first',async t=>{
 const {page,context,records,calls,user}=await current(t,{count:0});
 await context.grantPermissions(['microphone']);
 let releaseUpload,releaseResponse;
 const uploadGate=new Promise(resolve=>{releaseUpload=resolve;});
 const responseGate=new Promise(resolve=>{releaseResponse=resolve;});
 t.after(()=>{releaseUpload();releaseResponse();});
 await context.route('**/api/v1/assets',async route=>{
  if(route.request().method()==='POST')await uploadGate;
  await route.fallback().catch(()=>{});
 });
 await context.route('**/api/v1/records',async route=>{
  if(route.request().method()!=='POST')return route.fallback();
  const body=route.request().postDataJSON();
  const record={...body,user_id:user.id,version:1,created_at:new Date().toISOString()};
  records.push(record);
  await responseGate;
  await route.fulfill({json:{record}}).catch(()=>{});
 });
 await page.locator('[data-capture-rest]').click();
 await page.locator('[data-capture-ready]').waitFor();
 await context.setOffline(true);
 await page.getByRole('button',{name:'Record voice',exact:true}).click();
 await page.locator('[data-recording-clock]').filter({hasText:/^0:0[1-9]$/}).waitFor();
 await page.getByRole('button',{name:'Finish recording',exact:true}).focus();
 await page.keyboard.press('Escape');
 const draft=page.locator('#captureForm .capture-media-originals');
 await draft.getByRole('button',{name:'Play original audio',exact:true}).waitFor();
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic.bin',mimeType:'application/octet-stream',buffer:Buffer.from([1])});
 await draft.getByText('Synthetic.bin',{exact:true}).waitFor();
 await page.locator('[data-capture-save]').click();
 const feed=page.getByRole('region',{name:'Saved notes'});
 const card=feed.locator('[data-local-pending]');
 const play=card.getByRole('button',{name:'Play original audio',exact:true});
 await play.waitFor();
 const id=await card.getAttribute('data-record');
 assert.equal(records.length,0);
 const audio=await card.locator('audio').elementHandle();
 await audio.evaluate(el=>{el.loop=true;});
 await play.click();
 await page.waitForFunction(el=>!el.paused && el.currentTime>0,audio);
 assert.match(await audio.getAttribute('src'),/^blob:/);
 await context.setOffline(false);
 assert.equal(records.length,0);
 const accountPost=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/records',{timeout:6000});
 releaseUpload();
 await accountPost;
 // Notes refreshes in the background before this writer receives its response.
 const synced=feed.locator('[data-record="'+id+'"]:not([data-local-pending])');
 await synced.waitFor();
 assert.equal(await synced.locator('audio').evaluate((el,before)=>el===before&&!el.paused,audio),true);
 releaseResponse();
 await page.getByText('Saved to your account.',{exact:true}).waitFor();
 assert.equal(await synced.locator('audio').evaluate((el,before)=>el===before&&!el.paused,audio),true);
 assert.equal(records.filter(record=>record.id===id).length,1);
 assert.equal(calls.some(call=>call.endpoint.includes('transcri')),false);
});

test('file retention progress cannot turn one Save into a duplicate draft',async t=>{
 const {page,records}=await current(t,{count:0}),input=await sourceInput(page);await input.fill('Synthetic immediate attachment save');await page.evaluate(()=>{const original=File.prototype.arrayBuffer;File.prototype.arrayBuffer=async function(){await new Promise(resolve=>window.finishOriginalCopy=resolve);return original.call(this);};});await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,1,255])});await page.locator('[data-capture-save]').click();await page.evaluate(()=>finishOriginalCopy());await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');assert.equal(await page.locator('#captureForm textarea[aria-label="New record Markdown source"]').inputValue(),'');assert.equal(records.filter(record=>record.text==='Synthetic immediate attachment save').length,1);
});
test('two visible tabs keep independent durable capture drafts across a save and reload',async t=>{
 const {page,context}=await current(t,{count:1}),other=await context.newPage();await other.goto(page.url());
 const first=await sourceInput(page),second=await sourceInput(other);await first.fill('Synthetic first tab original');await second.fill('Synthetic newer second tab draft');
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved'));
 await other.reload();assert.equal(await (await sourceInput(other)).inputValue(),'Synthetic newer second tab draft');
});
test('a duplicated browser tab acquires its own composer before either tab saves',async t=>{
 const {page,context}=await current(t,{count:1});const first=await sourceInput(page);
 const [other]=await Promise.all([context.waitForEvent('page'),page.evaluate(()=>window.open(location.href,'_blank'))]);
 const second=await sourceInput(other);await first.fill('Synthetic original tab');await second.fill('Synthetic duplicated tab draft');
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved'));
 await other.reload();assert.equal(await (await sourceInput(other)).inputValue(),'Synthetic duplicated tab draft');
});
test('a closed tab draft recovers exact words and original bytes in a new tab',async t=>{
 const {page,context}=await current(t,{count:0,persistent:true});
 await (await sourceInput(page)).fill('  Synthetic closed-tab original 中文  ');
 const bytes=Buffer.from([0,255,1,13,10,128]);
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'closed-tab.bin',mimeType:'application/octet-stream',buffer:bytes});
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 const url=page.url();
 await page.close();
 const reopened=await context.newPage();
 await reopened.setViewportSize({width:320,height:640});
 await reopened.goto(url);
 const draft=await sourceInput(reopened);
 const panel=reopened.locator('.desktop-draft-panel');
 const recover=panel.getByRole('button',{name:'Recover this draft',exact:true});
 await draft.fill('Synthetic current draft');
 await reopened.evaluate(()=>{window.draftListBytes=0;window.checkDraftListBytes=true;const read=Blob.prototype.arrayBuffer;Blob.prototype.arrayBuffer=function(...args){if(window.checkDraftListBytes)window.draftListBytes+=this.size;return read.apply(this,args);};});
 await openOtherDrafts(reopened);
 await panel.getByRole('button',{name:'Find other drafts',exact:true}).click();
 await recover.waitFor();
 const listingBytes=await reopened.evaluate(()=>{window.checkDraftListBytes=false;return window.draftListBytes;});
 assert.equal(listingBytes,0);
 await recover.click();
 await panel.getByRole('status').filter({hasText:'Keep or save this draft before recovering another one.'}).waitFor();
 assert.equal(await draft.inputValue(),'Synthetic current draft');
 await draft.fill('');
 await openOtherDrafts(reopened);
 assert.equal(await recover.evaluate(button=>{button.click();return document.querySelector('[data-capture-ready]').inert;}),true);
 await reopened.getByText('Recovered copy on this device · not sent. The earlier draft is kept.',{exact:true}).waitFor();
 assert.equal(await (await sourceInput(reopened)).inputValue(),'  Synthetic closed-tab original 中文  ');
 await reopened.getByRole('button',{name:'Preview closed-tab.bin',exact:true}).click();
 const [download]=await Promise.all([reopened.waitForEvent('download'),reopened.getByRole('button',{name:'Download original',exact:true}).click()]);
 assert.deepEqual(await readFile(await download.path()),bytes);
});
test('a held upload leaves desktop Notes ready to save another original locally',async t=>{
 const {page,context,records}=await current(t,{count:0}),input=await sourceInput(page);
 let releaseUpload,observeUpload;
 const blocked=new Promise(resolve=>{releaseUpload=resolve;}),started=new Promise(resolve=>{observeUpload=resolve;});
 t.after(releaseUpload);
 await context.route('**/api/v1/records',async route=>{
  if(route.request().method()==='POST'&&route.request().postDataJSON().text==='Synthetic held note'){observeUpload();await blocked;}
  await route.fallback();
 });
 await page.getByText('A place for your first note.',{exact:true}).waitFor();
 let releaseList;
 const heldList=new Promise(resolve=>releaseList=resolve);
 t.after(releaseList);
 await context.route('**/api/v1/records?*',async route=>{await heldList;await route.fallback();});
 const save=page.locator('[data-capture-save]');
 await input.fill('Synthetic held note');await save.click();await started;
 await page.locator('[data-capture-rest]').click();
 assert.equal(await input.inputValue(),'');
 await input.fill('Synthetic next note');await save.click();
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="New record Markdown source"]').value==='');
 assert.equal(records.length,0);
 const localCards=page.locator('[data-desktop-feed] [data-local-pending]');
 await page.waitForFunction(()=>document.querySelectorAll('[data-desktop-feed] [data-local-pending]').length===2);
 const localIDs=await localCards.evaluateAll(cards=>cards.map(card=>card.dataset.record).sort());
 releaseUpload();
 await page.waitForFunction(()=>[...document.querySelectorAll('.record-body')].filter(node=>/Synthetic (held|next) note/.test(node.textContent)).length===2);
 await localCards.first().waitFor({state:'detached'});
 assert.deepEqual(await page.locator('[data-desktop-feed] [data-record]').evaluateAll(cards=>cards.map(card=>card.dataset.record).sort()),localIDs);
 releaseList();
 assert.deepEqual(records.map(record=>record.text).sort(),['Synthetic held note','Synthetic next note']);
 assert.deepEqual(records.map(record=>record.id).sort(),localIDs);
});
test('a visible offline capture resumes once on reconnect without another Save',async t=>{
 const {page,context,records}=await current(t,{count:1});const input=await sourceInput(page);let offline=true;await context.route('**/api/v1/records',route=>offline&&route.request().method()==='POST'?route.abort('internetdisconnected'):route.fallback());await context.setOffline(true);await input.fill('Synthetic queued while offline');await page.locator('[data-capture-save]').click();
 await page.waitForFunction(()=>document.querySelector('.desktop-pending-delivery')?.hidden===false);offline=false;await context.setOffline(false);
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.',{timeout:5000});
 assert.equal(records.filter(r=>r.text==='Synthetic queued while offline').length,1);
});
test('Agent refresh failures clear from the notes sync control when the connection returns',async t=>{
 const {page,context}=await current(t,{count:1});
 const status=page.locator('[data-desktop-status]');
 await context.route('**/api/v1/conversation-agents',route=>route.abort('internetdisconnected'));
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 const sync=page.locator('[data-note-sync]');
 await page.locator('[data-note-sync][data-stage="agents"][data-problem]').waitFor();
 assert.match(await sync.getAttribute('aria-label'),/Couldn’t refresh Agents.*Retry sync/);
 assert.equal(await status.textContent(),'');
 await context.unroute('**/api/v1/conversation-agents');
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.locator('[data-note-sync][data-stage="idle"]:not([data-problem])').waitFor();
 assert.equal(await sync.getAttribute('aria-label'),'Sync notes');
 assert.equal(await status.textContent(),'');
});
test('an expired common workspace returns to a usable sign-in form',async t=>{
 const {page,context}=await current(t,{count:1});await page.locator('[data-desktop-application]').waitFor();
 await context.route('**/api/v1/records?*',route=>route.fulfill({status:401,json:{error:{message:'Synthetic expired session'}}}));
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.locator('#authForm').waitFor({timeout:18000});await page.waitForTimeout(200);assert.equal(await page.locator('#authEmail').isVisible(),true);
});
test('a final composing input is committed before saving or recovering Chinese text',async t=>{
 const {page,records}=await current(t,{count:1});const input=await sourceInput(page);
 await input.evaluate(node=>{node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));node.value='  最终的中文原文  ';node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true}));node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'原文'}));});
 await page.locator('[data-capture-save]').click();await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records.filter(record=>record.text==='  最终的中文原文  ').length,1);
});
test('inline editing shares live Markdown and keeps the exact document through mode changes',async t=>{
 const {page,records,calls}=await current(t,{count:1});
 const original='## Imported **中文**\n\n- one\n- two';
 records[0].text=original;
 await page.reload();
 const card=page.locator('[data-record]');
 await card.locator('.record-body').dblclick();
 const live=card.getByRole('textbox',{name:'Edit note',exact:true});
 await live.locator('h2').waitFor({timeout:5000});
 assert.match(await live.locator('h2').innerText(),/Imported/);
 // The preview can render before the stored draft finishes restoring.
 await live.and(page.locator('[contenteditable="true"]')).waitFor();
 const source=card.getByRole('button',{name:'Markdown source',exact:true});
 const save=card.getByRole('button',{name:'Save changes',exact:true});
 assert.equal(await save.isEnabled(),true);
 await source.click();
 const raw=card.getByRole('textbox',{name:'Edit note Markdown source',exact:true});
 assert.equal(await raw.inputValue(),original);
 await source.click();
 await live.locator('h2').waitFor();
 await source.click();
 assert.equal(await raw.inputValue(),original);
 await save.click();
 await raw.waitFor({state:'detached'});
 assert.equal(calls.filter(call=>call.method==='PATCH').length,0);
 assert.equal(records[0].text,original);
 await card.locator('.record-body').dblclick();
 await live.locator('h2').waitFor();
 await source.click();
 const draft=original+'\n\nAdded **text** here';
 await raw.fill(draft);
 await source.click();
 await live.locator('strong').last().waitFor();
 await source.click();
 assert.equal(await raw.inputValue(),draft);
 await source.click();
 await live.evaluate(editor=>{
  const text=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT);
  let tail;
  while(text.nextNode()){
   if(text.currentNode.data.endsWith(' here'))tail=text.currentNode;
  }
  if(!tail)throw new Error('Could not locate the final paragraph’s text');
  editor.focus();
  window.getSelection().collapse(tail,tail.length);
 });
 await page.keyboard.type(' updated');
 await save.click();
 await card.locator('.record-body').waitFor();
 assert.equal(records[0].version,2);
 assert.equal(records[0].text,draft+' updated');
});

test('an inexact live projection keeps historical Markdown editable in source',async t=>{
 const {page,records,calls}=await current(t,{count:1});
 const original='First\n\n1) one\n4) two  \n\n\nLast';
 records[0].text=original;
 await page.reload();
 const card=page.locator('[data-record]');
 await card.locator('.record-body').dblclick();
 const raw=await editSource(card);
 const source=card.getByRole('button',{name:'Markdown source',exact:true});
 assert.equal(await source.isDisabled(),true);
 assert.equal(await raw.inputValue(),original);
 assert.equal(calls.filter(call=>call.method==='PATCH').length,0);
 await raw.fill(original+' updated');
 await card.getByRole('button',{name:'Save changes',exact:true}).click();
 await raw.waitFor({state:'detached'});
 assert.equal(records[0].text,original+' updated');
});

test('recovering an old listing asks for a new selection when the saved draft changed', async t => {
 const { page } = await current(t, { count: 0 });
 const editor = await sourceInput(page);
 await page.evaluate(async () => {
  const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
  const { user } = await (await fetch('/api/v1/auth/session')).json();
  const drafts = new WorkspaceDrafts({ getIdentity: () => ({ origin: location.origin, userId: user.id, generation: 1 }) });
  const source = 'desktop-capture-v1:' + crypto.randomUUID();
  window.replaceListedDraft = text => drafts.save(source, { text, key: crypto.randomUUID(), updatedAt: new Date().toISOString() });
  await replaceListedDraft('Synthetic listed wording');
 });
 await openOtherDrafts(page);
 const panel = page.locator('.desktop-draft-panel');
 const find = panel.getByRole('button', { name: 'Find other drafts', exact: true });
 await find.click();
 const recover = panel.getByRole('button', { name: 'Recover this draft', exact: true });
 await recover.waitFor();
 await page.evaluate(() => replaceListedDraft('Synthetic newer checkpoint'));
 await recover.click();
 await panel.getByText('This draft changed. Find other drafts again.', { exact: true }).waitFor();
 assert.equal(await page.locator('#captureForm textarea[aria-label="New record Markdown source"]').inputValue(), '');
 await find.click();
 await panel.getByText(/Synthetic newer checkpoint/).waitFor();
 await recover.click();
 await page.getByText('Recovered copy on this device · not sent. The earlier draft is kept.', { exact: true }).waitFor();
 assert.equal(await (await sourceInput(page)).inputValue(), 'Synthetic newer checkpoint');
});

test('other drafts find an original that was checkpointed before any text existed', async t => {
 const { page, context } = await current(t, { count: 0, persistent: true });
 await sourceInput(page);
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'media-only.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,255,7])});
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 const url=page.url();await page.close();
 const reopened=await context.newPage();await reopened.goto(url);await sourceInput(reopened);
 await openOtherDrafts(reopened);
 const panel = reopened.locator('.desktop-draft-panel');
 await panel.getByRole('button', { name: 'Find other drafts', exact: true }).click();
 await panel.getByText(/Original files · 1 file/).waitFor();
 await panel.getByRole('button', { name: 'Recover this draft', exact: true }).click();
 await reopened.getByText('Recovered copy on this device · not sent. The earlier draft is kept.', { exact: true }).waitFor();
 await reopened.getByText('media-only.bin', { exact: false }).first().waitFor();
 assert.equal(await (await sourceInput(reopened)).inputValue(), '');
});

test('recovering an unchanged pending save reuses the original identity and consumes the copied draft', async t => {
 const { page, records } = await current(t, { count: 0 });
 const input = await sourceInput(page);
 const text = 'Synthetic earlier pending submission';
 const recordID = await page.evaluate(async text => {
  const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
  const { user } = await (await fetch('/api/v1/auth/session')).json();
  const store = new WorkspaceDrafts({ getIdentity: () => ({ origin: location.origin, userId: user.id, generation: 1 }) });
  const id = crypto.randomUUID();
  await store.save('desktop-capture-v1:' + crypto.randomUUID(), { key: crypto.randomUUID(), text, revision: 73,
   submission: { body: { id, text, meta: { source: 'web' } }, key: crypto.randomUUID(), media: [], targetRevision: 73 },
  });
  return id;
 }, text);
 await openOtherDrafts(page);
 const panel = page.locator('.desktop-draft-panel');
 await panel.getByRole('button', { name: 'Find other drafts', exact: true }).click();
 await panel.getByRole('button', { name: 'Recover this draft', exact: true }).click();
 await page.getByText('Recovered copy on this device · not sent. The earlier draft is kept.', { exact: true }).waitFor();
 assert.equal(await input.inputValue(), text);
 await page.getByRole('button', { name: 'Save', exact: true }).click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records.find(note => note.text === text).id, recordID);
 assert.equal(await (await sourceInput(page)).inputValue(), '');
});

test('retrying a recovered save keeps the caption and any original added after that save', async t => {
 const { page, records } = await current(t, { count: 0 });
 await sourceInput(page);
 const text = 'Synthetic caption for recovered originals';
 const recordID = await page.evaluate(async text => {
  const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
  const { user } = await (await fetch('/api/v1/auth/session')).json();
  const store = new WorkspaceDrafts({ getIdentity: () => ({ origin: location.origin, userId: user.id, generation: 1 }) });
  const key = 'desktop-capture-v1:' + crypto.randomUUID(), id = crypto.randomUUID();
  const file = (filename, octet) => ({ id: crypto.randomUUID(), key: crypto.randomUUID(), transcriptionKey: crypto.randomUUID(),
   filename, mime: 'application/octet-stream', blob: new Blob([Uint8Array.of(octet)], { type: 'application/octet-stream' }),
  });
  const earlier = file('submitted.bin', 7), later = file('added-later.bin', 42);
  await store.save(key, { key: crypto.randomUUID(), text, revision: 73,
   submission: { body: { id, text, meta: { source: 'web' } }, key: crypto.randomUUID(), media: [earlier], targetRevision: 73 },
  });
  await store.save(key + ':media', { version: 1, key: crypto.randomUUID(), attachments: [earlier, later] });
  return id;
 }, text);
 await openOtherDrafts(page);
 const panel = page.locator('.desktop-draft-panel');
 await panel.getByRole('button', { name: 'Find other drafts', exact: true }).click();
 await panel.getByRole('button', { name: 'Recover this draft', exact: true }).click();
 await page.getByText('Recovered copy on this device · not sent. The earlier draft is kept.', { exact: true }).waitFor();
 await page.getByRole('button', { name: 'Save', exact: true }).click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records.find(note => note.text === text).id, recordID);
 assert.equal(records.find(note => note.id === recordID).assets.length, 1);
 assert.equal(await (await sourceInput(page)).inputValue(), text);
 const media = page.locator('[data-capture-media]');
 assert.equal(await media.getByText('submitted.bin', { exact: false }).count(), 0);
 await media.getByText('added-later.bin', { exact: false }).first().waitFor();
 const retained = await page.evaluate(async () => {
  const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
  const { user } = await (await fetch('/api/v1/auth/session')).json();
  const store = new WorkspaceDrafts({ getIdentity: () => ({ origin: location.origin, userId: user.id, generation: 1 }) });
  const { attachments } = await store.read('desktop-capture-v1:' + sessionStorage.getItem('tormie.desktop.composer') + ':media');
  return Promise.all(attachments.map(async item => ({ name: item.filename, bytes: [...new Uint8Array(await item.blob.arrayBuffer())] })));
 });
 assert.deepEqual(retained, [{ name: 'added-later.bin', bytes: [42] }]);
});

test('attachment save checkpoints the consumed caption before retiring the saved original', async t => {
 const { page, records } = await current(t, { count: 0 });
 const input = await sourceInput(page);
 await page.evaluate(() => {
  window.captureCheckpoints = [];
  const key = 'desktop-capture-v1:' + sessionStorage.getItem('tormie.desktop.composer');
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, storageKey) {
   const request = put.apply(this, arguments);
   const name = typeof storageKey === 'string' ? JSON.parse(storageKey)[3] : null;
   const checkpoint = name === key && value.submission && value.text === '' ? 'caption-consumed'
    : name === key + ':media' && value.attachments.length === 0 ? 'original-retired' : null;
   if (checkpoint) this.transaction.addEventListener('complete', () => captureCheckpoints.push(checkpoint), { once: true });
   return request;
  };
 });
 const text = 'Synthetic safely retired caption';
 await input.fill(text);
 await page.getByLabel('Choose original files', { exact: true }).setInputFiles({name:'retire.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,255,7])});
 await page.getByText('Draft kept on this device · not sent.', { exact: true }).waitFor();
 await page.getByRole('button', { name: 'Save', exact: true }).click();
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved to your account.');
 assert.equal(records.find(note => note.text === text).assets.length, 1);
 assert.deepEqual(await page.evaluate(() => captureCheckpoints), ['caption-consumed', 'original-retired']);
});

test('common note actions keep pin and related available and retain exact editing',async t=>{
 const {page,records}=await current(t,{count:3});await page.locator('[data-desktop-application]').waitFor({timeout:5000});
 const card=page.locator('[data-record="'+records[0].id+'"]');await card.locator('[data-desktop-menu]').click();
 assert.equal(await page.getByRole('menuitem',{name:'Pin',exact:true}).isEnabled(),true);
 assert.equal(await page.getByRole('menuitem',{name:'Related notes',exact:true}).isEnabled(),true);
 await page.getByRole('menuitem',{name:'Edit',exact:true}).click();const edit=await editSource(card);await edit.waitFor();
 await edit.fill('  Synthetic exact common edit\n\n#Ideas  ');await edit.press('Meta+Enter');
 await page.waitForFunction(id=>document.querySelector('[data-record="'+id+'"] .record-body')?.textContent.includes('Synthetic exact common edit'),records[0].id);
 assert.equal(records[0].text,'  Synthetic exact common edit\n\n#Ideas  ');assert.equal(records[0].version,2);
});

test('related notes stays beside the feed, rejects a stale seed response and opens the exact returned version', async t => {
 const { page, context, records, calls } = await current(t, { count: 3 });
 const [first, second, candidate] = records;
 const snapshot = { ...candidate, version: 1, text: '保存的支付审批旧版本。' };
 candidate.version = 2; candidate.text = '最新改为一份不同的决定。';
 await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { providers: { email: true } },
  capabilities: { desktop_application: true, shared_workspace: true, related_note_sources: true, exact_record_versions: true, record_version_pages: true },
 } }));
 const endpoint = record => '**/api/v1/records/' + record.id + '/related?*';
 let release, started, finished;
 const latching = new Promise(resolve => { release = resolve; });
 const firstStarted = new Promise(resolve => { started = resolve; });
 t.after(release);
 const firstResponse = new Promise(resolve => { finished = resolve; });
 await context.route(endpoint(first), async route => {
   started(); await latching;
   await route.fulfill({ json: { items: [{ ref: { record_id: candidate.id, version: 1, coordinate: 'original_text' }, preview: 'Retired first seed result' }] } }).catch(() => {});
   finished();
 });
 let exactQuery;
 await context.route(endpoint(second), route => {
  exactQuery = Object.fromEntries(new URL(route.request().url()).searchParams);
  return route.fulfill({ json: { items: [{ ref: { record_id: candidate.id, version: 1, coordinate: 'original_text' },
   captured_at: '2026-02-01T05:00:00Z', preview: snapshot.text, matched_terms: ['审批', '支付'],
  }] } });
 });
 await context.route('**/api/v1/records/' + candidate.id + '/versions', route => route.fulfill({ json: {
  record: candidate, current_version: 2, versions: [2, 1], next_before_version: null,
 } }));
 await context.route('**/api/v1/records/' + candidate.id + '/versions/1', route => route.fulfill({ json: { record: snapshot, current: { version: 2 } } }));
 await page.reload();
 const feed = page.getByRole('region', { name: 'Saved notes' });
 const relatedAction = async note => {
  await feed.locator('[data-record="' + note.id + '"] [data-desktop-menu]').click();
  await page.getByRole('menuitem', { name: 'Related notes', exact: true }).click();
 };
 await relatedAction(first); await firstStarted;
 const pane = page.getByRole('dialog', { name: 'Related notes', exact: true });
 await pane.getByRole('status').filter({ hasText: 'Looking for related notes' }).waitFor();
 assert.equal(await feed.isVisible(), true);
 await relatedAction(second);
 const old = pane.getByRole('button', { name: /保存的支付审批旧版本/ });
 await old.waitFor();
 assert.deepEqual(exactQuery, { version: String(second.version), coordinate: 'original_text' });
 release(); await firstResponse;
 assert.equal(await pane.getByText('Retired first seed result').count(), 0);
 await old.click();
 await page.getByRole('heading', { name: 'Original and versions', exact: true }).waitFor();
 assert.equal(await page.getByRole('combobox', { name: 'Saved version' }).inputValue(), '1');
 assert.equal(await page.locator('[data-record-text]').textContent(), snapshot.text);
 assert.equal(calls.some(call => call.endpoint === '/messages' && call.method === 'POST'), false);
});

test('related notes fallback resolves the current feed after a delayed service failure', async t => {
 const { page, context, records } = await current(t, { count: 2 });
 const [seed, candidate] = records;
 seed.text = '支付审批需要核对。'; candidate.text = '支付出现新情况。';
 await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { providers: { email: true } },
  capabilities: { desktop_application: true, shared_workspace: true, related_note_sources: true },
 } }));
 let began, release, requests = 0;
 const pending = new Promise(resolve => { release = resolve; });
 const started = new Promise(resolve => { began = resolve; });
 t.after(release);
 await context.route('**/api/v1/records/' + seed.id + '/related?*', async route => {
  if (++requests === 2) { began(); await pending; }
  await route.fulfill({ status: 503, json: { error: { message: 'Synthetic offline.' } } }).catch(() => {});
 });
 await page.reload();
 const feed = page.getByRole('region', { name: 'Saved notes' });
 const open = async () => {
  await feed.locator('[data-record="' + seed.id + '"] [data-desktop-menu]').click();
  await page.getByRole('menuitem', { name: 'Related notes', exact: true }).click();
 };
 await open();
 const pane = page.getByRole('dialog', { name: 'Related notes', exact: true });
 await pane.getByText('From loaded notes', { exact: true }).waitFor();
 await pane.getByRole('button', { name: /支付出现新情况/ }).waitFor();
 await pane.getByRole('button', { name: 'Back to note', exact: true }).click();
 await open(); await started;
 records.splice(records.indexOf(candidate), 1);
 await page.evaluate(() => window.dispatchEvent(new Event('online')));
 await feed.locator('[data-record="' + candidate.id + '"]').waitFor({ state: 'detached' });
 release();
 await pane.getByText('No related notes in the loaded view.', { exact: true }).waitFor();
 assert.equal(await pane.getByText(candidate.text, { exact: true }).count(), 0);
});
test('a late edit receipt keeps newer typing ready to save as the next version',async t=>{
 const {page,context,records,calls}=await current(t,{count:1});
 const note=records[0],card=page.locator('[data-record="'+note.id+'"]');
 let release,started;
 const hold=new Promise(resolve=>release=resolve),request=new Promise(resolve=>started=resolve);
 t.after(release);
 await context.route('**/api/v1/records/'+note.id,async route=>{
  if(route.request().method()==='PATCH'&&route.request().postDataJSON().text==='Synthetic edit one'){
   started();await hold;
  }
  await route.fallback();
 });
 await card.locator('.record-body').dblclick();
 const input=await editSource(card);
 const save=card.getByRole('button',{name:'Save changes',exact:true});
 await input.fill('Synthetic edit one');
 await save.click();
 await request;
 await input.fill('Synthetic edit two 中文');
 release();
 await page.waitForFunction(()=>document.querySelector('[data-inline-save]:not(:disabled)'));
 assert.equal(await input.inputValue(),'Synthetic edit two 中文');
 await save.click();
 await card.locator('.record-body').getByText('Synthetic edit two 中文',{exact:true}).waitFor();
 assert.deepEqual(calls.filter(call=>call.method==='PATCH').map(call=>call.body.expected_version),[1,2]);
});
test('the Notes feed leaves an unavailable edit in Drafts across reload',async t=>{
 const {page,context,records,user}=await current(t,{count:1});
 const id=records[0].id,card=page.locator('[data-record="'+id+'"]'),text='  Synthetic unsent edit 中文  ';
 await card.locator('.record-body').dblclick();
 await (await editSource(card)).fill(text);
 await page.waitForFunction(async ({id,user})=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id,generation:1})});
  return (await drafts.read('account-record-edit:'+id))?.text==='  Synthetic unsent edit 中文  ';
 },{id,user});
 records.splice(0);
 await context.route('**/api/v1/records/'+id,route=>route.fulfill({status:404,json:{error:{message:'Synthetic original unavailable.'}}}));
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await card.waitFor({state:'detached'});
 assert.equal(await page.locator('[data-desktop-feed] [data-edit-recovery]').count(),0);
 await page.reload();
 await openOtherDrafts(page);
 const drafts=page.locator('[data-inline-edit-drafts]');
 await drafts.getByRole('button',{name:'Resume edit',exact:true}).click();
 const edit=await editSource(drafts);
 await edit.waitFor();
 assert.equal(await edit.inputValue(),text);
 assert.equal(await drafts.getByRole('button',{name:'Save changes',exact:true}).isDisabled(),true);
 assert.equal(await drafts.getByRole('button',{name:'Download edit',exact:true}).isEnabled(),true);
});
test('a superseded draft lookup cannot take focus from a second off-page edit',async t=>{
 const {page,records,user}=await current(t,{count:52});
 const older=records.slice(50).map(({id,version})=>({id,version}));
 await page.evaluate(async ({older,user})=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id,generation:1})});
  for(const [index,note] of older.entries())await drafts.save('account-record-edit:'+note.id,{
   text:'Synthetic retained '+index,expectedVersion:note.version,key:crypto.randomUUID(),
  });
 },{older,user});
 let release,started;
 const held=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(release);
 await page.route('**/api/v1/records/'+older[0].id,async route=>{
  started();
  await held;
  await route.fallback().catch(()=>{});
 });
 await page.reload();
 await openOtherDrafts(page);
 const first=page.locator('[data-edit-draft="'+older[0].id+'"]');
 const second=page.locator('[data-edit-draft="'+older[1].id+'"]');
 await first.getByRole('button',{name:'Resume edit',exact:true}).click();
 await requested;
 await second.getByRole('button',{name:'Resume edit',exact:true}).click();
 const edit=await editSource(second);
 await edit.fill('Synthetic latest off-page edit 中文');
 release();
 await first.getByRole('button',{name:'Resume edit',exact:true}).waitFor();
 assert.equal(await edit.evaluate(node=>document.activeElement===node),true);
 assert.equal(await edit.inputValue(),'Synthetic latest off-page edit 中文');
 await second.getByRole('button',{name:'Save changes',exact:true}).click();
 await edit.waitFor({state:'detached'});
 assert.equal(records[51].text,'Synthetic latest off-page edit 中文');
});
test('the common application resumes the previous Web outbox without losing its recovery entrance',async t=>{
 const {page,user,records}=await current(t,{count:0});await sourceInput(page);await page.evaluate(async user=>{const {Outbox}=await import('/outbox.mjs');const id=crypto.randomUUID();await new Outbox().enqueue(user.id,{id,key:crypto.randomUUID(),kind:'record',body:{id,text:'Synthetic legacy queued original',kind:'text'}});},user);await page.reload();await page.waitForFunction(()=>[...document.querySelectorAll('.record-body')].some(node=>node.textContent.includes('Synthetic legacy queued original')));assert.equal(records.filter(record=>record.text==='Synthetic legacy queued original').length,1);await page.locator('.desktop-more > summary').click();await page.locator('[data-desktop-route="recovery"]').click();await page.getByRole('heading',{name:'Data on this device',exact:true}).waitFor();
});
test('receiving intent survives roster refresh and delayed recipient recovery',async t=>{
 const {page}=await current(t,{count:0});await sourceInput(page);await page.evaluate(async()=>{const {createDesktopCapture}=await import('/desktop-capture-controller.mjs'),{createCapturePreferences}=await import('/capture-preferences.mjs'),{WorkspaceDrafts}=await import('/workspace-drafts.mjs');const identity={origin:location.origin,userId:crypto.randomUUID(),generation:1},drafts=new WorkspaceDrafts({getIdentity:()=>identity});const root=document.createElement('section');root.id='rules-fixture';root.style='position:fixed;inset:20px;background:white;z-index:10000';document.body.append(root);window.ruleSaves=[];window.ruleAgents=[{id:'tormie',name:'Tormie',enabled:true}];window.rulePreferences=createCapturePreferences({drafts,getIdentity:()=>identity,receivingRules:true});await rulePreferences.save('rules');window.rulesCapture=createDesktopCapture({root,capturePreferences:rulePreferences,host:{source:'macos',drafts,getIdentity:()=>identity,request:async()=>({}),receivingRules:true,captureSubmit:async frozen=>{ruleSaves.push(frozen);return {record:{...frozen.body,version:1}};}}});await rulesCapture.ready;rulesCapture.setAgents(ruleAgents);});
 const root=page.locator('#rules-fixture');
 await root.getByRole('textbox',{name:/^New record( Markdown source)?$/}).fill('Synthetic rule-routed original');await page.evaluate(()=>rulesCapture.setAgents(ruleAgents));assert.equal(await root.getByRole('combobox').count(),0);await root.locator('[data-capture-save]').click();await page.waitForFunction(()=>ruleSaves.length===1);assert.equal(await page.evaluate(()=>ruleSaves[0].intent.reception),'rules');await page.evaluate(()=>rulesCapture.dispose());
});
test('writing begun during late application loading keeps its mounted editor',async t=>{
 const {page,context}=await workspace(t,{count:0});let releaseConfig,releaseEntry,entryArrived;const configGate=new Promise(resolve=>releaseConfig=resolve),entryGate=new Promise(resolve=>releaseEntry=resolve),entryReady=new Promise(resolve=>entryArrived=resolve);t.after(()=>{releaseConfig();releaseEntry();});
 await context.route('**/api/v1/config',async route=>{await configGate;await route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:false}}});});await context.route('**/browser-desktop-entry.mjs',async route=>{const response=await route.fetch();entryArrived();await entryGate;await route.fulfill({response});});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#captureInput').waitFor();releaseConfig();await entryReady;await page.locator('#captureInput').evaluate(node=>window.retainedLateEditor=node);await page.locator('#captureInput').fill('  Synthetic writing begun during module loading 中文  ');releaseEntry();await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>retainedLateEditor===document.querySelector('#captureInput')),true);assert.equal(await page.locator('#captureInput').inputValue(),'  Synthetic writing begun during module loading 中文  ');assert.equal(await page.locator('[data-desktop-application]').count(),0);
});

test('AI previews handle truncated citations, table cell boundaries and bounded local output',async t=>{
 const {page,context,records}=await current(t,{count:3}),id=records[0].id;
 const rows=[{run_id:'cut',text:'Before [saved note](#tormie-source/'+id.slice(0,8),truncated:true},{run_id:'table',text:'| First | Second |\n|---|---|\n| walk | then rest |'},{run_id:'local',text:'Local result '.repeat(2000),scope:'local'}].map((row,index)=>({record_id:records[index].id,version:1,status:'complete',...row}));
 rows.push({...rows[0],run_id:'earlier',text:'Superseded result'});
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:rows}}));await page.reload();
 await showAgentReplies(page);
 const cut=page.locator('[data-desktop-work="cut"] .note-work-excerpt');await cut.waitFor();assert.equal(await cut.innerText(),'Before saved note…');
 assert.equal(await page.locator('[data-desktop-work="earlier"]').count(),0);
 assert.equal(await page.locator('[data-desktop-work="table"] .note-work-excerpt').innerText(),'First Second walk then rest');
 const local=await page.locator('[data-desktop-work="local"] .note-work-excerpt').innerText();assert.ok(local.length<=401&&local.endsWith('…'));
});

test('double-clicking rendered code edits the exact note while capture and explicit save stay independent',async t=>{
 const {page,records,calls}=await current(t,{count:1});
 const note=records[0],original='Synthetic paragraph with `inline code`.\n\n```text\nSynthetic code block\n```';
 note.text=original;
 await page.reload();
 const capture=await sourceInput(page);
 await capture.fill('Synthetic separate capture draft');
 const card=page.locator('[data-record="'+note.id+'"]');
 for(const selector of ['p code','pre code']){
  await card.locator(selector).click();
  assert.equal(await card.getByRole('textbox',{name:'Edit note',exact:true}).count(),0);
  await card.locator(selector).dblclick();
  const edit=await editSource(card);
  await edit.waitFor();
  assert.equal(await edit.inputValue(),original);
  await edit.fill(original+'\nSynthetic cancelled edit');
  await edit.press('Escape');
  await card.locator('.record-body').locator(selector).waitFor();
  assert.equal(note.text,original);
  assert.equal(note.version,1);
 }
 // The shared route owns this gesture inside the Mac host as well. Its legacy
 // document handler must not create a second, invisible local editor.
 await page.evaluate(()=>{window.unhandledNoteDoubleClicks=0;document.addEventListener('dblclick',()=>window.unhandledNoteDoubleClicks++);});
 await card.locator('pre code').dblclick();
 const edit=await editSource(card);
 await edit.waitFor();
 assert.equal(await page.evaluate(()=>window.unhandledNoteDoubleClicks),0);
 const changed=original+'\nSynthetic saved edit 中文';
 await edit.fill(changed);
 await edit.press('Meta+Enter');
 await card.locator('.record-body').waitFor();
 assert.equal(note.text,changed);
 assert.equal(note.version,2);
 assert.equal(calls.filter(call=>call.method==='PATCH'&&call.endpoint==='/records/'+note.id).length,1);
 assert.equal(await capture.inputValue(),'Synthetic separate capture draft');
});

test('the sidebar Notes item returns from a tag filter to every note',async t=>{
 const {page,records}=await current(t,{count:12});
 records[0].text+=' #Synthetic';records[0].tags=['#Synthetic'];
 records[1].text+=' #Synthetic';records[1].tags=['#Synthetic'];
 await page.reload();
 const chip=page.locator('[data-record-tag]').first();
 await chip.waitFor();
 await chip.click();
 await page.locator('[data-note-scope]').filter({hasText:'Notes tagged #Synthetic'}).waitFor({state:'attached'});
 await page.waitForFunction(count=>document.querySelectorAll('.records-list [data-record]').length===count,2);
 assert.equal(await page.locator('[data-note-filter-status]').isVisible(),true);
 await page.locator('#sidebar-nav-records').click();
 await page.locator('[data-note-filter-status]').waitFor({state:'hidden'});
 await page.waitForFunction(count=>document.querySelectorAll('.records-list [data-record]').length===count,12);
 assert.equal(await page.locator('[data-note-scope]').textContent(),'');
});

test('a slow search keeps the notes already on screen until its results arrive',async t=>{
 const {page}=await current(t,{count:12});
 let release,started;
 const pending=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(()=>release());
 await page.route('**/api/v1/records?*',async route=>{
  if(new URL(route.request().url()).searchParams.get('q')){started();await pending;}
  await route.fallback().catch(()=>{});
 });
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('Synthetic imported note 3');
 await requested;
 const list=page.locator('.records-list');
 await page.locator('.records-list[data-pending-scope]').waitFor();
 assert.equal(await list.locator('[data-record]').count(),12);
 assert.equal(await list.locator('[data-record]').first().isVisible(),true);
 assert.equal(await list.evaluate(node=>getComputedStyle(node).opacity),'0.5');
 assert.equal(await list.evaluate(node=>node.inert),true);
 assert.equal(await search.evaluate(node=>document.activeElement===node),true);
 release();
 await page.waitForFunction(()=>!document.querySelector('.records-list').hasAttribute('data-pending-scope'));
 assert.ok(await list.locator('[data-record]').count()<12);
 assert.equal(await list.evaluate(node=>node.inert),false);
});

test('a Notes search marks its matches without rewriting the cards it reads',async t=>{
 const {page,records}=await current(t,{count:6});
 records[0].text='Synthetic layout note about 设计 and spacing.';
 records[1].text='Another 设计 mention in a second note.';
 await page.reload();
 await page.waitForFunction(()=>document.querySelectorAll('.records-list [data-record]').length===6);
 if(!await page.evaluate(()=>!!(globalThis.CSS?.highlights&&globalThis.Highlight)))return t.skip('This engine has no CSS Custom Highlight API.');
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('设计');
 await page.waitForFunction(()=>document.querySelectorAll('.records-list [data-record]').length===2);
 const marked=await page.evaluate(()=>{
  const highlight=CSS.highlights.get('tormie-notes-search');
  return {size:highlight?.size??0,texts:[...(highlight??[])].map(range=>range.toString()),marks:document.querySelectorAll('.records-list mark').length,bodies:[...document.querySelectorAll('.records-list .record-body')].map(body=>body.textContent)};
 });
 assert.equal(marked.size,2);
 assert.deepEqual(marked.texts,['设计','设计']);
 // The reading text keeps its exact nodes, so selection and inline editing are untouched.
 assert.equal(marked.marks,0);
 assert.ok(marked.bodies.every(body=>body.includes('设计')));
 const card=page.locator('.records-list [data-record]').first();
 await card.locator('.record-body').dblclick();
 const editor=page.getByRole('textbox',{name:'Edit note',exact:true});
 await editor.waitFor();
 assert.match(await editor.evaluate(node=>node.value??node.textContent),/设计/);
 await card.getByRole('button',{name:'Cancel editing',exact:true}).click();
 await search.fill('');
 await page.waitForFunction(()=>document.querySelectorAll('.records-list [data-record]').length===6);
 assert.equal(await page.evaluate(()=>CSS.highlights.get('tormie-notes-search')?.size??0),0,'clearing the search removes its marks');
});

test('Notes displays exact matches before a slower spelling page without replacing them',async t=>{
 const {page,records}=await current(t,{count:3});
 const exact=records[1],spelling=records[0];
 let release,started;
 const wait=new Promise(resolve=>release=resolve),requested=new Promise(resolve=>started=resolve);
 t.after(()=>release());
 await page.route('**/api/v1/records?*',async route=>{
  const params=new URL(route.request().url()).searchParams;
  if(!params.get('q'))return route.fallback();
  const extra=params.get('cursor')==='spelling-page';
  if(extra){started();await wait;}
  return route.fulfill({json:{
   records:[extra?spelling:exact],sort_scope:'newest',tag_scope:null,total:extra?null:1,
   search_stage:extra?'spelling':'exact',next_search_stage:extra?null:'spelling',
   next_cursor:extra?null:'spelling-page',
  }});
 });
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('synthetic');
 const feed=page.getByRole('region',{name:'Saved notes'});
 const original=feed.locator('[data-record="'+exact.id+'"]');
 await original.waitFor();
 await original.evaluate(node=>window.firstExactTestCard=node);
 await requested;
 assert.equal(await feed.locator('[data-record]').count(),1);
 release();
 await feed.locator('[data-record="'+spelling.id+'"]').waitFor();
 assert.deepEqual(await feed.locator('[data-record]').evaluateAll(nodes=>nodes.map(node=>node.dataset.record)),[exact.id,spelling.id]);
 assert.equal(await original.evaluate(node=>node===window.firstExactTestCard),true);
});
test('an empty Web feed only shows the repository search on explicit request',async t=>{
 const {page,context}=await current(t,{count:0,capabilities:{writing_references:true}});
 let requests=0;
 await context.route('**/api/v1/writing/references',route=>{requests++;return route.abort();});
 const rest=page.locator('[data-capture-rest]');
 const repo=page.locator('[data-writing-references-repository]');
 await rest.waitFor();
 assert.equal(await repo.isVisible(),false);
 await rest.click();
 await page.locator('#captureForm').waitFor();
 assert.equal(await repo.isVisible(),false);
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Find references',exact:true}).click();
 await repo.waitFor();
 assert.ok(await repo.evaluate(el=>el===document.activeElement));
 await page.getByRole('button',{name:'Close editor',exact:true}).click();
 await rest.click();
 await page.locator('#captureForm').waitFor();
 assert.equal(await repo.isVisible(),false);
 assert.equal(requests,0);
});

test('the writing column keeps one references row that searches without moving the composer',async t=>{
 const {page,context}=await current(t,{count:3,viewport:{width:820,height:900},capabilities:{writing_references:true}});
 await context.route('**/api/v1/writing/references',route=>route.fulfill({json:{repository:'modelcontextprotocol/registry',agent_id:'tormie',available:true,
  leads:[{title:'Registry schema',why:'The draft asks how a server declares its tools.',source_url:'https://deepwiki.com/modelcontextprotocol/registry',source_label:'modelcontextprotocol/registry on DeepWiki'}],
  sources:[{label:'modelcontextprotocol/registry on DeepWiki',url:'https://deepwiki.com/modelcontextprotocol/registry'}],
  skills:[{id:'method',version:1,name:'Synthetic method'}],
  skills_unavailable:[{id:'pdf',version:2,name:'pdf',missing:['scripts/superscripts · runner_unavailable']}],
  receipts:[]}}));
 const draft=await sourceInput(page);
 await draft.fill('How does a server declare its tools?');
 assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Find references',exact:true}).click();
 const entry=page.locator('[data-writing-references-find]');
 await entry.waitFor();
 assert.equal(await entry.count(),1,'one row in the writing column');
 const before=await page.locator('.capture').boundingBox();
 assert.equal(await page.locator('.writing-references').isVisible(),false,'results stay closed until a search runs');
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 const requested=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/writing/references');
 await entry.click();
 const sent=await (await requested).postDataJSON();
 assert.deepEqual(sent,{repository:'modelcontextprotocol/registry',draft:'How does a server declare its tools?'});
 await page.getByText('Registry schema',{exact:true}).waitFor();
 assert.deepEqual(await page.locator('.capture').boundingBox(),before,'showing the results leaves the composer where it was');
 assert.equal(await page.locator('.writing-references-skills li').textContent(),'Synthetic method · version 1');
 assert.match(await page.locator('.writing-references-withheld li').textContent(),/runner_unavailable/);
 await page.locator('[data-writing-references-close]').click();
 assert.equal(await page.locator('.writing-references').isVisible(),false);
 assert.equal(await draft.inputValue(),'How does a server declare its tools?');
});

test('Notes omits writing actions when the service does not support them', async t=>{
 const {page}=await current(t,{count:0});
 await sourceInput(page);
 assert.equal(await page.locator('[data-writing-ai]').isVisible(),false);
 assert.equal(await page.locator('[data-writing-references-find]').isVisible(),false);
 assert.equal(await page.locator('#sidebar-nav-conversation').isVisible(),true);
});

test('clicking the main chat X releases the entire right column while the pointer stays there',async t=>{
 const {page}=await current(t,{count:3,viewport:{width:1323,height:810},capabilities:{conversation_context_management:true}});
 const id=require('node:crypto').randomUUID();
 await page.route('**/api/v1/agents/tormie/conversation',route=>route.fulfill({json:{conversation:{id,is_primary:true}}}));
 await page.route('**/api/v1/conversations/*/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 const notes=page.locator('.records-pane');
 const ask=page.getByRole('button',{name:'Ask Tormie',exact:true});
 const pane=page.getByRole('dialog',{name:'Main chat',exact:true});
 await ask.waitFor();
 const width=await notes.evaluate(el=>el.clientWidth);
 for(let turn=0;turn<2;turn++){
  await ask.click();
  // The loading header yields its close button to the conversation after mount.
  await pane.and(page.locator('[aria-busy="false"]')).waitFor();
  const close=pane.getByRole('button',{name:'Close main chat',exact:true});
  await close.waitFor();
  assert.equal(await notes.evaluate(el=>el.clientWidth),width-360);
  await close.click();
  await pane.waitFor({state:'detached'});
  // Moving focus, hovering another control or resizing first can mask a stale grid.
  assert.equal(await notes.evaluate(el=>el.clientWidth),width);
  assert.equal(await ask.getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('[data-card-discussion-slot] > *').count(),0);
 }
});

for(const draftContext of [true,false])test(draftContext
 ?'Ask Tormie keeps the desktop note open and attaches the live draft on each send'
 :'Ask Tormie keeps unsaved writing out of chat history on older services',async t=>{
 const {page,context,user,records}=await current(t,{count:0,viewport:{width:1440,height:920}});
 const {randomUUID}=require('node:crypto');
 const sent=[],replies=[];
 const codex={id:randomUUID(),name:'Synthetic Codex',kind:'codex',location:'mac',status:'online'};
 const conversation={id:randomUUID(),kind:'daily',is_primary:true,user_id:user.id,agent_id:'tormie'};
 let topicCount=0;
 await context.route('**/api/v1/conversation',route=>route.fulfill({json:{conversation}}));
 await context.route('**/api/v1/config',route=>route.fulfill({json:{
  auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,
   conversation_context_management:true,focused_card_discussions:true,shared_agent_conversation:true,remote_agent_chat:true,...(draftContext?{writing_draft_context:true,main_writing_draft:true}:{}),ai:true},
 }}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[
  {id:'tormie',name:'Tormie',location:'cloud',status:'online'},codex,
 ]}}));
 await context.route('**/api/v1/conversations',route=>{
  topicCount++;
  return route.abort();
 });
 await context.route('**/api/v1/conversations/*/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 await context.route(/\/api\/v1\/messages(?:\?|$)/,route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{conversation,messages:replies}});
  const body=route.request().postDataJSON();
  const {writing_draft,...fields}=body;
  sent.push(body);
  const message={...fields,role:'user',created_at:new Date().toISOString()};
  replies.push(message);
  return route.fulfill({json:{conversation,message,run:{id:null,status:'not_requested'}}});
 });
 await page.reload();
 await page.locator('[data-capture-rest]').click();
 const note=page.getByRole('textbox',{name:'New record',exact:true});
 const ask=page.locator('[data-writing-ai]');
 const pane=page.getByRole('dialog',{name:'Main chat',exact:true});
 const first='Synthetic outline, composed before the panel opens.';
 const latest='Synthetic second opening, revised after opening AI.';
 await page.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
 await note.fill(first);
 await ask.click();
 const question=pane.getByRole('textbox',{name:'Message',exact:true});
 await question.waitFor();
 assert.equal(await pane.getByText('Paste an excerpt into your message to share draft text with Tormie.',{exact:true}).count(),0);
 assert.equal(await page.locator('[data-writing-references-find]').isVisible(),false);
 assert.equal(await question.getAttribute('placeholder'),null);
 assert.equal(await pane.locator('.conversation-empty').count(),0);
 assert.equal(await pane.locator('.conversation-contexts').textContent(),'');
 assert.equal(await ask.getAttribute('aria-expanded'),'true');
 assert.equal(topicCount,0);
 assert.deepEqual(sent,[]);
 assert.equal(await note.isVisible(),true);
 // Focus the rich editor before replacing its selection. On first focus it
 // restores the draft caret, which can collapse fill's implicit selection.
 await note.click();
 await note.press('ControlOrMeta+a');
 await page.keyboard.insertText(latest);
 assert.equal(await note.innerText(),latest);
 await question.fill('How could I open this?');
 if(draftContext){
  const divider=page.getByRole('separator',{name:'Discussion width'});
  assert.equal(await pane.locator('.discussion-identity > span').innerText(),'Main chat');
  assert.equal(await divider.getAttribute('aria-valuenow'),'360');
  await divider.press('ArrowLeft');
  assert.equal(await divider.getAttribute('aria-valuenow'),'376');
  const box=await divider.boundingBox();
  await page.mouse.move(box.x+5,box.y+50);
  await page.mouse.down();await page.mouse.move(box.x-19,box.y+50);await page.mouse.up();
  assert.equal(await divider.getAttribute('aria-valuenow'),'400');
  await page.setViewportSize({width:667,height:740});
  await page.locator('.workspace[data-card-discussion-layout=drawer] .card-discussion-pane').waitFor();
  assert.equal(await question.inputValue(),'How could I open this?');
  assert.equal(await note.innerText(),latest);
  assert.equal(await page.evaluate(()=>innerWidth),667);
  await page.setViewportSize({width:1440,height:920});
  await divider.waitFor();
  assert.equal(await divider.getAttribute('aria-valuenow'),'400');
  assert.equal(await question.inputValue(),'How could I open this?');
 }
 const draftOption=pane.getByRole('checkbox',{name:/Include current note draft|Quote draft in chat history/});
 assert.equal(await draftOption.count(),0);
 const responder=pane.getByRole('combobox',{name:'Choose responder'});
 await responder.selectOption(codex.id);
 assert.equal(await question.inputValue(),'How could I open this?');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await pane.getByText(/How could I open this\?/).first().waitFor();
 await page.waitForFunction(()=>!document.querySelector('.conversation-pending'));
 assert.deepEqual(sent.map(({text,writing_draft})=>[text,writing_draft]),[['How could I open this?',draftContext?latest+'\n':undefined]]);
 assert.equal(Object.hasOwn(sent[0],'writing_draft'),draftContext);
 assert.equal(topicCount,0);
 assert.equal(sent.at(-1).conversation_id,conversation.id);
 assert.equal(sent[0].agent_id,codex.id);
 assert.equal(await pane.locator('.message .author').count(),0);
 assert.equal(records.length,0);
 assert.equal(await note.innerText(),latest);
 await ask.click();
 await pane.waitFor({state:'detached'});
 await ask.click();
 await pane.getByText(/How could I open this\?/).first().waitFor();
 assert.equal(await responder.inputValue(),codex.id);
 await responder.selectOption('tormie');
 assert.equal(await draftOption.count(),0);
 const revised='Synthetic third opening.';
 await note.fill(revised);
 await question.fill('A second idea?');
 const second=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/messages');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await second;
 await page.waitForFunction(()=>!document.querySelector('.conversation-pending'));
 assert.equal(sent.at(-1).writing_draft,draftContext?revised+'\n':undefined);
 assert.equal(Object.hasOwn(sent.at(-1),'writing_draft'),draftContext);
 assert.equal(sent.at(-1).text,'A second idea?');
 assert.equal(sent.at(-1).agent_id,'tormie');
 assert.equal(sent.at(-1).conversation_id,sent[0].conversation_id);
 assert.equal(topicCount,0);
 assert.equal(sent.at(-1).conversation_id,conversation.id);
 await note.fill('');
 await question.fill('A question with no draft.');
 const third=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/messages');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 const withoutDraft=(await third).postDataJSON();
 assert.equal(withoutDraft.text,'A question with no draft.');
 assert.equal(Object.hasOwn(withoutDraft,'writing_draft'),false);
 await page.waitForFunction(()=>!document.querySelector('.conversation-pending'));
 if(draftContext){
  await ask.click();
  await pane.waitFor({state:'detached'});
  await page.setViewportSize({width:667,height:740});
  await note.fill(first);
  await note.evaluate(el=>{
   const text=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode();
   getSelection().setBaseAndExtent(text,0,text,9);
  });
  await ask.click();
  await question.waitFor();
  await page.mouse.click(90,260);
  await pane.waitFor({state:'detached'});
  assert.equal(await note.innerText(),first);
  assert.equal(await page.evaluate(()=>getSelection().toString()),'Synthetic');
  await page.setViewportSize({width:390,height:740});
  await ask.click();
  await page.locator('.workspace[data-companion-full] .card-discussion-pane').waitFor();
  assert.equal(await page.locator('.desktop-app-titlebar').isVisible(),false);
  // The restored conversation disables the input until its draft is ready.
  await question.and(page.locator(':enabled')).waitFor();
  await question.press('Escape');
  await pane.waitFor({state:'detached'});
  assert.equal(await page.locator('.desktop-app-titlebar').isVisible(),true);
  assert.equal(await note.innerText(),first);
  await note.fill('');
  await page.setViewportSize({width:1440,height:920});
 }
 await openOtherDrafts(page);
 await page.getByRole('button',{name:'Find other drafts',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Find other drafts',exact:true}).evaluate(node=>node===document.activeElement),true);
});

test('sidebar choices survive reload, drag without navigating, and reset even when empty',async t=>{
 const {page}=await current(t,{count:0,capabilities:{shared_library:true}});
 const more=page.locator('#sidebar-more-toggle');
 const pin=id=>page.locator('[data-pin="'+id+'"]');
 const visible=()=>page.locator('[data-sidebar-item]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.sidebarItem));
 const defaults=['notes','conversation','calendar-page','library','tags'];
 await page.locator('#sidebar-nav-tags').click();
 const directory=page.locator('[data-desktop-tag-directory]');
 await directory.locator('#tag-query').waitFor();
 await more.click();
 const customize=page.locator('[data-customize-sidebar]');
 assert.equal(await page.locator('[data-more-route="calendar-page"]').isVisible(),false);
 assert.equal(await page.locator('[data-pin]:visible').count(),0);
 await customize.click();
 assert.equal(await page.locator('[data-more-route]:visible').count(),0);
 assert.equal(await page.getByRole('menuitemcheckbox',{name:'Date picker Notes and day view',exact:true}).count(),1);
 await pin('tags').click();
 assert.equal(await directory.locator('#tag-query').count(),0);
 await pin('tags').click();
 assert.deepEqual(await visible(),defaults);
 for(const id of defaults)assert.equal(await pin(id).getAttribute('aria-checked'),'true');
 await pin('library').click();
 await pin('trash').click();
 await pin('calendar').click();
 assert.equal(await page.locator('.note-month').isVisible(),false);
 await page.keyboard.press('Escape');
 const trash=page.locator('#sidebar-nav-trash');
 await trash.dragTo(page.locator('#sidebar-nav-records'),{targetPosition:{x:24,y:3}});
 assert.deepEqual(await visible(),['trash','notes','conversation','calendar-page','tags']);
 assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
 await trash.press('Alt+ArrowDown');
 await page.reload();
 await more.waitFor();
 assert.deepEqual(await visible(),['notes','trash','conversation','calendar-page','tags']);
 assert.equal(await page.locator('.note-month').isVisible(),false);
 await more.click();await customize.click();
 for(const id of await visible())await pin(id).click();
 assert.deepEqual(await visible(),[]);
 await page.locator('[data-reset-sidebar]').click();
 assert.deepEqual(await visible(),defaults);
 assert.equal(await page.locator('.note-month').isVisible(),true);
 await page.keyboard.press('Escape');
 const month=page.locator('.note-month');
 const notes=page.locator('#sidebar-nav-records');
 await month.locator('.month-title strong').dragTo(notes,{targetPosition:{x:20,y:2}});
 assert.ok((await month.boundingBox()).y<(await notes.boundingBox()).y);
 await month.press('Alt+ArrowDown');
 assert.ok((await month.boundingBox()).y>(await notes.boundingBox()).y);
 await more.press('ArrowDown');
 await page.locator('[data-more-route=capture]:focus').waitFor();
 await page.keyboard.press('End');
 await page.locator('[data-customize-sidebar]:focus').waitFor();
 await page.keyboard.press('ArrowRight');
 await page.locator('[data-pin="notes"]:focus').waitFor();
 await page.keyboard.press('Space');
 assert.equal(await pin('notes').getAttribute('aria-checked'),'false');
 await page.keyboard.press('ArrowLeft');
 await page.locator('[data-customize-sidebar]:focus').waitFor();
 await page.keyboard.press('Home');
 await page.locator('[data-more-route=notes]:focus').waitFor();
 await page.keyboard.press('Enter');
 assert.equal(await more.getAttribute('aria-expanded'),'false');
});

test('rail navigation treats slight click drift as a click while a deliberate drag still reorders',async t=>{
 const {page}=await current(t,{count:0,capabilities:{shared_library:true}});
 await page.locator('#sidebar-toggle').click();
 await page.locator('[data-sidebar-state=rail]').waitFor();
 const visible=()=>page.locator('[data-sidebar-item]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.sidebarItem));
 const item=id=>page.locator('#workspace-sidebar [data-sidebar-item="'+id+'"]');
 const libraryBox=await item('library').boundingBox();
 assert.equal(await item('library').evaluate(node=>getComputedStyle(node).cursor),'pointer');
 // A trackpad click can slide a few pixels: it must still navigate instead of
 // starting a reorder that swallows the click.
 await page.mouse.move(libraryBox.x+libraryBox.width/2,libraryBox.y+libraryBox.height/2);
 await page.mouse.down();
 await page.mouse.move(libraryBox.x+libraryBox.width/2,libraryBox.y+libraryBox.height/2+6,{steps:3});
 await page.mouse.up();
 await page.locator('.library-title').waitFor();
 assert.equal(await item('library').evaluate(node=>node.classList.contains('selected')),true);
 assert.deepEqual((await visible()).slice(0,5),['notes','conversation','calendar-page','library','tags']);
 // A deliberate vertical drag still reorders the rail and keeps the page.
 const notesBox=await item('notes').boundingBox();
 await page.mouse.move(libraryBox.x+libraryBox.width/2,libraryBox.y+libraryBox.height/2);
 await page.mouse.down();
 await page.mouse.move(libraryBox.x+libraryBox.width/2,notesBox.y+5,{steps:8});
 await page.mouse.up();
 assert.equal((await visible())[0],'library');
 assert.equal(await item('library').evaluate(node=>node.classList.contains('selected')),true);
 assert.equal(await page.locator('.library-title').isVisible(),true);
});

test('writing Main keeps earlier timeouts with their prompts, separates inherited notes and jumps to the requested turn',async t=>{
 const {page,context,user}=await current(t,{count:0,viewport:{width:1340,height:820},capabilities:{
  conversation_context_management:true,shared_agent_conversation:true,focused_card_discussions:true,ai:true,conversation_run_retry:true}});
 const {randomUUID}=require('node:crypto');
 const conversation={id:randomUUID(),kind:'daily',is_primary:true,user_id:user.id,agent_id:'tormie'};
 const message=(role,text,day)=>({id:randomUUID(),conversation_id:conversation.id,role,status:'complete',text,created_at:'2026-12-'+day+'T06:00:00Z'});
 const goal=message('user','整理最近三个月的笔记',13);
 const earlier=message('user','笔记里提到过哪些人？',14);
 const prompt=message('user','再写一首',15);
 const refs=Array.from({length:20},()=>({record_id:randomUUID(),version:1,coordinate:'original_text'}));
 const poem={...message('assistant','**初雪**\n\n路灯亮起来的时候，  \n第一片雪落在车筐里。\n\n我把手放在车铃上，  \n等它慢慢融化。',15),sources:refs,history_sources:refs,citation_sources:refs};
 const events=[{kind:'started',at:goal.created_at},{kind:'plan_updated',at:goal.created_at}];
 const run=(q,fields)=>({id:randomUUID(),conversation_id:conversation.id,trigger_message_id:q.id,kind:'conversation',
    created_at:q.created_at,status:'failed',attempt:2,error:{code:'provider_timeout'},can_retry:true,...fields});
 const older=run(earlier,{activity:[{kind:'started'},{kind:'tool_complete'}],tool_requests:[
   {id:randomUUID(),connection_id:'tormie_cards',tool:'tormie_notes_search',status:'complete',result:{items:[]}},
   {id:randomUUID(),connection_id:'tormie_cards',tool:'tormie_notes_read',status:'complete',result:{items:[]}}]});
 const stale=run(earlier,{});
 const runs=[run(prompt,{message_id:poem.id,status:'complete',can_retry:false,error:null,attempt:1}),
   {...older,retry_of:stale.id},stale,run(goal,{goal:{state:'failed',events}}),run({id:randomUUID()}, {})];
 await context.route('**/api/v1/conversation',route=>route.fulfill({json:{conversation}}));
 await context.route('**/api/v1/conversations/*/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 const messages=[goal,earlier,prompt,poem];
 await context.route('**/api/v1/messages?*',route=>route.fulfill({json:{conversation,conversation_id:conversation.id,messages,runs}}));
 await page.reload();
 await page.locator('[data-capture-rest]').click();
 await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic draft kept on this device.');
 await page.locator('[data-writing-ai]').click();
 const pane=page.getByRole('dialog',{name:'Main chat',exact:true});
 await pane.getByText('初雪',{exact:true}).waitFor();
 const body=pane.locator('[data-account-messages]');
 const entries=await body.locator(':scope > *').evaluateAll(nodes=>nodes.map(n=>n.className));
 assert.equal(await pane.locator('[data-run-action=retry]').count(),2,entries.join(','));
 assert.equal(await body.locator('[data-message-id="'+earlier.id+'"] + .chat-turn-status [data-run-id="'+older.id+'"]').count(),1);
 assert.equal(await body.locator('[data-message-id="'+goal.id+'"] + .chat-turn-status .dsh-goal').count(),1);
 assert.equal(await body.locator('[data-message-id="'+prompt.id+'"] + .chat-turn-status:empty').count(),1);
 assert.equal(await body.locator('.chat-tool-group').count(),1);
 const explanation=body.locator('.chat-timeout').first();
 await explanation.locator(':scope > summary').click();
 await explanation.getByText(/The goal timed out after 2 attempts/).waitFor();
 await explanation.locator(':scope > summary').click();
 assert.equal(await pane.locator('.chat-note-activity, [data-source-preview]').count(),0);
 assert.equal(await body.locator('article').last().getAttribute('data-message-id'),poem.id);
 const more=pane.getByLabel('More',{exact:true});
 const draft=pane.getByRole('textbox',{name:'Message',exact:true});
 await draft.fill('再短一点，保留最后两行。');
 const evidence=process.env.TORMIE_TURN_PROOF;
 if(evidence){
  await page.waitForFunction(()=>document.querySelector('.conversation-composer [type="submit"]:enabled'));
  await pane.screenshot({path:evidence+'/panel.png'});
 }
 await more.click();
 const jump=pane.locator('.chat-recent-activity').getByRole('button',{name:/笔记里提到过哪些人/});
 await jump.waitFor();
 assert.match(await jump.innerText(),/Timed out/);
 assert.equal(await pane.locator('.chat-recent-activity button').count(),3);
 if(evidence)await pane.screenshot({path:evidence+'/activity.png'});
 await jump.click();
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.messageId),earlier.id);
 await more.click();
 await page.keyboard.press('Escape');
 assert.equal(await jump.isVisible(),false);
 await pane.getByRole('button',{name:'Context',exact:true}).click();
 await pane.getByText('Earlier notes in context (20)',{exact:true}).waitFor();
 assert.equal(await pane.locator('.chat-context-history[open]').count(),0);
 await page.keyboard.press('Escape');
 assert.equal(await draft.inputValue(),'再短一点，保留最后两行。');
 await page.setViewportSize({width:340,height:700});
 assert.ok(await pane.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 if(evidence)await pane.screenshot({path:evidence+'/narrow.png'});
 const next=message('user','我之前写过哪些跟初雪有关的片段？',15);
 const live=run(next,{status:'running',error:null,attempt:1,can_retry:false,analysis_coverage:{inspected_records:6,matched_records:15}});
 await context.route('**/api/v1/runs/'+live.id,route=>route.fulfill({json:{run:live}}));
 messages.push(next);runs.unshift(live);
 await more.click();
 await pane.getByRole('button',{name:'Refresh',exact:true}).click();
 const phase=pane.locator('.chat-turn-status .conversation-reply-activity').getByText('Reading notes · 6 / 15',{exact:true});
 await phase.waitFor();
 await phase.scrollIntoViewIfNeeded();
 await pane.getByRole('button',{name:'Stop reply',exact:true}).waitFor();
 assert.equal(await draft.inputValue(),'再短一点，保留最后两行。');
 assert.ok(await pane.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 if(evidence){
  await pane.screenshot({path:evidence+'/progress.png'});
  await page.emulateMedia({colorScheme:'dark'});
  await pane.screenshot({path:evidence+'/dark.png'});
 }
});

test('a tall Notes viewport can reach the next batch even without a scroll event',async t=>{
 const {page}=await current(t,{count:45,viewport:{width:1500,height:2600}});
 const feed=page.getByRole('region',{name:'Saved notes'});
 await feed.locator('[data-record]').first().waitFor();
 await page.waitForFunction(()=>{
  const feed=document.querySelector('[data-desktop-feed]');
  return feed && (feed.scrollHeight>feed.clientHeight || feed.querySelectorAll('[data-record]').length===45);
 },null,{timeout:4000});
});

test('Notes keeps Agent replies out of reading by default and remembers the workspace choice',async t=>{
 const {page,records,calls}=await current(t,{count:3});
 const work=records.slice(0,2).map((note,index)=>({record_id:note.id,run_id:'synthetic-'+index,agent_id:'tormie',
  version:1,status:index?'awaiting_approval':'complete',text:'Synthetic reply '+index}));
 await page.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work}}));
 await page.reload();
 const reply=page.locator('[data-desktop-work="synthetic-0"]');
 const approval=page.locator('[data-desktop-work="synthetic-1"]');
 await approval.waitFor();
 assert.equal(await reply.count(),0);
 assert.equal(await approval.locator('.note-work-excerpt').count(),0);
 await showAgentReplies(page);
 await reply.waitFor();
 // The feed renders optimistically. Check the device write before reloading.
 await page.locator('[data-note-replies]:checked:not([aria-disabled])').waitFor({state:'attached'});
 await page.reload();
 await reply.waitFor();
 await page.locator('[data-capture-rest]').click();
 const draft=page.getByRole('textbox',{name:'New record',exact:true});
 await draft.fill('Synthetic untouched draft');
 await page.locator('[data-note-filter-toggle]').click();
 const setting=page.getByRole('checkbox',{name:'Show Agent replies'});
 await setting.uncheck();
 await setting.press('Escape');
 await reply.waitFor({state:'detached'});
 await page.locator('[data-note-replies]:not(:checked):not([aria-disabled])').waitFor({state:'attached'});
 assert.equal(await draft.innerText(),'Synthetic untouched draft');
 assert.equal(await page.locator('[data-record] .record-body').first().innerText(),records[0].text);
 assert.equal(calls.filter(call=>call.method==='POST').length,0);
 await page.reload();
 await approval.waitFor();
 assert.equal(await reply.count(),0);
});

test('a background Agent refresh failure stays in the Notes icon and clears on retry',async t=>{
 const {page}=await current(t,{count:2,viewport:{width:390,height:760}});
 let failing=true;
 await page.route('**/api/v1/conversation-agents',route=>failing
  ?route.fulfill({status:503,json:{error:{message:'Synthetic service failure'}}})
  :route.fulfill({json:{agents:[]}}));
 await page.reload();
 const problem=page.locator('[data-note-sync][data-problem]');
 await problem.waitFor();
 assert.match(await problem.getAttribute('aria-label'),/Agents.*Retry/);
 assert.equal(await page.locator('[data-desktop-status]').textContent(),'');
 assert.equal(await page.locator('[data-note-sync]').innerText(),'');
 failing=false;
 await problem.click();
 await page.locator('[data-note-sync][data-stage=idle]').waitFor();
 assert.equal(await page.locator('[data-desktop-status]').textContent(),'');
});

test('reply visibility preserves the reading anchor, search and an inline edit',async t=>{
 const {page,records}=await current(t,{count:28});
 records[3].text='Synthetic garden note';
 const work=records.map((record,index)=>({record_id:record.id,agent_id:'tormie',run_id:'result-'+index,
  version:1,status:'complete',text:'Synthetic reply '+index}));
 await page.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work}}));
 await page.reload();
 const card=page.locator('[data-record="'+records[3].id+'"]');
 await card.evaluate(node=>{
  const feed=node.closest('[data-mac-notes-scroll]');
  feed.scrollTop+=node.getBoundingClientRect().top-feed.getBoundingClientRect().top+5;
 });
 const before=await card.boundingBox();
 const viewport=await page.locator('[data-mac-notes-scroll]').boundingBox();
 assert.ok(Math.abs(before.y-viewport.y+5)<2,'the tested note is at the reading edge');
 await showAgentReplies(page);
 await card.locator('[data-desktop-work]').waitFor();
 assert.ok(Math.abs((await card.boundingBox()).y-before.y)<2);
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('garden');
 await page.waitForFunction(()=>document.querySelectorAll('.records-list [data-record]').length===1);
 await card.locator('[data-desktop-work]').waitFor();
 await card.locator('.record-body').dblclick();
 const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
 await editor.fill('Synthetic garden draft');
 await page.locator('[data-note-filter-toggle]').click();
 const setting=page.locator('[data-note-replies]');
 await setting.uncheck();
 await setting.press('Escape');
 assert.equal(await search.inputValue(),'garden');
 assert.equal(await editor.innerText(),'Synthetic garden draft');
 await card.getByRole('button',{name:'Cancel editing',exact:true}).click();
 assert.equal(await card.locator('[data-desktop-work]').count(),0);
 assert.equal(await card.locator('.record-body').innerText(),records[3].text);
});

test('a silent refresh failure keeps the current notes and reports recovery in the title',async t=>{
 const {page,records}=await current(t,{count:3});
 const original=page.locator('[data-record="'+records[0].id+'"]');
 await original.waitFor();
 const fail=route=>route.fulfill({status:503,json:{error:{message:'Synthetic outage'}}});
 await page.route('**/api/v1/records?*',fail);
 const sync=page.locator('[data-note-sync]');
 await page.locator('[data-note-sync][data-stage=failed]').waitFor();
 assert.equal(await original.isVisible(),true);
 assert.equal(await page.locator('[data-desktop-status]').textContent(),'');
 await page.unroute('**/api/v1/records?*',fail);
 await page.locator('[data-note-filter-toggle]').click();
 await sync.click();
 await page.locator('[data-note-sync][data-stage=idle]').waitFor();
 assert.equal(await page.locator('.desktop-note-filters').isVisible(),false);
 assert.equal(await original.isVisible(),true);
});
test('a browser note edited twice offline keeps one pending draft and syncs the latest text',async t=>{
 const {page,context,records,user}=await current(t,{count:1});
 const note=records[0],card=page.locator('[data-record="'+note.id+'"]');
 let offline=true;
 t.after(()=>{offline=false;});
 await context.route('**/api/v1/records/'+note.id,route=>offline&&route.request().method()==='PATCH'?route.abort('internetdisconnected'):route.fallback());
 const readDraft=()=>page.evaluate(async({id,user})=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id,generation:1})});
  try{return (await drafts.read('record-pending-edits-v1'))?.edits?.[id]??null;}finally{void drafts.close();}
 },{id:note.id,user});
 await card.locator('.record-body').dblclick();
 let edit=await editSource(card);
 await edit.fill('Synthetic offline edit one');
 await card.getByRole('button',{name:'Save changes',exact:true}).click();
 await card.locator('.record-body').getByText('Synthetic offline edit one',{exact:true}).waitFor();
 await card.locator('.record-sync').waitFor();
 assert.equal((await readDraft()).text,'Synthetic offline edit one');
 await card.locator('.record-body').dblclick();
 edit=await editSource(card);
 await edit.waitFor();
 assert.equal(await edit.inputValue(),'Synthetic offline edit one');
 await edit.fill('Synthetic offline edit two');
 await card.getByRole('button',{name:'Save changes',exact:true}).click();
 await card.locator('.record-body').getByText('Synthetic offline edit two',{exact:true}).waitFor();
 assert.equal((await readDraft()).text,'Synthetic offline edit two');
 assert.equal(note.version,1);
 offline=false;
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.waitForFunction(async({id,user})=>{
  const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:user.id,generation:1})});
  try{return !((await drafts.read('record-pending-edits-v1'))?.edits?.[id]);}finally{void drafts.close();}
 },{id:note.id,user});
 await page.waitForFunction(()=>!document.querySelector('.record-sync'));
 await page.waitForFunction(id=>document.querySelector('[data-record="'+id+'"] .record-body')?.textContent.includes('Synthetic offline edit two'),note.id);
 assert.equal(note.text,'Synthetic offline edit two');
 assert.equal(note.version,2);
});

test('Settings opened from Library or Places returns to the same view and state', async t => {
 const {page,context}=await current(t,{count:1,capabilities:{shared_library:true,library_pages:true,library_collections:true,personal_context_v1:true,note_places:true}});
 await context.route('**/api/v1/library/pages/list*',route=>route.fulfill({json:{items:[],next_offset:null}}));
 await context.route('**/api/v1/library/pages/access',route=>route.fulfill({json:{mode:'edit',agents:[]}}));
 const memory={settings:{notes:false,messages:false,chat:false,timezone:'UTC'},provider:'none',configured:false,ai_allowed:false,paused:false,items:[],conflicts:[],retired:[],jobs:{},history:{queued:0,processing:0},stopped:[],last:null,grants:[]};
 await context.route('**/api/v1/personal-memory*',route=>route.fulfill({json:memory}));
 await context.route('**/api/v1/places',route=>route.fulfill({json:{places:[],unlocated:[]}}));
 await page.locator('#sidebar-nav-library').click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 await page.locator('[data-desktop-library] .space-grid').waitFor();
 await page.locator('[data-desktop-library] .library-sections button').filter({hasText:/^Memory$/}).click();
 const memoryInput=page.locator('[data-desktop-library] input[data-mem-query]');
 await memoryInput.waitFor(); await memoryInput.fill('Synthetic');
 await page.locator('#accountButton').click();
 await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();
 await page.locator('dialog[open] [data-workspace-close]').click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 assert.equal(await page.locator('[data-desktop-library] input[data-mem-query]').inputValue(),'Synthetic');
 assert.equal(await page.locator('#sidebar-nav-library').getAttribute('aria-current'),'page');
 assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'false');
 if(!(await page.locator('#sidebar-more-toggle').isVisible().catch(()=>false)))await page.locator('#sidebar-toggle').click();
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Places',exact:true}).click();
 await page.locator('.desktop-places:not([hidden])').waitFor();
 await page.locator('.desktop-places input[type=search]').fill('Synthetic');
 await page.locator('#accountButton').click();
 await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();
 await page.locator('dialog[open] [data-workspace-close]').click();
 await page.locator('.desktop-places:not([hidden])').waitFor();
 assert.equal(await page.locator('.desktop-places input[type=search]').inputValue(),'Synthetic');
});

test('Write a note opened from Library returns to Library after closing', async t => {
 const {page,context}=await current(t,{count:1,capabilities:{shared_library:true,library_pages:true}});
 await context.route('**/api/v1/library/pages/list*',route=>route.fulfill({json:{items:[],next_offset:null}}));
 await context.route('**/api/v1/library/pages/access',route=>route.fulfill({json:{mode:'edit',agents:[]}}));
 await page.locator('#sidebar-nav-library').click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 await page.locator('[data-desktop-library] .space-grid').waitFor();
 if(!(await page.locator('#sidebar-more-toggle').isVisible().catch(()=>false)))await page.locator('#sidebar-toggle').click();
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Write a note',exact:true}).click();
 await page.getByRole('dialog',{name:'New note',exact:true}).waitFor();
 await page.getByRole('button',{name:'Close workspace',exact:true}).click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 assert.equal(await page.locator('#sidebar-nav-library').getAttribute('aria-current'),'page');
 assert.equal(await page.locator('.records-pane').isVisible(),false);
});

test('Settings remembers the last section after closing and reopening', async t => {
 const {page}=await current(t,{count:1});
 await page.locator('#accountButton').click();
 await page.locator('#as-nav-general').waitFor();
 await page.locator('#as-nav-general').click();
 assert.equal(await page.locator('[data-settings-section="general"]').getAttribute('aria-current'),'page');
 await page.locator('dialog[open] [data-workspace-close]').click();
 await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
 await page.locator('#accountButton').click();
 await page.locator('#as-nav-general').waitFor();
 assert.equal(await page.locator('[data-settings-section="general"]').getAttribute('aria-current'),'page');
});

test('Agent space reopens on the last selected tab', async t => {
 const {page}=await current(t,{count:1});
 if(!(await page.locator('#sidebar-more-toggle').isVisible().catch(()=>false)))await page.locator('#sidebar-toggle').click();
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 await page.locator('.agent-workspace').waitFor();
 const tasks=page.locator('.agent-workspace header nav button[data-tab="tasks"]');
 await tasks.click();
 assert.equal(await tasks.getAttribute('aria-pressed'),'true');
 await page.getByRole('button',{name:'Close workspace',exact:true}).click();
 await page.locator('.agent-workspace').waitFor({state:'detached'}).catch(()=>{});
 if(!(await page.locator('#sidebar-more-toggle').isVisible().catch(()=>false)))await page.locator('#sidebar-toggle').click();
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 await page.locator('.agent-workspace').waitFor();
 assert.equal(await page.locator('.agent-workspace header nav button[data-tab="tasks"]').getAttribute('aria-pressed'),'true');
});

test('Agent space opened from Library returns to Library after closing', async t => {
 const {page,context}=await current(t,{count:1,capabilities:{shared_library:true,library_pages:true}});
 await context.route('**/api/v1/library/pages/list*',route=>route.fulfill({json:{items:[],next_offset:null}}));
 await context.route('**/api/v1/library/pages/access',route=>route.fulfill({json:{mode:'edit',agents:[]}}));
 await page.locator('#sidebar-nav-library').click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 await page.locator('[data-desktop-library] .space-grid').waitFor();
 if(!(await page.locator('#sidebar-more-toggle').isVisible().catch(()=>false)))await page.locator('#sidebar-toggle').click();
 await page.locator('#sidebar-more-toggle').click();
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 await page.locator('.agent-workspace').waitFor();
 await page.getByRole('button',{name:'Close workspace',exact:true}).click();
 await page.locator('[data-desktop-library]:not([hidden])').waitFor();
 assert.equal(await page.locator('#sidebar-nav-library').getAttribute('aria-current'),'page');
 assert.equal(await page.locator('.records-pane').isVisible(),false);
});

test('Tags returns to Notes with an open directory and query from another view', async t => {
 const {page,context}=await current(t,{count:1,capabilities:{shared_library:true}});
 await context.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[]}}));
 await page.locator('#sidebar-nav-tags').click();
 const directory=page.locator('[data-desktop-tag-directory]');
 await directory.locator('#tag-query').waitFor();
 await directory.locator('#tag-query').fill('work');
 await page.locator('#sidebar-nav-calendar-page').click();
 await page.locator('#sidebar-nav-tags').click();
 await directory.locator('#tag-query').waitFor();
 assert.equal(await directory.locator('#tag-query').inputValue(),'work');
 assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
 await page.locator('#sidebar-nav-tags').click();
 await page.locator('[data-desktop-tag-directory] #tag-query').waitFor({state:'detached'});
});

