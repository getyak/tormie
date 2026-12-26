'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release};};
const paint=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function fixture(t,engine,{before,entry='/',model}={}){
 const [{createApplication},{configuration},{createPreviewServer,closePreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const dir=await mkdtemp(join(tmpdir(),'transitions-')),profile=await mkdtemp(join(tmpdir(),'transition-profile-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,...(model?{DEEPSEEK_API_KEY:'synthetic'}:{TORMIE_AI_PROVIDER:'none'})}),...(model?{fetchImpl:model}:{})});
 const user=app.store.createUser('transition-qa@example.invalid','synthetic-password');const guide=app.onboarding.get(user.id);app.onboarding.save(user.id,{expected_version:guide.version,status:'skipped',step:'finish'},randomUUID());
 const text='Synthetic original 中文与日本語 — café 😀 <script>literal</script>';
 app.store.createRecord(user.id,{text},randomUUID());
 const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const context=await engine.launchPersistentContext(profile,{headless:true,viewport:{width:1318,height:900},serviceWorkers:'block'});
 await context.addCookies([{name:'tormie_session',value:app.store.issueSession(user.id).token,url:origin}]);const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 t.after(async()=>{await context.close();await closePreviewServer(server,app);await rm(dir,{recursive:true,force:true});await rm(profile,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 await before?.(page,{user,origin});await page.goto(origin+entry,{waitUntil:'domcontentloaded'});
 return {page,app,user,text,origin,ready:()=>page.locator('[data-capture-ready]').waitFor({state:'attached'})};
}
function harnessHTML({origin,user},{desktop=false,initial='agent',source='web',hostNavigation=false}={}){
 return `<!doctype html><meta charset="utf-8"><div id="application" class="card-main-frame app-loading"></div><script type="module">const identity={origin:${JSON.stringify(origin)},userId:${JSON.stringify(user.id)},generation:1,workspaceKey:'synthetic-transitions'};const getIdentity=()=>identity;const {TormieAPI}=await import('/api.mjs');const api=new TormieAPI();api.bindUser(identity.userId);window.harnessCalls=[];const request=(path,options={})=>{window.harnessCalls.push(path);return api.request(path,options);};const config=await request('/config');${desktop?`const {mountBrowserDesktop}=await import('/browser-desktop-entry.mjs');window.desktop=await mountBrowserDesktop({root:document.getElementById('application'),getIdentity,request,user:${JSON.stringify(user)},getConfig:()=>config,onError:()=>{}});window.readyResult='pending';window.desktop.ready.then(()=>window.readyResult='resolved',()=>window.readyResult='rejected');`:`const {createDesktopWorkspace}=await import('/desktop-workspace.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');window.drafts=new WorkspaceDrafts({getIdentity});window.workspace=createDesktopWorkspace({request,getIdentity,drafts:window.drafts,source:${JSON.stringify(source)},hostNavigation:${hostNavigation},presentation:'desktop',capabilities:config.capabilities});if(${JSON.stringify(initial)})await window.workspace.open(${JSON.stringify(initial)});`}document.body.dataset.harnessReady='true';</script>`;
}
async function agent(page){await page.locator('#sidebar-nav-conversation').click();await page.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();await page.getByRole('button',{name:'Chat history',exact:true}).click();await page.getByRole('searchbox',{name:'Search chats',exact:true}).waitFor();}
for(const engine of [chromium,webkit]){
 test(`${engine.name()}: Mac main Chat restores a writable draft before slow service reads finish`,async t=>{
  const reads=gate();
  t.after(()=>reads.release());
  const f=await fixture(t,engine,{entry:'/fast-mac-chat',before:async(page,identity)=>{
   await page.route('**/fast-mac-chat',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML(identity,{initial:null,source:'macos',hostNavigation:true})}));
   await page.route(/\/api\/v1\/(conversation-agents|messages\?|conversations\/[^/]+\/context)/,async route=>{
    await reads.promise;await route.continue();
   });
  }});
  const {page,app,user}=f;
  const id=app.agents.sharedConversation(user.id).id;
  app.store.insertMessage(user.id,{conversation_id:id,text:'Synthetic prior chat history'});
  const posts=[];
  page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/messages'))posts.push(request.url());});
  await page.locator('body[data-harness-ready]').waitFor({state:'attached'});
  await page.evaluate(async id=>{
   await window.drafts.save('account-conversation:'+id,{text:'Retained synthetic chat draft'});
   await window.drafts.save('conversation-reading:'+id,{cursor:null,scrollTop:30,atEnd:false});
   window.opening=window.workspace.open('conversation');
  },id);
  const chat=page.locator('[data-workspace-kind=conversation]');
  const composer=chat.locator('.conversation-composer textarea');
  const send=chat.getByRole('button',{name:'Send',exact:true});
  await composer.waitFor({timeout:4000});
  await page.waitForFunction(()=>document.querySelector('.conversation-fields')?.disabled===false);
  assert.equal(await composer.inputValue(),'Retained synthetic chat draft');
  await composer.fill('Typed while history was waiting');
  assert.equal(await send.isDisabled(),true);
  await chat.locator('.conversation-header-tools summary').click();
  assert.equal(await chat.getByRole('button',{name:'Sources',exact:true}).isDisabled(),true);
  await page.keyboard.press('Escape');
  await composer.press('Meta+Enter');
  assert.deepEqual(posts,[]);
  await page.evaluate(async()=>{await window.workspace.close();});
  assert.deepEqual(await page.evaluate(id=>window.drafts.read('conversation-reading:'+id),id),{cursor:null,scrollTop:30,atEnd:false});
  await page.evaluate(()=>{window.opening=window.workspace.open('conversation');});
  await composer.waitFor();
  await page.waitForFunction(()=>document.querySelector('.conversation-fields')?.disabled===false);
  assert.equal(await composer.inputValue(),'Typed while history was waiting');
  assert.equal(await send.isDisabled(),true);
  reads.release();
  await chat.getByText('Synthetic prior chat history',{exact:true}).waitFor({state:'attached'});
  await page.waitForFunction(()=>document.querySelector('[data-workspace-kind=conversation]')?.getAttribute('aria-busy')==='false');
  assert.equal(await composer.inputValue(),'Typed while history was waiting');
  assert.equal(await send.isEnabled(),true);
  assert.deepEqual(posts,[]);
 });

 test(`${engine.name()}: a device shortcut opens chat directly and the responder picker preserves the draft`,async t=>{
  const f=await fixture(t,engine);await f.ready();
  f.app.agents.create(f.user.id,{name:'Synthetic acceptance Agent'},randomUUID());
  const contact=(name,kind,enabled=true)=>({id:randomUUID(),name,kind,revision:1,enabled,busy:false});
  f.app.agentTools.registerHost(f.user.id,f.app.store.authenticate(f.app.store.issueSession(f.user.id).token).hash,{
   host_id:randomUUID(),name:'Synthetic Mac',agents:[contact('Codex','codex'),contact('Codex','codex'),contact('Pi','pi'),contact('Paused Claude','claude',false)]
  });
  await f.page.reload();await f.ready();
  const sidebar=f.page.locator('[data-desktop-contacts]');
  const pi=sidebar.getByRole('button',{name:/^Pi Synthetic Mac/});
  await pi.waitFor();
  assert.equal(await sidebar.getByRole('button').count(),1,'only the remote device needs a shortcut');
  assert.equal(await f.page.locator('#sidebar-nav-conversation').count(),1);
  assert.equal(await pi.locator('img').evaluate(image=>image.complete&&image.naturalWidth>0),true);
  const primary=f.app.agents.sharedConversation(f.user.id);
  f.app.store.insertMessage(f.user.id,{conversation_id:primary.id,text:'What did I want to revisit this week?'});
  f.app.store.insertMessage(f.user.id,{conversation_id:primary.id,text:'You saved a note about making more room for reading.',agent_id:'tormie',agent_name:'Tormie'},'assistant');
  const routes=[];f.page.on('request',request=>routes.push(new URL(request.url()).pathname));
  await pi.click();
  const conversation=f.page.locator('[data-workspace-kind=conversation][aria-busy=false]');
  const composer=conversation.locator('.conversation-composer textarea');
  await conversation.getByRole('heading',{name:'With Pi',exact:true}).waitFor();
  await conversation.getByText('You saved a note about making more room for reading.',{exact:true}).waitFor();
  await composer.fill('Synthetic shortcut draft');
  await composer.evaluate(node=>window.shortcutComposer=node);
  const remainingReads=routes.length;
  await conversation.getByRole('combobox',{name:'Choose responder'}).selectOption('tormie');
  await conversation.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();
  assert.equal(await composer.evaluate(node=>node===window.shortcutComposer),true);
  assert.equal(await composer.inputValue(),'Synthetic shortcut draft');
  assert.equal(routes.some(path=>/\/(space|tasks)$/.test(path)),false);
  assert.deepEqual(routes.filter(path=>path.endsWith('/conversation')),['/api/v1/conversation']);
  assert.equal(routes.slice(remainingReads).some(path=>/\/(conversation|context)$/.test(path)),false);
  if(process.env.TORMIE_AGENT_EVIDENCE_DIR&&engine.name()==='webkit')
   await f.page.screenshot({path:join(process.env.TORMIE_AGENT_EVIDENCE_DIR,'webkit-direct-chat.png')});
  await conversation.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
  await f.page.getByRole('heading',{name:'Agent space',exact:true}).waitFor();
  await f.page.locator('[data-inspect-agent]').filter({hasText:'Synthetic acceptance Agent'}).waitFor();
  assert.equal(await f.page.locator('[data-inspect-agent]').filter({hasText:'Codex'}).count(),2);
  if(process.env.TORMIE_AGENT_EVIDENCE_DIR&&engine.name()==='webkit')
   await f.page.screenshot({path:join(process.env.TORMIE_AGENT_EVIDENCE_DIR,'webkit-agent-settings.png')});
 });

 test(`${engine.name()}: a newer Chat shortcut wins over a delayed directory navigation`,async t=>{
  const f=await fixture(t,engine);await f.ready();
  const {page,user,origin}=f;
  const title='Synthetic topic for navigation race';
  const response=await page.request.post(origin+'/api/v1/conversations',{
   data:{title,sources:[]},headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id},
  });
  assert.equal(response.status(),201);
  const {conversation:topic}=await response.json();
  f.app.store.insertMessage(user.id,{conversation_id:topic.id,text:'Synthetic topic history'});
  const shortcut=page.locator('#sidebar-nav-conversation');
  await shortcut.click();
  const main=page.getByRole('heading',{name:'With Tormie',exact:true});
  const composer=page.locator('.conversation-composer textarea');
  await main.waitFor();
  await page.locator('[data-workspace-kind=conversation][aria-busy=false]').waitFor();
  await composer.fill('Synthetic draft retained during navigation');
  const openedTopic=[];
  page.on('request',request=>{
   const url=new URL(request.url());
   if(url.searchParams.get('conversation_id')===topic.id)openedTopic.push(url.pathname);
  });
  await page.evaluate(async()=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const save=WorkspaceDrafts.prototype.save;
   const gate=new Promise(resolve=>window.releaseReading=resolve);
   let first=true;
   WorkspaceDrafts.prototype.save=async function(key,value){
    if(first&&key.startsWith('conversation-reading:')){
     first=false;
     window.readingHeld=true;
     await gate;
     const result=await save.call(this,key,value);
     window.readingSettled=true;
     return result;
    }
    return save.call(this,key,value);
   };
  });
  await page.getByRole('button',{name:'Chat history',exact:true}).click();
  await page.getByRole('button',{name:title,exact:true}).click();
  await page.waitForFunction(()=>window.readingHeld);
  const primaryRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/conversation');
  await shortcut.click();
  await primaryRequest;
  await page.locator('[data-workspace-kind=conversation][aria-busy=false]').waitFor();
  await page.evaluate(()=>releaseReading());
  await page.waitForFunction(()=>window.readingSettled);
  await paint(page);
  assert.deepEqual(openedTopic,[]);
  assert.equal(await main.isVisible(),true);
  assert.equal(await composer.inputValue(),'Synthetic draft retained during navigation');
 });

 test(`${engine.name()}: the Chat sidebar opens Main and preserves the Notes scope and side-chat draft`,async t=>{
  const f=await fixture(t,engine);await f.ready();
  const {page,app,user}=f;
  for(let index=0;index<30;index++)app.store.createRecord(user.id,{text:`Synthetic navigation note ${index} #Navigation`},randomUUID());
  const response=await page.request.post(f.origin+'/api/v1/conversations',{
   data:{title:'Synthetic navigation topic',sources:[]},
   headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id},
  });
  assert.equal(response.status(),201,await response.text());
  const {conversation:topic}=await response.json();
  app.store.createMessage(user.id,{conversation_id:topic.id,text:'Synthetic previous message'},randomUUID());
  const sidebar=page.locator('#sidebar-nav-conversation');
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  const feed=page.getByRole('region',{name:'Saved notes'});
  await search.fill('Synthetic navigation note');
  await feed.getByText('Synthetic navigation note 29',{exact:false}).waitFor();
  await page.locator('[data-record-tag]').first().click();
  const scope=page.locator('[data-note-filter-status]');
  await scope.waitFor();
  const activeTag=await scope.innerText();
  assert.match(activeTag,/^#/);
  await page.setViewportSize({width:1920,height:1072});
  // The previous search and the incoming tag scope display the same rows.
  // The old list stays visible but inert until the first tag page commits.
  await page.locator('[data-pending-scope]').waitFor({state:'detached'});
  await feed.getByText('Synthetic navigation note 29',{exact:false}).waitFor();
  const scroll=await feed.evaluate(node=>{
   node.scrollTop=600;
   return node.scrollTop;
  });
  assert.ok(scroll>300,'the loaded tag scope has a real reading position to restore');
  const writes=[];
  page.on('request',request=>{if(request.method()==='POST'&&/\/(conversations|messages)$/.test(new URL(request.url()).pathname))writes.push(request.url());});

  await sidebar.click();
  const dialog=page.locator('.web-conversations-page[open]');
  await dialog.waitFor();
  assert.equal(await sidebar.getAttribute('aria-current'),'page');
  await dialog.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Chat history',exact:true}).click();
  await dialog.locator('.conversation-directory').getByRole('button',{name:topic.title,exact:true}).click();
  await dialog.getByRole('heading',{name:topic.title,exact:true}).waitFor();
  const draft=dialog.locator('.conversation-composer textarea');
  await draft.fill('Synthetic unsent draft 中文');
  await draft.press('Meta+k');
  await feed.waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
  assert.equal(await search.evaluate(node=>node===document.activeElement),true);
  assert.equal(await search.inputValue(),'Synthetic navigation note');
  assert.equal(await scope.isVisible(),true);
  assert.equal(await scope.innerText(),activeTag);
  assert.equal(await feed.evaluate(node=>node.scrollTop),scroll);
  assert.equal(await sidebar.getAttribute('aria-current'),'page');
  assert.equal(await dialog.evaluate(node=>node.inert&&node.hasAttribute('data-desktop-notes-search')),true);
  await search.press('Escape');
  await page.waitForFunction(()=>document.activeElement?.matches('.conversation-composer textarea'));
  assert.equal(await draft.inputValue(),'Synthetic unsent draft 中文');
  await page.locator('#sidebar-nav-records').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#sidebar-nav-records').getAttribute('aria-current'),'page');
  await sidebar.click();
  await dialog.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Chat history',exact:true}).click();
  await dialog.locator('.conversation-directory').getByRole('button',{name:topic.title,exact:true}).click();
  await dialog.getByRole('heading',{name:topic.title,exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic unsent draft 中文');
  assert.equal(await sidebar.getAttribute('aria-current'),'page');
  assert.deepEqual(writes,[]);
 });

 test(`${engine.name()}: Notes search returns focus to the existing note discussion draft on Escape`,async t=>{
  const f=await fixture(t,engine);await f.ready();const {page}=f;
  await page.locator('[data-capture-rest]').click();
  const capture=page.getByRole('textbox',{name:'New record',exact:true});
  await capture.fill('Synthetic retained Notes draft.');
  const card=page.locator('[data-record]').first();await card.hover();
  await card.getByRole('button',{name:'Note actions',exact:true}).click();
  await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
  const discussion=page.getByRole('dialog',{name:'Note discussion',exact:true});
  const draft=discussion.locator('.conversation-composer textarea');await draft.waitFor();
  await draft.fill('Synthetic unsent discussion draft.');await draft.press('Meta+k');
  const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
  await search.press('Escape');
  await page.waitForFunction(()=>document.activeElement?.matches('.conversation-composer textarea'));
  assert.equal(await draft.evaluate(node=>node===document.activeElement),true);
  assert.equal(await draft.inputValue(),'Synthetic unsent discussion draft.');
  assert.equal(await page.getByRole('searchbox',{name:'Search Notes',exact:true}).evaluate(node=>node===document.activeElement),false);
  await discussion.getByRole('button',{name:'Back to note',exact:true}).click();
  assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic retained Notes draft.');
 });

 for(const draftFormat of ['current','legacy'])test(`${engine.name()}: new activity cannot displace a ${draftFormat} unsent daily draft`,async t=>{
  const f=await fixture(t,engine);await f.ready();
  const {page,app,user}=f;
  const daily=app.store.primaryConversation(user.id);
  await page.evaluate(async({userID,conversationID})=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const storage=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:userID,generation:1})});
   await storage.save('account-conversation:'+conversationID,{text:'Synthetic legacy daily draft'});
   await storage.close();
  },{userID:user.id,conversationID:draftFormat==='legacy'?'tormie':daily.id});
  const response=await page.request.post(f.origin+'/api/v1/conversations',{
   data:{title:'Synthetic newer topic',sources:[]},
   headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id},
  });
  assert.equal(response.status(),201,await response.text());
  const {conversation}=await response.json();
  app.store.createMessage(user.id,{conversation_id:conversation.id,text:'Synthetic remote activity'},randomUUID());
  await agent(page);
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic legacy daily draft');
 });

 test(`${engine.name()}: cold navigation stays usable while imported desktop styles load`,async t=>{
  const held=gate(),release=gate();t.after(()=>release.release());
  const f=await fixture(t,engine,{before:async page=>page.route('**/desktop-application-base.css',async route=>{held.release();await release.promise;await route.continue();})});
  await held.promise;await paint(f.page);
  assert.equal(await f.page.locator('[data-desktop-application]').count(),0,'unstyled workspace must not be exposed');
  // Inspect the painted opening while the stylesheet is still held.
  const opening=await f.page.evaluate(()=>{
   const status=document.querySelector('#application [role="status"]');
   if(!status)return null;
   const {width,height}=status.getBoundingClientRect();
   const {display,visibility}=getComputedStyle(status);
   return width>0&&height>0&&display!=='none'&&visibility==='visible'?status.textContent.trim():null;
  });
  assert.equal(opening,'Opening workspace…');
  release.release();await f.ready();assert.equal(await f.page.locator('.shell.desktop-surface').isVisible(),true);
 });
 test(`${engine.name()}: a failed imported stylesheet has a recoverable opening state`,async t=>{
  let failed=false;const f=await fixture(t,engine,{entry:'/ready-harness',before:async(page,identity)=>{
   await page.route('**/desktop-application-base.css',async route=>{if(!failed){failed=true;await route.abort();}else await route.continue();});
   await page.route('**/ready-harness',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML(identity,{desktop:true})}));
  }});
  const retry=f.page.locator('#application').getByRole('button',{name:'Try again',exact:true});
  await Promise.race([retry.waitFor(),f.ready().then(()=>{throw Error('A failed imported stylesheet was accepted.');})]);
  assert.equal(await f.page.locator('[data-desktop-application]').count(),0);
  assert.equal(await f.page.evaluate(()=>window.readyResult),'pending');await retry.click();await f.ready();await f.page.waitForFunction(()=>window.readyResult==='resolved');assert.equal(await f.page.locator('.shell.desktop-surface').isVisible(),true);await f.page.evaluate(()=>window.desktop.dispose());
 });
 test(`${engine.name()}: delayed conversation results preserve search text, focus and composition`,async t=>{
  const f=await fixture(t,engine);await f.ready();await agent(f.page);const held=gate(),release=gate();t.after(()=>release.release());
  await f.page.route('**/api/v1/conversations?**',async route=>{if(new URL(route.request().url()).searchParams.get('q')==='first'){held.release();await release.promise;}await route.continue();});
  const input=f.page.getByRole('searchbox',{name:'Search chats',exact:true});await input.fill('first');await input.press('Enter');await held.promise;
  await input.fill('后续中文 😀');await input.evaluate(node=>{window.retainedSearch=node;node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中文'}));});
  const response=f.page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='first');release.release();await (await response).finished();await paint(f.page);
  assert.equal(await input.inputValue(),'后续中文 😀');assert.equal(await input.evaluate(node=>node===window.retainedSearch&&node===document.activeElement),true);
  await input.evaluate(node=>node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文'})));
 });
 test(`${engine.name()}: a departed conversation cannot report its late failure on Settings`,async t=>{
  const held=gate(),release=gate();t.after(()=>release.release());const f=await fixture(t,engine);await f.ready();
  await f.page.route('**/api/v1/conversation',async route=>{held.release();await release.promise;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'synthetic_stale',message:'Synthetic departed conversation failed'}})});});
  await f.page.locator('#sidebar-nav-conversation').click();await held.promise;
  await f.page.locator('#accountButton').click();await f.page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();
  const response=f.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/conversation');release.release();await (await response).finished();await paint(f.page);
  assert.equal(await f.page.locator('[data-workspace-kind=settings]').count(),1);
  assert.equal(await f.page.locator('[data-desktop-status]').textContent(),'');assert.equal(await f.page.locator('[data-workspace-error]').count(),0);
 });
 test(`${engine.name()}: reopening a conversation ignores the old directory failure`,async t=>{
  const held=gate(),release=gate();let first=true;t.after(()=>release.release());const f=await fixture(t,engine);await f.ready();
  await f.page.route('**/api/v1/conversations?**',async route=>{if(!first||new URL(route.request().url()).searchParams.get('limit')!=='30'){await route.continue();return;}first=false;held.release();await release.promise;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'synthetic_stale_directory',message:'Synthetic superseded directory failed'}})});});
  await f.page.locator('#sidebar-nav-conversation').click();await f.page.getByRole('button',{name:'Chat history',exact:true}).click();await held.promise;await f.page.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();await f.page.locator('.conversation-composer textarea').evaluate(node=>window.previousComposer=node);
  await f.page.locator('#sidebar-nav-conversation').click();await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')&&document.querySelector('.conversation-composer textarea')!==window.previousComposer);await f.page.getByRole('button',{name:'Chat history',exact:true}).click();await f.page.getByRole('searchbox',{name:'Search chats',exact:true}).waitFor();
  const response=f.page.waitForResponse(r=>new URL(r.url()).searchParams.get('limit')==='30'&&r.status()===503);release.release();await (await response).finished();await paint(f.page);
  assert.equal(await f.page.locator('.discussion-workspace>[role=status]').textContent(),'');
 });
 test(`${engine.name()}: an obsolete Previous conversation cannot reopen Agents over Settings`,async t=>{
  const held=gate(),release=gate();t.after(()=>release.release());
  const f=await fixture(t,engine,{entry:'/transition-harness',before:async(page,{user,origin})=>{
   await page.route('**/workspace-conversations.mjs',async route=>{held.release();await release.promise;await route.continue();});
   await page.route('**/transition-harness',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML({origin,user})}));
  }});
  await f.page.locator('body[data-harness-ready=true]').waitFor({state:'attached'});await f.page.locator('[data-previous-conversation]').click();await held.promise;
  await f.page.evaluate(()=>window.workspace.open('settings'));assert.equal(await f.page.locator('[data-workspace-kind=settings]').count(),1);
  release.release();await f.page.evaluate(()=>import('/workspace-conversations.mjs'));await paint(f.page);
  assert.equal(await f.page.locator('[data-workspace-kind=settings]').count(),1,'newest navigation remains selected');
  await f.page.evaluate(()=>window.workspace.retire());
 });
 test(`${engine.name()}: reopening Agent settings supersedes a close waiting for its draft`,async t=>{
  const f=await fixture(t,engine,{entry:'/inspector-harness',before:async(page,identity)=>{
   await page.route('**/inspector-harness',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML(identity,{initial:'conversation'})}));
  }});
  const {page}=f;
  await page.locator('body[data-harness-ready=true]').waitFor({state:'attached'});
  await page.evaluate(async()=>{await window.workspace.open('agent');});
  const inspector=page.locator('[data-agent-inspector]');
  const name=inspector.getByRole('textbox',{name:'Name',exact:true});
  await inspector.locator('[data-profile-disclosure=profile] > summary').click();
  await name.waitFor();
  await page.evaluate(async()=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const save=WorkspaceDrafts.prototype.save;
   const heldWrite=new Promise(resolve=>{window.releaseAgentSettingsWrite=resolve;});
   WorkspaceDrafts.prototype.save=async function(key,value){
    if(key==='agent-space:tormie'){window.agentSettingsWritePending=true;await heldWrite;}
    return save.call(this,key,value);
   };
  });
  await name.fill('Synthetic retained Agent name');
  await page.waitForFunction(()=>window.agentSettingsWritePending);
  await inspector.getByRole('button',{name:'Close Agent space',exact:true}).click();
  await page.evaluate(async()=>{
   const reopened=window.workspace.open('agent');
   window.releaseAgentSettingsWrite();
   await reopened;
  });
  assert.equal(await inspector.count(),1);
  await inspector.locator('[data-profile-disclosure=profile] > summary').click();
  assert.equal(await name.inputValue(),'Synthetic retained Agent name');
  await page.evaluate(()=>window.workspace.retire());
 });

 test(`${engine.name()}: an Inspector note watch keeps its exact version and existing paused draft`,{timeout:30000},async t=>{
  const spaceReads=Array.from({length:2},()=>({started:gate(),response:gate()}));
  const tasksRequested=gate(),tasksResponse=gate();
  let spaceRead=0,taskReads=0,writes=0;
  t.after(()=>{spaceReads.forEach(read=>read.response.release());tasksResponse.release();});
  const f=await fixture(t,engine,{entry:'/note-watch-harness',before:async(page,identity)=>{
   await page.route('**/note-watch-harness',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML(identity,{initial:'conversation'})}));
  }});
  const {page}=f;
  await page.locator('body[data-harness-ready=true]').waitFor({state:'attached'});
  await page.route('**/api/v1/agents/tormie/space',async route=>{
   const read=spaceReads[spaceRead++];
   if(read){read.started.release();await read.response.promise;}
   await route.continue();
  });
  await page.route('**/api/v1/agents/tormie/tasks',async route=>{
   if(route.request().method()!=='GET')writes++;
   else if(++taskReads===1){tasksRequested.release();await tasksResponse.promise;}
   await route.continue();
  });
  const source={record_id:randomUUID(),version:7,coordinate:'derived_transcript'};
  await page.evaluate(taskSource=>{window.watchOpen=window.workspace.open('agent',{tab:'tasks',taskSource});},source);
  await spaceReads[0].started.promise;
  await page.locator('[data-refresh]').click();
  await spaceReads[1].started.promise;
  spaceReads[0].response.release();
  await page.evaluate(()=>window.watchOpen);
  spaceReads[1].response.release();
  await tasksRequested.promise;
  await page.getByText('Loading scheduled tasks…',{exact:true}).waitFor();
  tasksResponse.release();
  const editor=page.locator('[data-task]');
  await editor.getByRole('heading',{name:'New paused task',exact:true}).waitFor();
  const mode=editor.getByRole('combobox');
  assert.equal(await editor.getByText('Transcript · version 7',{exact:true}).count(),1);
  assert.equal(await mode.inputValue(),'watch');
  await editor.getByLabel('Task title',{exact:true}).fill('Synthetic existing draft');
  await mode.selectOption('exact');
  await page.evaluate(taskSource=>window.workspace.open('agent',{tab:'tasks',taskSource}),{...source,version:8});
  await page.getByText('Finish the existing task draft before starting a new note watch.',{exact:true}).waitFor();
  assert.equal(await editor.getByLabel('Task title',{exact:true}).inputValue(),'Synthetic existing draft');
  assert.equal(await mode.inputValue(),'exact');
  assert.equal(await editor.getByText('Transcript · version 7',{exact:true}).count(),1);
  assert.equal(await editor.getByText('Transcript · version 8',{exact:true}).count(),0);
  await page.evaluate(async()=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const read=WorkspaceDrafts.prototype.read;
   WorkspaceDrafts.prototype.read=async function(key){
    if(key==='agent-space:tormie'){WorkspaceDrafts.prototype.read=read;throw new Error('Synthetic draft read error');}
    return read.call(this,key);
   };
  });
  await page.evaluate(taskSource=>window.workspace.open('agent',{tab:'tasks',taskSource}),{...source,version:9});
  await page.getByText('The saved draft could not be read. Reopen Agent space to try again.',{exact:true}).waitFor();
  assert.equal(await editor.count(),0);
  await page.evaluate(taskSource=>window.workspace.open('agent',{tab:'tasks',taskSource}),{...source,version:10});
  assert.equal(await editor.getByLabel('Task title',{exact:true}).inputValue(),'Synthetic existing draft');
  assert.equal(await editor.getByText('Transcript · version 7',{exact:true}).count(),1);
  assert.equal(writes,0);
  await page.evaluate(()=>window.workspace.retire());
 });
 test(`${engine.name()}: a departed Inspector ignores a late module failure`,async t=>{
  const held=gate(),release=gate();t.after(()=>release.release());
  const f=await fixture(t,engine,{entry:'/inspector-harness',before:async(page,identity)=>{
   await page.route('**/agent-workspace.mjs',async route=>{held.release();await release.promise;await route.abort();});
   await page.route('**/inspector-harness',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:harnessHTML(identity,{initial:'conversation'})}));
  }});
  await f.page.locator('body[data-harness-ready=true]').waitFor({state:'attached'}).catch(async error=>{throw Error(error.message+' '+JSON.stringify(await f.page.evaluate(()=>({calls:window.harnessCalls,body:document.body.innerText}))))});
  await f.page.evaluate(()=>{window.inspectorOutcome='pending';window.workspace.open('agent').then(()=>window.inspectorOutcome='ignored',()=>window.inspectorOutcome='rejected');});await held.promise;
  await f.page.evaluate(()=>window.workspace.open('settings'));release.release();await f.page.waitForFunction(()=>window.inspectorOutcome!=='pending');
  assert.equal(await f.page.evaluate(()=>window.inspectorOutcome),'ignored');assert.equal(await f.page.locator('[data-workspace-kind=settings]').count(),1);assert.equal(await f.page.locator('[data-workspace-error]').count(),0);await f.page.evaluate(()=>window.workspace.retire());
 });
 test(`${engine.name()}: Unicode originals and unsent drafts stay intact across repeated navigation`,async t=>{
  const f=await fixture(t,engine);await f.ready();await f.page.locator('[data-capture-rest]').click();const capture=f.page.getByRole('textbox',{name:'New record',exact:true});const draft='Synthetic unsent 中文 😀 café';await capture.fill(draft);
  for(let i=0;i<3;i++){await agent(f.page);await f.page.locator('#sidebar-nav-records').click();await capture.waitFor();assert.equal(await capture.innerText(),draft);}
  const bodies=await f.page.locator('[data-record-text],.record-body').allTextContents();assert.ok(bodies.some(text=>text.includes(f.text)));
  assert.equal(await f.page.locator('body').evaluate(node=>node.textContent.includes('\uFFFD')),false);
 });
 test(`${engine.name()}: deletion confirms signed-out state without another logout request`,async t=>{
  const {app,page,user,ready}=await fixture(t,engine);
  await ready();
  await page.locator('#accountButton').click();
  await page.getByRole('button',{name:'Delete account…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Delete your account?',exact:true});
  const revokedRead=gate();
  let deleting=false,sentRevocation=false,logoutCalls=0;
  const cleanupPending=engine===chromium;
  page.on('request',request=>{
   if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/auth/logout')logoutCalls++;
  });
  await page.route('**/api/v1/records?*',async route=>{
   if(!deleting||sentRevocation)return route.continue();
   sentRevocation=true;
   await route.fulfill({status:401,json:{error:{code:'session_required',message:'Synthetic concurrent session revocation'}}});
   revokedRead.release();
  });
  await page.route('**/api/v1/auth/account',async route=>{
   const response=await route.fetch();
   const data=await response.json();
   if(!response.ok())return route.fulfill({response});
   deleting=true;
   // A foreground poll can observe revoked authority before the explicit
   // deletion response arrives. The receipt still owns signed-out navigation.
   let timer;
   try { await Promise.race([revokedRead.promise,new Promise(resolve=>{timer=setTimeout(resolve,6500);})]); }
   finally { clearTimeout(timer); }
   await route.fulfill({response,json:{...data,...(cleanupPending?{originals_cleanup_pending:true}:{})}});
  });
  await dialog.getByRole('textbox',{name:'Type DELETE to confirm',exact:true}).fill('DELETE');
  await dialog.getByRole('button',{name:'Delete account',exact:true}).click();
  await page.locator('#authForm').waitFor();
  const notice='Account deleted. All Tormie sessions and API tokens are revoked.'+
   (cleanupPending?' Original-file cleanup will retry automatically.':'');
  await page.getByRole('status').filter({hasText:notice}).waitFor();
  assert.equal(await page.getByText('Your session ended. Sign in to continue.',{exact:true}).count(),0);
  assert.equal(sentRevocation,true);
  assert.equal(logoutCalls,0);
  assert.throws(()=>app.store.publicUser(user.id),error=>error.status===401);
 });
 test(`${engine.name()}: a deletion receipt signs out after Settings retires`,async t=>{
  const notes=gate(),deleteStarted=gate(),sendDelete=gate();
  t.after(()=>{notes.release();sendDelete.release();});
  const {app,page,user}=await fixture(t,engine,{entry:'/?view=chat',before:async page=>{
   await page.route('**/api/v1/records?*',async route=>{await notes.promise;await route.continue();});
   await page.route('**/api/v1/auth/account',async route=>{
    deleteStarted.release();
    await sendDelete.promise;
    await route.continue();
   });
  }});
  await page.locator('#accountButton').click();
  await page.getByRole('button',{name:'Delete account…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Delete your account?',exact:true});
  await dialog.getByRole('textbox',{name:'Type DELETE to confirm',exact:true}).fill('DELETE');
  await dialog.getByRole('button',{name:'Delete account',exact:true}).click();
  await deleteStarted.promise;
  notes.release();
  await dialog.waitFor({state:'detached'});
  const receipt=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname==='/api/v1/auth/account');
  sendDelete.release();
  assert.equal((await (await receipt).json()).deleted,true);
  assert.throws(()=>app.store.publicUser(user.id),error=>error.status===401);
  await page.locator('#authForm').waitFor({timeout:5000});
  await page.getByRole('status').filter({hasText:'Account deleted. All Tormie sessions and API tokens are revoked.'}).waitFor();
 });
}

