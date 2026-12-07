'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {withoutDesktopSessionContract}=require('./helpers/legacy-capabilities.cjs');

test('the verified session opens the shared desktop before public discovery and retains the active editor',async t=>{
 const [{createApplication},{configuration},{createPreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'tormie-verified-desktop-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const server=createPreviewServer({application:app});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});
 const context=await browser.newContext({viewport:{width:1280,height:1000},serviceWorkers:'block'});
 const page=await context.newPage();
 page.setDefaultTimeout(15000);
 let releaseConfig;
 const pendingConfig=new Promise(resolve=>releaseConfig=resolve);
 const errors=[],legacyAssets=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{
  if(new URL(request.url()).pathname==='/assistant-ui.generated.mjs')legacyAssets.push(request.url());
 });
 t.after(async()=>{
  releaseConfig();
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await app.close();
  await rm(directory,{recursive:true,force:true});
  assert.deepEqual(errors,[]);
 });
 const registration=await context.request.post(origin+'/api/v1/auth/email/register',{data:{
  email:'synthetic-verified-desktop@example.invalid',password:'synthetic-password',client:'web',
 }});
 assert.equal(registration.status(),201);
 const signed=await registration.json();
 const configured=await (await context.request.get(origin+'/api/v1/config')).json();
 const session=await (await context.request.get(origin+'/api/v1/auth/session')).json();
 const login=await (await context.request.post(origin+'/api/v1/auth/email/login',{data:{
  email:'synthetic-verified-desktop@example.invalid',password:'synthetic-password',client:'web',
 }})).json();
 const workspace={capabilities:configured.capabilities,voice:configured.voice};
 assert.equal(workspace.capabilities.desktop_application,true);
 assert.deepEqual(signed.workspace,workspace);
 assert.deepEqual(session.workspace,workspace);
 assert.deepEqual(login.workspace,workspace);
 const record=app.store.insertRecord(signed.user.id,{text:'Synthetic saved note before public discovery'});
 await page.route('**/api/v1/config',async route=>{
  await pendingConfig;
  await route.fulfill({json:configured}).catch(()=>{});
 });
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 const shell=page.locator('[data-desktop-application]');
 await shell.waitFor();
 await shell.locator('[data-record="'+record.id+'"]').waitFor();
 assert.equal(await page.locator('#workspace').count(),0);
 await shell.locator('#sidebar-nav-conversation').click();
 await page.getByRole('heading',{name:'With Tormie',exact:true}).waitFor();
 await page.getByRole('button',{name:'Side chats',exact:true}).waitFor();
 await shell.locator('#sidebar-nav-records').click();
 await shell.locator('[data-capture-ready][data-editor-ready=true]').waitFor();
 const more=shell.locator('#captureForm .capture-more-tools');
 await more.locator('summary').click();
 await more.getByRole('button',{name:'Markdown source',exact:true}).click();
 await more.locator('summary').click();
 const editor=shell.getByRole('textbox',{name:'New record Markdown source',exact:true});
 const draft='  Synthetic retained writing 中文 🪷\n\n\tExact spaces.  ';
 await editor.fill(draft);
 await editor.evaluate(node=>{node.setSelectionRange(2,12);window.editorBeforeDiscovery=node;});
 const discovered=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/config');
 releaseConfig();
 await discovered;
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await editor.inputValue(),draft);
 assert.equal(await editor.evaluate(node=>window.editorBeforeDiscovery===node&&document.activeElement===node&&node.selectionStart===2&&node.selectionEnd===12),true);
 assert.equal(await page.locator('#workspace').count(),0);
 assert.equal(legacyAssets.length,0);
 assert.equal(app.store.listRecords(signed.user.id).total,1);
 assert.equal(app.store.listMessages(signed.user.id).messages.length,0);
});

