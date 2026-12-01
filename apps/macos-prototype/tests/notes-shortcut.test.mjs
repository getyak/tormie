import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {join} from 'node:path';

test('the Tormie shortcut returns from a local Agent to the account Chat page',async t=>{
 const conversationID='98765432-1234-4234-8234-000000000001';
 let holdNotes=false,releaseNotes;
 const pendingNotes=new Promise(resolve=>{releaseNotes=resolve;});
 t.after(releaseNotes);
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
  capabilities:{conversation_context_management:true,shared_agent_conversation:true,ai:true},
  searchPage:async({route,state})=>{
   if(holdNotes)await pendingNotes;
   return route.fulfill({json:{records:state.records,next_cursor:null}});
  }});
 const thread={id:'direct-one',direct:true,agentId:'one',agentRevision:1,messages:[]};
 const tormie={id:'tormie',kind:'tormie',name:'Tormie',enabled:true,location:'cloud'};
 state.threads.push(thread);
 state.agents.push(tormie);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 await page.route('**/api/shared/conversation-agents',route=>route.fulfill({json:{agents:[tormie]}}));
 await page.route('**/api/shared/conversation',route=>route.fulfill({json:{conversation:{id:conversationID,agent_id:'tormie',kind:'daily',is_primary:true}}}));
 await page.route('**/api/shared/conversations?*',route=>route.fulfill({json:{conversations:[]}}));
 await page.route('**/api/shared/conversations/'+conversationID+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 await page.route('**/api/shared/messages?*',route=>route.fulfill({json:{conversation_id:conversationID,runs:[],messages:[]}}));
 const pi=page.locator('[data-desktop-agent="one"]');
 const localReply=page.getByRole('textbox',{name:'Reply to Pi',exact:true});

 await pi.click();
 await localReply.fill('Unsent local draft');
 holdNotes=true;
 await page.locator('#sidebar-agent-tormie').click();
 const chat=page.locator('dialog.web-conversations-page[open] [data-chat-page]');
 await chat.waitFor();
 releaseNotes();
 assert.equal(await page.locator('dialog.desktop-workspace-dialog:modal').count(),0);
 assert.equal(await chat.locator('.conversation-directory[open]').count(),0);
 const message=chat.getByRole('textbox',{name:'Message',exact:true});
 await message.fill('Unsent Tormie draft');

 await pi.click();
 assert.equal(await localReply.inputValue(),'Unsent local draft');
 await page.locator('#sidebar-agent-tormie').click();
 await chat.waitFor();
 assert.equal(await message.inputValue(),'Unsent Tormie draft');
 assert.deepEqual(errors,[]);
});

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
 assert.equal(await search.evaluate(node=>node!==document.activeElement),true);
 await feed.getByText('Synthetic current version.',{exact:true}).waitFor();

 await pi.click();
 assert.equal(await reply.inputValue(),'Synthetic unsent Pi reply');
 await page.locator('#sidebar-nav-tags').click();
 await page.locator('#sidebar-nav-tags[aria-expanded="true"]').waitFor();

 await page.getByText('More',{exact:true}).click();
 await page.getByRole('menuitem',{name:'Local notes',exact:true}).click();
 await page.getByRole('button',{name:'Local notes',exact:true}).waitFor();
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
 await page.getByRole('button',{name:'Local notes',exact:true}).waitFor();
 assert.equal([...drafts.entries()].find(([key])=>key.includes('account-record-edit:note'))?.[1]?.text,latest);
 assert.deepEqual(errors,[]);
});

test('shipping Mac account entry supports the compact Notes shortcut without stealing modal input',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await capture.fill('Synthetic Mac note draft.');
 assert.equal(await search.getAttribute('placeholder'),'Search');
 await search.click();assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await capture.click();await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true,'A Notes window with body focus accepts the shortcut');
 await search.fill('Synthetic');await page.keyboard.press('Meta+k');
 assert.equal(await search.inputValue(),'Synthetic');
 await search.press('Escape');
 assert.equal(await search.inputValue(),'');
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  assert.equal(await capture.evaluate((node,detail)=>{const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});if(handled)event.preventDefault();node.dispatchEvent(event);return document.activeElement===node;},detail),true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.evaluate(()=>{const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','Synthetic Ask AI');dialog.innerHTML='<textarea aria-label="Synthetic AI draft">Synthetic Mac AI draft.</textarea>';document.querySelector('.common-desktop-root').append(dialog);dialog.show();dialog.querySelector('textarea').focus();});
 const ai=page.getByRole('textbox',{name:'Synthetic AI draft'});
 await page.keyboard.press('Meta+k');assert.equal(await ai.evaluate(node=>node===document.activeElement),true);
 await page.evaluate(()=>document.querySelector('dialog[aria-label="Synthetic Ask AI"]').remove());
 await search.focus();
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-account-focused.png')});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac note draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});

test('On this Mac keeps its existing search panel behind the named shortcut',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 await capture.fill('Synthetic Mac Notes draft.');
 const trigger=page.getByRole('button',{name:'Search Notes',exact:true});
 assert.equal(await trigger.innerText(),'⌘K');
 await trigger.click();
 const panel=page.getByRole('region',{name:'Search notes',exact:true});
 const search=panel.getByRole('searchbox');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.fill('Synthetic');
 await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await search.inputValue(),'Synthetic');
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-panel.png')});
 await search.press('Escape');assert.equal(await panel.count(),0);
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  assert.equal(await capture.evaluate((node,detail)=>{const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});if(handled)event.preventDefault();node.dispatchEvent(event);return document.activeElement===node;},detail),true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.setViewportSize({width:390,height:820});
 assert.equal(await trigger.innerText(),'⌘K');
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-hint-390.png')});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac Notes draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});