test('Mac Chat can inspect, correct and forget the Memory cited by a reply without changing the reply',async t=>{
 const {page,app,user}=await fixture(t,webkit,{entry:'/memory-review',before:async(page,identity)=>{
   await page.route('**/memory-review',route=>route.fulfill({contentType:'text/html; charset=utf-8',
    body:harnessHTML(identity,{initial:null,source:'macos',hostNavigation:true})}));
 }});
 const {memoryRevision}=await import('../../server/conversation-evidence.mjs');
 const item={id:randomUUID(),title:'Writing style',text:'Use long paragraphs.',enabled:true,sources:[]};
 const saved=app.agents.spaces.save(user.id,{expected_version:0,profile:{name:'Tormie'},memory:[item]},randomUUID());
 const conversation_id=app.agents.sharedConversation(user.id).id;
 const reply=app.store.insertMessage(user.id,{conversation_id,text:'Synthetic reply about writing.'},'assistant');
 const input={agent_id:'tormie',memory_space_version:saved.version,memory_manifest:[
   {agent_id:'tormie',item_id:item.id,revision:memoryRevision(item)}]};
 const stamp=new Date().toISOString();
 app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
   .run(randomUUID(),user.id,conversation_id,JSON.stringify(input),reply.id,stamp,stamp);
 await page.locator('body[data-harness-ready]').waitFor({state:'attached'});
 await page.evaluate(()=>window.workspace.open('conversation'));
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 await page.getByText('Synthetic reply about writing.',{exact:true}).first().waitFor();
 await page.locator('.conversation-header-tools summary').click();
 await click('Sources');
 await click('Memory used for this reply');
 await click('Review Memory');
 const memory=page.locator('.discussion-memory');
 await memory.getByText('Saved now and used in this reply').waitFor();
 assert.equal(await memory.getByText(item.text,{exact:true}).count(),1);
 assert.equal(await memory.locator('details').count(),0);
 await click('Edit');
 await page.getByRole('textbox',{name:'Edit saved memory'}).fill('Use short paragraphs.');
 await click('Save changes');
 const view=page.locator('.discussion-memory');
 await view.getByText('Used in this reply',{exact:true}).waitFor();
 assert.equal(await view.getByText('Use short paragraphs.',{exact:true}).count(),1);
 assert.equal(await view.locator('summary').count(),0);
 await view.getByText(item.text,{exact:true}).waitFor();
 assert.equal(app.agents.spaces.get(user.id).memory[0].text,'Use short paragraphs.');
 await click('Forget');
 await click('Cancel');
 assert.equal(app.agents.spaces.get(user.id).memory.length,1);
 await click('Forget');
 await click('Forget memory');
 await view.getByText(/Forgotten[.]/).waitFor();
 await view.getByText('Other changes').click();
 await view.getByText('Use short paragraphs.',{exact:true}).waitFor();
 assert.equal(await view.getByText(item.text,{exact:true}).count(),1);
 assert.deepEqual(app.agents.spaces.get(user.id).memory,[]);
 await click('Back to reply');
 const panel=page.locator('.discussion-inspection');
 await panel.getByText(item.text,{exact:true}).waitFor();
 await panel.getByText('Synthetic reply about writing.',{exact:true}).waitFor();
});