// Configuration is deliberately released after the actual signed-in DOM and
// user drafts exist. All accounts, tool display data and service files are synthetic.
async function fixture(t,{shared=true,toolRun=false,failProgress=false}={}){
 const [{createApplication},{configuration},{createPreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'tormie-late-capabilities-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});const context=await browser.newContext({viewport:{width:1280,height:1000},serviceWorkers:'block'});
 const result=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email:'synthetic-late-config@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(result.status(),201);const user=(await result.json()).user;
 const original=app.store.insertRecord(user.id,{text:'Synthetic exact reference for delayed capabilities.'});
 let release;const gate=new Promise(r=>release=r);const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',request=>{if(request.url().startsWith(origin+'/api/v1/'))requests.push({path:new URL(request.url()).pathname,method:request.method(),owner:request.headers()['x-tormie-user-id']});});
 await withoutDesktopSessionContract(page);
 await page.route('**/api/v1/config',async route=>{const response=await route.fetch(),value=await response.json();await gate;value.capabilities.shared_workspace=shared;if(!shared)delete value.capabilities.desktop_application;if(!shared)delete value.capabilities.unified_capabilities;await route.fulfill({response,json:value}).catch(()=>{});});
 if(failProgress)await page.route('**/api/v1/onboarding',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Synthetic late progress outage'}})}),{times:1});
 if(toolRun)await page.route('**/api/v1/messages?**',async route=>{const response=await route.fetch(),value=await response.json();value.runs=[{id:randomUUID(),status:'awaiting_approval',tool_requests:[{id:randomUUID(),status:'awaiting_approval',service:'Synthetic late configuration service',tool:'synthetic_echo',arguments:{value:'Visible only after capability discovery'}}]}];await route.fulfill({response,json:value});});
 t.after(async()=>{release();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();await rm(directory,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.locator('[data-record="'+original.id+'"]').waitFor();assert.equal(await page.locator('#authForm').count(),0);assert.equal(requests.filter(r=>r.path==='/api/v1/onboarding').length,0);
 const recordDraft='  Synthetic note e\u0301 🪷\n\n\tKeep original spaces.  \n',chatDraft='  Synthetic unsent conversation 中文\n\nKeep this draft.  ';
 await page.locator('#captureInput').fill(recordDraft);await page.locator('[data-record="'+original.id+'"] [data-card-menu]').click();await page.getByRole('menuitem',{name:'Reference in conversation',exact:true}).click();await page.locator('[data-card-nav="conversation"]').click();await page.locator('#chatInput').fill(chatDraft);
 await page.evaluate(()=>{window.originalCaptureNode=document.querySelector('#captureInput');window.originalChatNode=document.querySelector('#chatInput');});
 const assertDrafts=async()=>{assert.equal(await page.locator('#captureInput').inputValue(),recordDraft);assert.equal(await page.locator('#chatInput').inputValue(),chatDraft);assert.equal(await page.evaluate(()=>originalCaptureNode===document.querySelector('#captureInput')&&originalChatNode===document.querySelector('#chatInput')),true);assert.equal(await page.locator('#contextTray .reference-excerpt').textContent(),original.text);assert.match(await page.locator('#contextTray').innerText(),/version 1/);assert.equal(app.store.listRecords(user.id).records.length,1);assert.equal(app.store.listMessages(user.id).messages.length,0);assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);assert.equal(await page.locator('#authForm').count(),0);};
 return{app,page,context,origin,user,release,requests,assertDrafts};
}

test('late shared capabilities keep authored work in place and the actual guide remains deliberately reachable',async t=>{
 const f=await fixture(t);const{page,release,assertDrafts,requests}=f;assert.equal(await page.locator('#full-note-capture').count(),0);const progress=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/onboarding');release();
 await progress;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await assertDrafts();assert.equal(await page.locator('#full-note-capture').count(),1);assert.equal(await page.locator('.desktop-workspace-dialog').count(),0);assert.equal(await page.evaluate(()=>document.activeElement?.id),'chatInput');assert.equal(requests.filter(r=>r.path==='/api/v1/onboarding'&&r.method==='GET').length,1);
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Continue getting started',exact:true}).click();await page.getByRole('heading',{name:'Getting started',exact:true}).waitFor();await assertDrafts();assert.equal(requests.filter(r=>r.path==='/api/v1/onboarding'&&r.method==='GET').length,3); // initial progress, Account details, and the deliberate authoritative guide open
 await page.getByRole('button',{name:'Close workspace',exact:true}).click();await page.locator('.desktop-workspace-dialog').waitFor({state:'detached'});
 await page.locator('[data-card-nav="records"]').click();await page.getByRole('button',{name:'Write a note',exact:true}).click();await page.getByRole('heading',{name:'New note',exact:true}).waitFor();await assertDrafts();assert.equal(await page.locator('#full-note-capture').count(),1);
});

test('late older-service capabilities mount the guide, tool history and Connections while retaining the chosen split view and drafts',async t=>{
 const{page,release,assertDrafts,requests}=await fixture(t,{shared:false,toolRun:true});assert.equal(await page.locator('#workspace').getAttribute('data-view'),'split');release();await page.locator('#onboardingGuide').waitFor();assert.equal(await page.locator('#workspace').getAttribute('data-view'),'split');await assertDrafts();
 await page.locator('#messageScroller').getByRole('heading',{name:'synthetic_echo',exact:true}).waitFor();assert.equal(requests.filter(r=>r.path==='/api/v1/onboarding'&&r.method==='GET').length,1);
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Tormie’s connections',exact:true}).click();await page.getByText('Add a remote MCP service',{exact:true}).waitFor();await assertDrafts();
});

test('late progress outage keeps authored originals and unsent reference mounted, and explicit retry completes without another session lookup',async t=>{
 const{page,release,assertDrafts,requests}=await fixture(t,{shared:false,failProgress:true});release();await page.getByRole('button',{name:'Try getting started again',exact:true}).waitFor();await assertDrafts();const sessions=requests.filter(r=>r.path==='/api/v1/auth/session').length;
 await page.getByRole('button',{name:'Try getting started again',exact:true}).click();await page.locator('#onboardingGuide').waitFor();await assertDrafts();assert.equal(requests.filter(r=>r.path==='/api/v1/auth/session').length,sessions);assert.equal(requests.filter(r=>r.path==='/api/v1/onboarding').length,2);assert.equal(await page.locator('#lateOnboardingRecovery').count(),0);
});

test('in-flight history and tool refreshes reconcile in the visible empty workspace despite guide failure',async t=>{
 const [{createApplication},{configuration},{createPreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'tormie-retained-refresh-'));const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});const context=await browser.newContext({viewport:{width:1280,height:1000},serviceWorkers:'block'});const signed=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email:'synthetic-retained-refresh@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(signed.status(),201);const user=(await signed.json()).user;const page=await context.newPage();page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let releaseConfig,releaseRefresh,recordsStarted,messagesStarted;const configGate=new Promise(r=>releaseConfig=r),refreshGate=new Promise(r=>releaseRefresh=r),recordRefresh=new Promise(r=>recordsStarted=r),messageRefresh=new Promise(r=>messagesStarted=r);let recordReads=0,messageReads=0,showTool=false;
 const tool={id:randomUUID(),status:'awaiting_approval',tool_requests:[{id:randomUUID(),status:'awaiting_approval',service:'Synthetic synchronized service',tool:'retained_refresh_echo',arguments:{value:'Display only; no call authorized'}}]};
 await withoutDesktopSessionContract(page);
 await page.route('**/api/v1/config',async route=>{const response=await route.fetch(),value=await response.json();await configGate;value.capabilities.shared_workspace=false;delete value.capabilities.desktop_application;delete value.capabilities.unified_capabilities;await route.fulfill({response,json:value}).catch(()=>{});});
 await page.route('**/api/v1/onboarding',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Synthetic detached-entry outage'}})}),{times:1});
 await page.route('**/api/v1/records?**',async route=>{if(++recordReads===2){recordsStarted();await refreshGate;}const response=await route.fetch();await route.fulfill({response}).catch(()=>{});});
 await page.route('**/api/v1/messages?**',async route=>{if(++messageReads===2){messagesStarted();await refreshGate;}const response=await route.fetch(),value=await response.json();if(showTool)value.runs=[tool];await route.fulfill({response,json:value}).catch(()=>{});});
 t.after(async()=>{releaseConfig();releaseRefresh();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();await rm(directory,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 await page.goto(origin);await page.locator('#recordList .workspace-empty').waitFor();await page.evaluate(()=>{window.beforeRetainedCapture=document.querySelector('#captureInput');window.beforeRetainedChat=document.querySelector('#chatInput');});await Promise.all([recordRefresh,messageRefresh]);
 releaseConfig();await page.getByRole('button',{name:'Try getting started again',exact:true}).waitFor();assert.equal(await page.locator('#workspace').isVisible(),true);assert.equal(await page.locator('#captureInput').isVisible(),true);
 const record=app.store.insertRecord(user.id,{text:'Synthetic synchronized original while workspace is retained.'});const message=app.store.insertMessage(user.id,{text:'Synthetic synchronized conversation while workspace is retained.',sources:[{record_id:record.id,version:1,quote:record.text,purpose:'reference'}]});showTool=true;
 const responses=Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/records'),page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/messages')]);releaseRefresh();await Promise.all((await responses).map(r=>r.finished()));await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await page.locator('[data-record="'+record.id+'"]').waitFor();assert.match(await page.locator('[data-record="'+record.id+'"]').innerText(),/Synthetic synchronized original/);assert.equal(await page.locator('[data-message-id="'+message.id+'"]').count(),1);await page.locator('#messageScroller').getByRole('heading',{name:'retained_refresh_echo',exact:true,includeHidden:true}).waitFor({state:'attached'});
 await page.getByRole('button',{name:'Try getting started again',exact:true}).click();await page.locator('#onboardingGuide').waitFor({state:'attached'});await page.locator('[data-card-nav="records"]').click();await page.locator('[data-record="'+record.id+'"]').waitFor();assert.match(await page.locator('[data-record="'+record.id+'"]').innerText(),/Synthetic synchronized original/);
 await page.locator('[data-card-nav="conversation"]').click();await page.locator('[data-message-id="'+message.id+'"]').waitFor();assert.match(await page.locator('[data-message-id="'+message.id+'"]').innerText(),/Synthetic synchronized conversation/);assert.equal(await page.locator('[data-message-id="'+message.id+'"] [data-source-record="'+record.id+'"]').getAttribute('data-source-version'),'1');await page.locator('#messageScroller').getByRole('heading',{name:'retained_refresh_echo',exact:true}).waitFor();
 await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/records'),page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/messages')]);
 assert.equal(await page.evaluate(()=>beforeRetainedCapture===document.querySelector('#captureInput')&&beforeRetainedChat===document.querySelector('#chatInput')),true);assert.equal(app.store.listRecords(user.id).records.length,1);assert.equal(app.store.listMessages(user.id).messages.length,1);assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);assert.ok(recordReads>=3);assert.ok(messageReads>=3);
});