test('Web Notes shares one writer and saves attachments and location on the same card',async t=>{
 const {page,app,user,text,ready}=await fixture(t,chromium);
 await ready();
 const rest=page.locator('[data-capture-rest]');
 const writer=page.locator('#captureForm');
 assert.ok(await rest.isVisible());
 assert.equal(await writer.isVisible(),false);
 assert.equal(await page.locator('[data-desktop-references]').isVisible(),false);
 assert.equal(await page.locator('[data-mac-compose]').count(),0);
 await rest.click();
 const input=writer.getByRole('textbox',{name:'New record',exact:true});
 await input.fill('Synthetic independent draft');
 await page.getByRole('button',{name:'Close editor',exact:true}).click();
 await rest.getByText('Synthetic independent draft').waitFor();
 await rest.click();
 assert.equal(await input.innerText(),'Synthetic independent draft');
 const card=page.locator('.note-card').first();
 const id=await card.getAttribute('data-record');
 await card.locator('.record-body').dblclick();
 const edit=card.locator('[data-inline-editor]');
 await edit.getByRole('button',{name:'Add location'}).click();
 const place=edit.getByLabel('Place name or address',{exact:true});
 await place.fill('Synthetic pier');
 await place.press('Enter');
 await edit.locator('[data-place-edit]').getByText('Synthetic pier').waitFor();
 const selectionError=page.getByText('This file is empty. Choose another original.',{exact:true});
 const picker=edit.getByLabel('Choose original files',{exact:true});
 await picker.setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
 await edit.locator('.capture-media-status').filter({hasText:'This file is empty'}).waitFor();
 assert.equal(await selectionError.count(),1);
 await picker.setInputFiles({
  name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic bytes'),
 });
 await edit.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 assert.equal(await selectionError.count(),0);
 await edit.getByRole('button',{name:'Save changes'}).click();
 await card.locator('.record-body').waitFor();
 const {record:saved}=app.store.getRecord(user.id,id);
 assert.equal(saved.version,2);
 assert.equal(saved.text,text);
 assert.equal(saved.assets[0].filename,'synthetic.txt');
 assert.equal(saved.meta.capture_context.place_text,'Synthetic pier');
 assert.equal(await input.innerText(),'Synthetic independent draft');
 await page.reload();
 await page.locator('[data-record="'+id+'"]').getByText('Synthetic pier',{exact:true}).waitFor();
 assert.equal((await input.innerText()).trim(),'Synthetic independent draft');
});

test('Web inline transcription waits for the saved edit and only requests the selected audio',async t=>{
 const {page,app,user,ready}=await fixture(t,chromium);
 await ready();
 const card=page.locator('.note-card').first();
 const id=await card.getAttribute('data-record');
 const admissions=[];
 await page.route('**/api/v1/records/*/transcription',route=>{
  const {record}=app.store.getRecord(user.id,id);
  admissions.push({body:route.request().postDataJSON(),record});
  return route.fulfill({json:{record,job:{id:randomUUID()}}});
 });
 await card.locator('.record-body').dblclick();
 const edit=card.locator('[data-inline-editor]');
 const audio=Buffer.alloc(1644);
 audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);
 audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
 audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);
 audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
 // File injection bypasses normal pointer checks. Wait for restoration to
 // release the media slot before supplying files, then select the second row.
 await edit.locator('[data-inline-media]:not([inert])').waitFor({state:'attached'});
 await edit.getByLabel('Choose original files',{exact:true}).setInputFiles([
  {name:'silent.wav',mimeType:'audio/wav',buffer:audio},
  {name:'selected.wav',mimeType:'audio/wav',buffer:Buffer.concat([audio.subarray(0,-1),Buffer.from([1])])},
 ]);
 const row=edit.locator('.capture-audio-draft').nth(1);
 await row.getByRole('button',{name:'Audio options'}).click();
 await row.getByRole('button',{name:'Transcribe after saving'}).click();
 await edit.locator('[data-transcription-requested]').waitFor();
 assert.equal(admissions.length,0);
 await edit.getByRole('button',{name:'Save changes'}).click();
 await card.locator('.record-body').waitFor();
 assert.equal(admissions.length,1);
 const [{body,record}]=admissions;
 assert.equal(record.version,2);
 assert.equal(record.assets.length,2);
 assert.ok(record.updated_at, 'the selected audio belongs to a timestamped saved edition');
 assert.deepEqual(body,{expected_version:2,expected_updated_at:record.updated_at,
  asset_ids:[record.assets.find(asset=>asset.filename==='selected.wav').id]});
});

test('Desktop re-transcription sends a card Chat turn and auto-publishes unedited words',async t=>{
 const {page,app,user,ready}=await fixture(t,chromium);
 await ready();
 const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
 grantSyntheticProcessing(app,user);
 const asset=randomUUID();
 app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(asset,user.id,'f'.repeat(64),'synthetic.wav','audio/wav',64,'/synthetic/voice.wav',new Date().toISOString());
 const note=app.store.createRecord(user.id,{kind:'audio',text:'Synthetic earlier transcript.',assets:[asset],
  meta:{text_layer:'derived_transcript',transcript:{derived:true,provider:'doubao',original_asset_id:asset}}},randomUUID());
 let calls=0;
 app.voiceJobs.recognize=async()=>{calls++;return {text:'Synthetic updated transcript.',provider:'doubao',derived:true};};
 await page.route('**/assets/*/waveform',route=>route.fulfill({json:{waveform:{status:'complete',duration_seconds:92,peaks:Array.from({length:160},(_,i)=>0.2+0.6*Math.abs(Math.sin(i)))}}}));
 await page.reload();
 const card=page.locator('[data-record="'+note.id+'"].note-card');
 const options=card.getByRole('button',{name:'Audio options'});
 await options.click();
 await card.getByRole('button',{name:'Transcribe again'}).click();
 const pane=page.locator('.card-discussion-pane');
 await pane.getByText('Transcribe this recording again.',{exact:true}).waitFor();
 await pane.getByText('I updated the transcript on this note.',{exact:true}).waitFor();
 await pane.locator('textarea[name=message]').waitFor();
 assert.equal(await pane.getByRole('button',{name:'Accept'}).count(),0);
 assert.equal(await card.locator('.voice-options pre:visible').count(),0);
 if(process.env.TORMIE_SYNTHETIC_REVIEW_SCREENSHOT)await page.screenshot({path:process.env.TORMIE_SYNTHETIC_REVIEW_SCREENSHOT});
 await card.getByText('Synthetic updated transcript.',{exact:true}).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,2);
 assert.equal(calls,1);
});

test('WebKit resumes a pending transcript and refreshes a long merge if the note changes',async t=>{
 let merges=0,recognitions=0;
 const model=async(url,options)=>{
  assert.ok(String(url).endsWith('/chat/completions'));
  const input=JSON.parse(JSON.parse(options.body).messages[1].content);
  merges++;
  const text=input.saved_transcript+'\n\n'+input.new_selected_words;
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({text})}}]});
 };
 const {page,app,user,ready}=await fixture(t,webkit,{model});
 await ready();
 // The writer can be ready before the initial Notes and calendar reads finish.
 // Reloading mid-read makes WebKit report the cancelled requests as page errors.
 await page.waitForLoadState('networkidle');
 const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
 grantSyntheticProcessing(app,user);
 const asset=randomUUID(),words='Synthetic recording. '.repeat(200).trim();
 app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(asset,user.id,'e'.repeat(64),'synthetic.wav','audio/wav',64,'/synthetic/voice.wav',new Date().toISOString());
 const note=app.store.createRecord(user.id,{kind:'audio',text:'Synthetic spelling.',assets:[asset],
  meta:{text_layer:'derived_transcript',transcript:{derived:true,provider:'doubao',original_asset_id:asset}}},randomUUID());
 const edit=(text,expected_version)=>app.store.updateRecord(user.id,note.id,{expected_version,text},randomUUID());
 edit('Synthetic correction.',1);
 app.voiceJobs.recognize=async()=>{recognitions++;return {text:words,provider:'doubao',derived:true};};
 app.voiceJobs.submit(user.id,note.id,{asset_id:asset,expected_version:2},randomUUID());
 await page.route('**/assets/*/waveform',route=>route.fulfill({json:{waveform:{status:'complete',duration_seconds:92,peaks:[0.2,0.6,0.1]}}}));
 await page.reload();
 const card=page.locator('[data-record="'+note.id+'"].note-card');
 const panel=page.locator('.card-discussion-pane .message.assistant .transcript-review');
 const open=async()=>{
  await card.getByRole('button',{name:'Audio options'}).click();
  assert.equal(await card.locator('.voice-options pre:visible').count(),0);
  await card.getByRole('button',{name:'Review in Tormie'}).click();
  await panel.getByText(/Synthetic correction/).waitFor();
 };
 await open();
 const composer=page.locator('.card-discussion-pane textarea[name=message]');
 await composer.fill('Synthetic unsent follow-up.');
 await page.locator('.card-discussion-pane .conversation-back').click();
 await panel.waitFor({state:'hidden'});
 await open();
 assert.equal(await composer.inputValue(),'Synthetic unsent follow-up.');
 assert.equal(await page.locator('.card-discussion-pane .message.user').count(),1);
 assert.equal(merges,2);
 const confirm=panel.getByRole('button',{name:'Accept'});
 if(process.env.TORMIE_SYNTHETIC_MERGE_SCREENSHOT)await page.screenshot({path:process.env.TORMIE_SYNTHETIC_MERGE_SCREENSHOT});
 assert.ok(await confirm.evaluate(button=>button.getBoundingClientRect().bottom<=innerHeight));
 edit('Synthetic latest correction.',2);
 await confirm.click();
 // A stale decision may read the latest transcript, but may not charge for
 // another comparison or apply anything to words the reader has not seen.
 await panel.getByText('Latest saved transcript', {exact:true}).waitFor();
 await panel.getByText(/Synthetic latest correction/).waitFor();
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,3);
 assert.equal(await confirm.count(),0);
 assert.equal(merges,2);
 assert.equal(recognitions,1);
 await panel.getByRole('button',{name:'Check latest edits',exact:true}).click();
 await confirm.waitFor();
 assert.match(await panel.locator('.transcript-preview').textContent(),/Synthetic latest correction/);
 assert.match(await panel.locator('.transcript-preview').textContent(),/Synthetic recording/);
 assert.equal(merges,4);
 assert.equal(app.store.getCurrentRecord(user.id,note.id).version,3);
 assert.ok(await confirm.evaluate(button=>button.getBoundingClientRect().bottom<=innerHeight));
 await confirm.click();
 await panel.waitFor({state:'hidden'});
 const saved=app.store.getCurrentRecord(user.id,note.id);
 assert.equal(saved.text,'Synthetic latest correction.\n\n'+words);
 assert.equal(saved.version,4);
 assert.equal(merges,4);
 assert.equal(recognitions,1);
});
