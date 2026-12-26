'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,readFile}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {withoutDesktopSessionContract}=require('./helpers/legacy-capabilities.cjs');
// Retain older-service shell compatibility; client-parity exercises both current shipping entries.
async function legacyShell(page){
 await withoutDesktopSessionContract(page);
 await page.route('**/api/v1/config',async route=>{const response=await route.fetch(),config=await response.json();config.capabilities.desktop_application=false;delete config.capabilities.exact_record_versions;await route.fulfill({response,json:config});});
}

for(const [name,engine,width] of [['Chromium',chromium,1360],['WebKit',webkit,390]]) {
 test('legacy entry: '+name+' opens exact card drafts without dispatch, keeps capture and sends to a separate conversation',async t=>{
  const [{createPreviewServer},{createApplication},{configuration}]=await Promise.all([import('../../scripts/serve.mjs'),import('../../server/http.mjs'),import('../../server/config.mjs')]);
  const directory=await mkdtemp(join(tmpdir(),'card-workspace-'));
  let providerCalls=0,failNext=false,holdResponse=null,releaseHeld=null,started=null;
  const config=configuration({TORMIE_DATA_DIR:directory});
  const app=createApplication({config:{...config,ai:{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://provider.invalid',timeout_ms:1000,input_budget:24000}},fetchImpl:async()=>{
   providerCalls++;if(holdResponse){started();await holdResponse;}
   if(failNext)return new Response('{}',{status:400});
   return new Response(JSON.stringify({choices:[{message:{content:'Synthetic result '+('with full wording. '.repeat(60))},finish_reason:'stop'}]}),{headers:{'content-type':'application/json'}});
  }});
  const server=createPreviewServer({application:app});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  t.after(async()=>{releaseHeld?.();await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});});
  const owner=app.store.createUser('card@example.invalid','synthetic-password').id;
  (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,owner);
  for(let i=0;i<18;i++)app.store.createRecord(owner,{text:'Synthetic archive '+i+' · '+('Reading note. '.repeat(20))},randomUUID());
  const record=app.store.createRecord(owner,{text:'Synthetic field observation'},randomUUID());
  const second=app.store.createRecord(owner,{text:'Synthetic second note'},randomUUID());
  const profile=await mkdtemp(join(tmpdir(),'card-browser-'));
  browser=await engine.launchPersistentContext(profile,{viewport:{width,height:850},serviceWorkers:'block'});t.after(()=>rm(profile,{recursive:true,force:true}));
  const page=await browser.newPage();await legacyShell(page);page.setDefaultTimeout(5000);
  await page.context().addCookies([{name:'tormie_session',value:app.store.issueSession(owner).token,url:origin}]);

  const screenshot=label=>process.env.TORMIE_CARD_SCREENSHOTS?page.screenshot({path:join(process.env.TORMIE_CARD_SCREENSHOTS,label+'-'+name+'.png')}):Promise.resolve();
  const writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',req=>{if(req.method()==='POST')writes.push(req.url());});
  await page.goto(origin);await page.locator('[data-card-menu]').first().waitFor();
  assert.equal(await page.locator('.sidebar [data-card-nav=conversation]').innerText(),'Conversations');
  const capture=page.locator('#captureInput');await capture.fill('Plain capture');await page.locator('#askAfterSave').uncheck();await page.locator('#saveCapture').click();
  await page.locator('.record-body').getByText('Plain capture',{exact:true}).waitFor();
  assert.equal(providerCalls,0);
  await capture.fill('Brief capture');await page.locator('#askAfterSave').check();await page.locator('#saveCapture').click();
  await page.getByRole('button',{name:'View response',exact:true}).waitFor();
  assert.equal(providerCalls,1);
  const read=async path=>{const response=await page.request.get(origin+'/api/v1'+path,{headers:{'X-Tormie-User-ID':owner}});assert.equal(response.status(),200);return response.json();};
  const listing=()=>read('/conversations?view=workspace');
  assert.equal((await listing()).conversations.length,0);
  await page.getByRole('button',{name:'View response',exact:true}).click();
  await page.getByRole('button',{name:'Save as note',exact:true}).waitFor();
  assert.ok((await page.locator('.discussion-inspection').innerText()).includes('with full wording. '.repeat(50)));
  await page.getByRole('button',{name:'Save as note',exact:true}).click();
  await page.getByText('Saved as a separate note.').waitFor();assert.equal(providerCalls,1);
  await page.getByRole('button',{name:'Back to note',exact:true}).click();
  assert.equal((await listing()).conversations.length,0);
  await capture.fill('Retained capture');
  assert.equal(await page.locator('#captureStatus').innerText(),'');
  assert.equal(await page.locator('#workspaceOptions').isVisible(),false);
  assert.equal(await page.locator('#captureForm #recordSearch').count(),0);
  assert.equal(await page.locator('#saveCapture').innerText(),'Save');
  await screenshot('notes');
  const composerReady=async()=>{await page.getByLabel('Message',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));};
  const discuss=async id=>{await page.locator('[data-card-menu="'+id+'"]').click();await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();await composerReady();};
  const back=async()=>{await page.getByRole('button',{name:'Back to note',exact:true}).click();await page.locator('.card-discussion-pane').waitFor({state:'detached',timeout:4500}).catch(async error=>{throw Error(error.message+' · '+await page.locator('.card-discussion-pane').innerText());});};
  const message=page.getByLabel('Message',{exact:true});
  await discuss(record.id);await message.fill('First draft');await screenshot('card-draft');await back();
  const scroller=page.locator('#recordScroller');await scroller.evaluate(node=>node.scrollTop=180);
  const trigger=page.locator('[data-card-menu]').nth(5);await trigger.scrollIntoViewIfNeeded();const visibleID=await trigger.getAttribute('data-card-menu'),top=await scroller.evaluate(node=>node.scrollTop);await discuss(visibleID);await back();assert.ok(Math.abs(await scroller.evaluate(node=>node.scrollTop)-top)<5);
  await discuss(second.id);assert.equal(await message.inputValue(),'');await message.fill('Second draft');
  await page.locator('.conversation-attachments summary').click();
  await page.locator('.conversation-media input[type=file]').first().setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic bytes')});
  await page.locator('.conversation-media').getByText('synthetic.txt',{exact:true}).waitFor();await back();
  await discuss(record.id);assert.equal(await message.inputValue(),'First draft');
  assert.equal(writes.filter(url=>/\/(messages|conversations|agent\/run)$/.test(url)).length,0);assert.equal(providerCalls,1);
  assert.equal(await page.locator('.account-conversation').getByRole('checkbox',{name:/reply/i}).count(),0);
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.locator('[data-account-messages]').getByText('First draft',{exact:true}).waitFor();
  const row=app.store.db.prepare('SELECT conversation_id FROM messages WHERE text=?').get('First draft');
  assert.ok(row);assert.notEqual(row.conversation_id,app.store.primaryConversation(owner).id);
  await back();assert.equal(await capture.inputValue(),'Retained capture');await discuss(record.id);
  await page.locator('[data-account-messages]').getByText('First draft',{exact:true}).waitFor();
  await message.fill('After first Send');await back();await discuss(record.id);assert.equal(await message.inputValue(),'After first Send');
  await page.locator('.card-discussion-pane').getByLabel('More',{exact:true}).click();
  await page.getByRole('button',{name:'Context',exact:true}).click();await page.getByRole('button',{name:'Add notes'}).click();
  await page.getByLabel('Synthetic second note',{exact:true}).check();await page.getByRole('button',{name:'Add selected'}).click();
  await page.getByRole('button',{name:'Remove source'}).click();
  const readContext=()=>read('/conversations/'+row.conversation_id+'/context');
  await page.waitForFunction(()=>!document.querySelector('.discussion-inspection')?.textContent.includes('Remove source'));
  assert.equal((await readContext()).context.sources.length,0);
  await back();await discuss(second.id);assert.equal(await message.inputValue(),'Second draft');await page.locator('.conversation-media').getByText('synthetic.txt',{exact:true}).waitFor();await back();
  const sidebar=page.locator('[data-card-nav=conversation]');
  const globalChat=async()=>{if(!await sidebar.isVisible())await page.locator('#sidebar-toggle').click();await sidebar.click();await composerReady();assert.equal(await page.locator('#sidebar-scrim').isVisible(),false,'entering Conversations dismisses the navigation drawer');};
  const notes=async()=>{const local=page.locator('.desktop-workspace-heading [data-workspace-page=records]');await (await local.isVisible()?local:page.locator('[data-card-nav=records]')).click();await page.locator('.web-conversations-page').waitFor({state:'detached'});};
  const showList=async()=>{const shelf=page.locator('.conversation-directory');if(!await shelf.evaluate(node=>node.open))await shelf.locator('summary').click();};
  await globalChat();await page.getByRole('heading',{name:'With Tormie'}).waitFor();await showList();
  await page.getByRole('button',{name:'New topic',exact:true}).click();await page.getByLabel('Topic title').fill('Pair of field notes');
  await page.locator('.topic-optional-notes>summary').click();
  await page.getByLabel('Synthetic field observation',{exact:true}).check();await page.getByLabel('Synthetic second note',{exact:true}).check();
  await page.getByRole('button',{name:'Start topic'}).click();await page.getByRole('heading',{name:'Pair of field notes'}).waitFor();await composerReady();
  assert.equal(app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='topic'").get().n,0);
  await message.fill('Compare both observations');await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.locator('[data-account-messages]').getByText('Compare both observations',{exact:true}).waitFor();
  const topic=(await listing()).conversations.find(item=>item.title==='Pair of field notes');
  assert.equal(topic.sources.length,2);
  await notes();await globalChat();await page.getByRole('heading',{name:'Pair of field notes'}).waitFor();
  await page.locator('.discussion-toolbar summary').filter({hasText:'More'}).click();await page.getByRole('button',{name:'Archive',exact:true}).click();
  await showList();await page.getByLabel('Conversation filter').selectOption('Archived');await page.locator('.conversation-directory').getByRole('button',{name:'Pair of field notes'}).waitFor();
  await notes();
  app.store.updateRecord(owner,record.id,{text:'Revised field observation',expected_version:1},randomUUID());
  await globalChat();await showList();await page.getByLabel('Conversation filter').selectOption('All');await page.locator('.conversation-directory').getByRole('button',{name:'First draft',exact:true}).click();
  await page.getByRole('button',{name:'View source',exact:true}).click();
  await page.locator('.discussion-inspection').getByText('Revised field observation',{exact:true}).waitFor();assert.equal(providerCalls,3);
  if(process.env.TORMIE_CARD_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_CARD_SCREENSHOTS,'discussion-'+name+'.png')});
  assert.equal(await page.getByRole('button',{name:'Discuss latest'}).count(),0);
  assert.equal((await readContext()).context.anchor.version,2);
  await notes();
  const requested=new Promise(resolve=>started=resolve);holdResponse=new Promise(resolve=>releaseHeld=resolve);failNext=true;await capture.fill('Recover failed feedback');await page.locator('#askAfterSave').check();await page.locator('#saveCapture').click();
  await requested;
  if(name==='Chromium'){
    await page.evaluate(()=>{
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>({getTracks:()=>[{stop(){}}]})});
      window.MediaRecorder=class {
        static isTypeSupported(){return true;}
        mimeType='audio/webm';
        start(){this.state='recording';}
        stop(){this.state='inactive';this.ondataavailable({data:new Blob(['synthetic recording'])});this.onstop();}
      };
      document.querySelector('#voiceButton').click();
    });
    await page.getByText(/Recording · microphone active/).waitFor();
  }else await capture.fill('New words during feedback');
  releaseHeld();holdResponse=null;
  await page.locator('.record-work').filter({hasText:'failed'}).first().waitFor();
  if(name==='Chromium'){
    assert.match(await page.locator('#captureStatus').innerText(),/Recording · microphone active/);
    await page.evaluate(()=>document.querySelector('#voiceButton').click());
    assert.equal(await page.locator('#downloadVoice').evaluate(async a=>(await fetch(a.href)).text()),'synthetic recording');
    assert.equal(writes.some(url=>url.includes('transcri')),false);
    await page.locator('#discardVoice').click();
  }else{
    assert.equal(await page.locator('#captureStatus').innerText(),'');assert.equal(await capture.inputValue(),'New words during feedback');
  }
  await globalChat();await showList();await page.getByLabel('Conversation filter').selectOption('Needs attention');await page.getByRole('heading',{name:'Note work'}).waitFor();
  await page.locator('.conversation-directory').getByRole('button',{name:/Needs attention ·/}).click();await page.getByRole('heading',{name:'Note feedback'}).waitFor();assert.equal(providerCalls,4);
  await notes();failNext=false;
  await discuss(second.id);
  const peer=await page.request.post(origin+'/api/v1/messages',{headers:{Authorization:'Bearer '+app.store.issueSession(owner).token,'Idempotency-Key':randomUUID()},data:{text:'Peer added a source',request_ai:false,card_context:{record_id:second.id,version:1},sources:[{record_id:record.id,version:1}]}});
  assert.equal(peer.status(),201);
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.getByRole('button',{name:'Review changed context'}).click();
  await page.getByRole('button',{name:'Restore words and attachments'}).click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Second draft');
  await page.locator('.card-discussion-pane .discussion-inspection').waitFor({state:'hidden'});
  assert.ok((await page.locator('.conversation-reference').count())>=1);
  assert.equal(providerCalls,4);
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM messages WHERE text=?').get('Second draft').n,0);
  await back();
  const updateSpace=changes=>{const previous=app.agents.spaces.get(owner);return app.agents.spaces.save(owner,{...previous,...changes,expected_version:previous.version},randomUUID());};
  updateSpace({prompt:'Updated instruction'});
  await discuss(second.id);await page.getByRole('button',{name:'Use updated settings'}).click();await page.getByRole('heading',{name:'Discuss note'}).waitFor();await composerReady();await message.fill('Updated settings draft');await back();
  updateSpace({memory:[{id:randomUUID(),enabled:true,title:'Synthetic',text:'Memory-only revision'}]});
  await discuss(second.id);assert.equal(await message.inputValue(),'Second draft');await page.getByRole('button',{name:'Use updated settings'}).click();await page.getByRole('heading',{name:'Discuss note'}).waitFor();await composerReady();assert.equal(await message.inputValue(),'Updated settings draft');await back();
  updateSpace({prompt:'Another material instruction'});await discuss(second.id);await page.getByRole('button',{name:'Use updated settings'}).click();await page.getByRole('heading',{name:'Discuss note'}).waitFor();await composerReady();assert.equal(await message.inputValue(),'');await back();
  assert.equal((await listing()).conversations.filter(c=>c.kind==='card').length,2);
  const nextOwner=app.store.createUser('other-card@example.invalid','synthetic-password').id;
  await page.context().clearCookies();
  const login=await page.request.post(origin+'/api/v1/auth/email/login',{data:{email:'other-card@example.invalid',password:'synthetic-password',client:'web'}});
  assert.equal((await login.json()).user.id,nextOwner);await page.reload();await capture.waitFor();
  await page.waitForFunction(()=>document.querySelector('#accountButton')?.textContent.includes('other-card'));
  assert.equal(await capture.inputValue(),'');await globalChat();await page.getByRole('heading',{name:'With Tormie'}).waitFor();assert.equal(await message.inputValue(),'');assert.equal(await page.getByText('First draft',{exact:true}).count(),0);
  await message.focus();await message.press('Meta+k');await page.locator('.desktop-workspace-dialog').waitFor({state:'detached'});assert.equal(await page.locator('#queryInput').evaluate(node=>node===document.activeElement),true);
  assert.deepEqual(errors,[]);
 });
}

// Each case gets the actual served workspace, a fresh synthetic owner and an
// isolated persistent profile, so a prior owner's provisional keys cannot help it.
async function reviewWorkspace(t,{legacy=false,desktop=false,provider=null}={}) {
 const [{createPreviewServer},{createApplication},{configuration}]=await Promise.all([import('../../scripts/serve.mjs'),import('../../server/http.mjs'),import('../../server/config.mjs')]);
 const dir=await mkdtemp(join(tmpdir(),'tormie-card-review-'));
 const config=configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'none'});
 const app=createApplication({
  config:provider?{...config,ai:{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://provider.invalid',timeout_ms:200,input_budget:24000}}:config,
  fetchImpl:provider||(()=>{throw Error('Unexpected provider call');}),
 });
 const server=createPreviewServer({application:app});let browser;
 t.after(async()=>{try{await browser?.close();}finally{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();await rm(dir,{recursive:true,force:true});}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const owner=app.store.createUser('review-card@example.invalid','synthetic-password').id;
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,owner);
 const bearer=app.store.issueSession(owner).token;
 const note=text=>app.store.createRecord(owner,{text},randomUUID());
 const a=note('Synthetic review anchor'),b=note('Synthetic peer choice');
 browser=await chromium.launchPersistentContext(join(dir,'browser'),{viewport:{width:1280,height:900},serviceWorkers:'block'});
 const page=await browser.newPage();if(!desktop)await legacyShell(page);page.setDefaultTimeout(5000);
 if(legacy)await page.route('**/api/v1/config',async route=>{const response=await route.fetch(),value=await response.json();delete value.capabilities.desktop_application;delete value.capabilities.conversation_contexts;delete value.capabilities.conversation_context_management;await route.fulfill({response,json:value});});
 await browser.addCookies([{name:'tormie_session',value:bearer,url:origin}]);
 const writes=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1/messages')writes.push({body:r.postDataJSON(),key:r.headers()['idempotency-key']});});
 await page.goto(origin);await page.locator(desktop?'[data-desktop-menu]':'[data-card-menu]').first().waitFor();
 const msg=page.getByLabel('Message',{exact:true});
 const openMenu=async()=>{await page.locator('[data-card-menu="'+a.id+'"]').click();};
 const discuss=async()=>{await openMenu();await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();await msg.waitFor();await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));};
 const back=async()=>{await page.getByRole('button',{name:'Back to note'}).click();await page.locator('.card-discussion-pane').waitFor({state:'detached'});};
 const attach=async()=>{await page.locator('.conversation-attachments summary').click();await page.locator('.conversation-media input[type=file]').first().setInputFiles({name:'review-original.bin',mimeType:'application/octet-stream',buffer:Buffer.from([13,55,255,0])});await page.locator('.conversation-media').getByText('review-original.bin',{exact:true}).waitFor();};
 const request=async(path,method='GET',data)=>{const response=await page.request.fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+bearer,'Idempotency-Key':randomUUID()},data});assert.ok(response.ok(),await response.text());return response.json();};
 const saveSettings=(prompt,id='tormie')=>{const prior=app.agents.spaces.get(owner,id);return app.agents.spaces.save(owner,{...prior,prompt,expected_version:prior.version},randomUUID(),id);};
 return {app,owner,page,a,b,msg,openMenu,discuss,back,attach,request,saveSettings,writes};
}

for(const divergent of [false,true])test('closed unbound draft retains words, bytes and first-send selection after '+(divergent?'divergent':'matching')+' peer creation',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();await f.msg.fill('Closed first draft');await f.attach();await f.back();
 const peer=await f.request('/messages','POST',{text:'Peer',card_context:{record_id:f.a.id,version:1},sources:divergent?[{record_id:f.b.id,version:1}]:[],request_ai:false});
 await f.discuss();assert.equal(await f.msg.inputValue(),'Closed first draft');
 await f.page.locator('.conversation-media').getByText('review-original.bin',{exact:true}).waitFor();
 if(!divergent)await f.page.getByRole('button',{name:'Remove review-original.bin'}).click();
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 if(divergent){
   await f.page.getByRole('button',{name:'Review changed context'}).waitFor();
   assert.equal(f.app.store.listMessages(f.owner,{conversation_id:peer.conversation.id}).messages.length,1);
   const retained=f.app.store.getRecord(f.owner,f.writes[0].body.sources[0].record_id).record;
   const original=await f.page.request.get(new URL('/api/v1/assets/'+retained.assets[0].id,f.page.url()).href,{headers:{'X-Tormie-User-ID':f.owner}});
   assert.deepEqual(await original.body(),Buffer.from([13,55,255,0]));
 }else await f.page.locator('[data-account-messages]').getByText('Closed first draft',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].body.conversation_id,undefined);assert.equal(f.writes[0].body.card_context.match_initial_sources,true);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
});

test('outstanding old-settings send reopens and restores its uploaded original without a CID',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();await f.msg.fill('Prepared with earlier instructions');await f.attach();
 f.saveSettings('New material settings');
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await f.page.getByText('Account delivery did not finish',{exact:true}).waitFor();
 const frozen=structuredClone(f.writes[0]);assert.equal(frozen.body.card_context.space_version,0);
 const retainedItem=()=>f.page.evaluate(async({owner,id})=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:owner,generation:1})});
   try{const queue=await drafts.read('workspace-delivery-v1');const item=queue.items.find(row=>row.id===id);
     return {key:item.key,body:item.deliveryBody,bytes:[...new Uint8Array(await item.media[0].blob.arrayBuffer())],permanent:item.error.permanent,status:item.status};
   }finally{await drafts.close();}
 },{owner:f.owner,id:frozen.body.id});
 const failed=await retainedItem();
 assert.deepEqual(failed,{key:frozen.key,body:frozen.body,bytes:[13,55,255,0],permanent:true,status:'failed'});

 const retained=f.app.store.getRecord(f.owner,frozen.body.sources[0].record_id).record;
 const original=await f.page.request.get(new URL('/api/v1/assets/'+retained.assets[0].id,f.page.url()).href,{headers:{'X-Tormie-User-ID':f.owner}});assert.deepEqual(await original.body(),Buffer.from([13,55,255,0]));
 await f.page.getByRole('button',{name:'Stop retrying; keep originals'}).click();
 await f.page.getByText('Retained on this device · retries stopped').waitFor();
 await f.back();await f.discuss();await f.page.getByRole('button',{name:'Review updated settings'}).click();
 await f.page.getByRole('button',{name:'Restore words and attachments'}).click();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Prepared with earlier instructions');
 assert.equal(f.writes.length,1);assert.equal((await f.request('/conversations/card-context?record_id='+f.a.id+'&version=1')).conversation,null);
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('Prepared with earlier instructions',{exact:true}).waitFor();
 assert.equal(f.writes.length,2);assert.deepEqual(f.writes[0],frozen);assert.deepEqual(f.writes[1].body.sources,frozen.body.sources);
 assert.equal(f.writes[1].body.card_context.space_version,1);assert.notEqual(f.writes[1].key,frozen.key);
 assert.deepEqual(await retainedItem(),{...failed,status:'withdrawn'});
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM messages WHERE user_id=? AND text=?').get(f.owner,frozen.body.text).n,1);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
});

test('attention filter opens both the daily approval and failed feedback on an already discussed note',async t=>{
 const f=await reviewWorkspace(t),daily=await f.request('/messages','POST',{text:'Daily human',request_ai:false});
 await f.request('/messages','POST',{text:'Already discussed',card_context:{record_id:f.a.id,version:1},request_ai:false});
 const failed=f.app.runs.insert(f.owner,{kind:'feedback',record_id:f.a.id});
 f.app.store.db.prepare("UPDATE runs SET status='failed',error=? WHERE id=?").run(JSON.stringify({message:'Review failed feedback'}),failed.id);
 const run=f.app.runs.insert(f.owner,{kind:'conversation',conversation_id:daily.conversation.id,message_id:daily.message.id});
 const input=JSON.parse(f.app.runs.owned(f.owner,run.id).input);
 input.tool_state={requests:[{id:randomUUID(),service:'Synthetic',tool:'review_daily',status:'awaiting_approval',arguments:{}}]};
 f.app.store.db.prepare("UPDATE runs SET status='awaiting_approval',input=? WHERE id=?").run(JSON.stringify(input),run.id);
 const projection=await f.request('/conversations?view=workspace&activity=attention');
 assert.ok(projection.note_work.some(row=>row.run_id===failed.id));assert.ok(projection.conversations.some(row=>row.id===daily.conversation.id));
 await f.page.locator('[data-card-nav=conversation]').click();await f.page.getByLabel('Conversation filter').selectOption('Needs attention');
 await f.page.locator('.conversation-directory').getByRole('button',{name:'With Tormie',exact:true}).click();
 await f.page.getByRole('heading',{name:'review_daily',exact:true}).waitFor();
 await f.page.getByLabel('Conversation filter').selectOption('Needs attention');
 await f.page.locator('.conversation-directory').getByRole('button',{name:/Needs attention · Review failed feedback/}).click();
 await f.page.getByRole('heading',{name:'Note feedback'}).waitFor();
});

test('CID-only selection keeps its custom Agent when using updated settings',async t=>{
 const f=await reviewWorkspace(t);
 const {agent}=await f.request('/agents','POST',{name:'Synthetic Cedar'});
 const peer=await f.request('/messages','POST',{text:'Cedar context',card_context:{record_id:f.a.id,version:1},agent_id:agent.id,request_ai:false});
 f.saveSettings('Cedar updated instructions',agent.id);
 await f.page.evaluate(async({owner,id})=>{const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:owner,generation:1})});await drafts.save('conversation-last-selection',{conversationID:id});await drafts.close();},{owner:f.owner,id:peer.conversation.id});
 await f.page.locator('[data-card-nav=conversation]').click();await f.page.getByRole('button',{name:'Use updated settings'}).click();
 await f.page.getByRole('heading',{name:'Discuss note'}).waitFor();await f.msg.fill('Cedar updated follow-up');
 await f.page.getByRole('button',{name:'Send',exact:true}).click();await f.page.locator('[data-account-messages]').getByText('Cedar updated follow-up',{exact:true}).waitFor();
 assert.equal(f.writes[0].body.agent_id,agent.id);assert.equal(f.writes[0].body.card_context.space_version,2);
});


test('earlier provisional draft is offered on a revised note without replacing the new draft or sending',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();await f.msg.fill('First draft from version one');await f.attach();await f.back();
 await f.request('/records/'+f.a.id,'PATCH',{text:'Synthetic revised anchor',expected_version:1});
 await f.page.reload();await f.page.locator('[data-card-menu]').first().waitFor();
 await f.discuss();
 const notice=f.page.locator('[data-draft-recovery]');
 await notice.getByText('An unsent draft from version 1 is kept on this device.',{exact:true}).waitFor();
 assert.equal(await f.msg.inputValue(),'');
 await f.msg.fill('Second draft from version two');
 await f.page.locator('.conversation-attachments summary').click();
 await f.page.locator('.conversation-media input[type=file]').first().setInputFiles({name:'review-v2.bin',mimeType:'application/octet-stream',buffer:Buffer.from([7,8,9])});
 await f.page.locator('.conversation-media').getByText('review-v2.bin',{exact:true}).waitFor();
 assert.equal(await f.page.locator('.conversation-media').getByText('review-original.bin',{exact:true}).count(),0);
 assert.equal(f.writes.length,0);
 await notice.getByRole('button',{name:'Open version 1 draft',exact:true}).click();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='First draft from version one');
 await f.page.locator('.conversation-media').getByText('review-original.bin',{exact:true}).waitFor();
 assert.equal(await f.page.locator('.conversation-media').getByText('review-v2.bin',{exact:true}).count(),0);
 await f.page.getByRole('button',{name:'Preview review-original.bin'}).click();
 const download=f.page.waitForEvent('download');
 await f.page.getByRole('button',{name:'Download original',exact:true}).click();
 assert.deepEqual(await readFile(await (await download).path()),Buffer.from([13,55,255,0]));
 await f.page.keyboard.press('Escape');
 await f.page.getByRole('dialog',{name:'Preview review-original.bin'}).waitFor({state:'hidden'});
 assert.equal(f.writes.length,0);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='card'").get().n,0);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
 await f.back();await f.discuss();
 assert.equal(await f.msg.inputValue(),'Second draft from version two');
 await f.page.locator('.conversation-media').getByText('review-v2.bin',{exact:true}).waitFor();
 await f.page.locator('[data-draft-recovery]').getByRole('button',{name:'Open version 1 draft',exact:true}).click();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='First draft from version one');
 assert.equal(f.writes.length,0);
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('First draft from version one',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);
 assert.equal(f.writes[0].body.conversation_id,undefined);
 assert.equal(f.writes[0].body.card_context.version,1);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
 const conversation=f.app.store.db.prepare("SELECT conversation_id FROM conversation_contexts WHERE user_id=? AND kind='card' AND record_id=?").get(f.owner,f.a.id);
 const {context}=await f.request('/conversations/'+conversation.conversation_id+'/context');
 assert.deepEqual(context.anchor,{record_id:f.a.id,version:1,coordinate:'original_text'});
});

test('attachment-only provisional draft is recoverable from a later revision',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();
 await f.page.locator('.conversation-attachments summary').click();
 await f.page.locator('.conversation-media input[type=file]').first().setInputFiles({name:'review-attachment-only.bin',mimeType:'application/octet-stream',buffer:Buffer.from([21,22,23])});
 await f.page.locator('.conversation-media').getByText('review-attachment-only.bin',{exact:true}).waitFor();
 assert.equal(await f.msg.inputValue(),'');
 await f.back();
 await f.request('/records/'+f.a.id,'PATCH',{text:'Synthetic revised attachment note',expected_version:1});
 await f.page.reload();await f.page.locator('[data-card-menu]').first().waitFor();await f.discuss();
 const notice=f.page.locator('[data-draft-recovery]');
 await notice.getByRole('button',{name:'Open version 1 draft',exact:true}).waitFor();
 assert.equal(await f.msg.inputValue(),'');
 await notice.getByRole('button',{name:'Open version 1 draft',exact:true}).click();
 await f.page.locator('.conversation-media').getByText('review-attachment-only.bin',{exact:true}).waitFor();
 assert.equal(await f.msg.inputValue(),'');
 await f.back();await f.discuss();assert.equal(await f.page.locator('.conversation-media').getByText('review-attachment-only.bin',{exact:true}).count(),0);
 assert.equal(f.writes.length,0);
});

test('provisional draft recovery isolates configuration, Agent, account and workspace scope',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();await f.msg.fill('Old configuration draft');await f.back();
 f.saveSettings('Changed synthetic instructions');
 await f.request('/records/'+f.a.id,'PATCH',{text:'Synthetic revised after settings',expected_version:1});
 await f.page.reload();await f.page.locator('[data-card-menu]').first().waitFor();await f.discuss();
 assert.equal(await f.page.locator('[data-draft-recovery]').count(),0);
 assert.equal(await f.msg.inputValue(),'');
 await f.back();
 await f.request('/records/'+f.b.id,'PATCH',{text:'Synthetic isolated note revision',expected_version:1});
 const lookup=await f.request('/conversations/card-context?record_id='+f.b.id+'&version=2&coordinate=original_text&agent_id=tormie');
 const scope=await f.page.evaluate(async({configuration,recordID})=>{
   const ref={record_id:recordID,version:1,coordinate:'original_text'};
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([ref,false,configuration])));
   return 'card:'+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
 },{configuration:lookup.latest_configuration_key,recordID:f.b.id});
 const otherAccount='22222222-2222-4222-8222-222222222222';
 await f.page.evaluate(async({owner,scope,otherAccount})=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const origin=location.origin;
   const write=async(identity,key,value)=>{
     const store=new WorkspaceDrafts({getIdentity:()=>identity});
     try{await store.save(key,value);}finally{await store.close();}
   };
   await write({origin,userId:owner,generation:1},'account-conversation:cedar:'+scope,{text:'Other Agent draft',references:[],reply:null});
   await write({origin,userId:otherAccount,generation:1},'account-conversation:tormie:'+scope,{text:'Other account draft',references:[],reply:null});
   await write({origin,userId:owner,generation:1,workspaceKey:'other-workspace'},'account-conversation-media:tormie:'+scope,{version:1,attachments:[{name:'other-workspace.bin',mime:'application/octet-stream'}]});
 },{owner:f.owner,scope,otherAccount});
 await f.page.reload();await f.page.locator('[data-card-menu="'+f.b.id+'"]').click();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 assert.equal(await f.page.locator('[data-draft-recovery]').count(),0);
 assert.equal(await f.msg.inputValue(),'');
 await f.back();
 await f.page.evaluate(async({owner,scope})=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
   const store=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:owner,generation:1})});
   try{await store.save('account-conversation:tormie:'+scope,{text:'Same scope draft',references:[],reply:null});}finally{await store.close();}
 },{owner:f.owner,scope});
 await f.page.locator('[data-card-menu="'+f.b.id+'"]').click();await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 assert.equal(await f.page.locator('[data-draft-recovery]').getByRole('button',{name:'Open version 1 draft',exact:true}).count(),1);
 assert.equal(await f.msg.inputValue(),'');
 assert.equal(f.writes.length,0);
});

test('older shared service keeps explicit daily reference independent of unsupported Discuss',async t=>{
 const f=await reviewWorkspace(t,{legacy:true});
 await f.openMenu();await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();await f.page.getByText('Card discussions require an updated service.').waitFor();
 await f.openMenu();await f.page.getByRole('menuitem',{name:'Reference in conversation',exact:true}).click();
 await f.page.locator('.conversation-reference').getByText(f.a.text,{exact:true}).waitFor();assert.equal(f.writes.length,0);
 await f.msg.fill('Explicit legacy message');await f.page.getByRole('button',{name:'Send',exact:true}).click();await f.page.locator('[data-account-messages]').getByText('Explicit legacy message',{exact:true}).waitFor();
 assert.equal(f.writes[0].body.conversation_id,f.app.store.primaryConversation(f.owner).id);assert.equal(f.writes[0].body.sources[0].version,1);
});

test('legacy unlabeled audio keeps one derived layer across search and discussion without rewriting history',async t=>{
 const f=await reviewWorkspace(t),{app,owner,page,store}=f,storeRef=app.store;
 const legacy=storeRef.createRecord(owner,{text:'去 北 京 看 展 览。',kind:'audio',meta:{source:'ios',text_layer:null,transcript:{derived:true,text:'去 北 京 看 展 览。'}}},'legacy-null');
 const malformed=storeRef.createRecord(owner,{text:'Synthetic malformed caption.',kind:'audio',meta:{source:'ios',text_layer:'derived_transcript\u0000suffix',transcript:{derived:true,text:'Synthetic attached words.'}}},'malformed-layer');
 const before=JSON.stringify(storeRef.getRecord(owner,legacy.id));
 await page.reload();
 await page.locator('[data-record="'+legacy.id+'"]').waitFor();
 const discuss=async id=>{await page.locator('[data-card-menu="'+id+'"]').click();await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();await f.msg.waitFor();await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));};
 await discuss(legacy.id);
 await f.msg.fill('Synthetic legacy layer question');await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.locator('[data-account-messages]').getByText('Synthetic legacy layer question',{exact:true}).waitFor();
 const legacySourced=JSON.parse(app.store.db.prepare('SELECT sources FROM messages WHERE user_id=? AND text=?').get(owner,'Synthetic legacy layer question').sources);
 assert.equal(legacySourced[0].coordinate,'derived_transcript');
 assert.equal(legacySourced[0].quote,'去 北 京 看 展 览。');
 assert.equal(JSON.stringify(storeRef.getRecord(owner,legacy.id)),before);
 await f.page.getByRole('button',{name:'Back to note'}).click();
 await page.locator('[data-card-menu="'+malformed.id+'"]').waitFor();
 await discuss(malformed.id);
 await f.msg.fill('Synthetic malformed layer question');await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.locator('[data-account-messages]').getByText('Synthetic malformed layer question',{exact:true}).waitFor();
 const malformedSourced=JSON.parse(app.store.db.prepare('SELECT sources FROM messages WHERE user_id=? AND text=?').get(owner,'Synthetic malformed layer question').sources);
 assert.equal(malformedSourced[0].coordinate,'original_text');
 assert.equal(malformedSourced[0].quote,'Synthetic malformed caption.');
});

test('provisional card requires explicit Send after IME confirmation and a deleted anchor keeps readable history',async t=>{
 const f=await reviewWorkspace(t);
 await f.discuss();const send=f.page.getByRole('button',{name:'Send',exact:true});
 assert.equal(await send.isDisabled(),true);
 await f.msg.fill('未完成');
 await f.msg.evaluate(input=>{
   input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,bubbles:true}));
   input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
   for(const extra of [{isComposing:true},{keyCode:229}])input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,...extra}));
 });
 await f.back();assert.equal(f.writes.length,0);assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM runs").get().n,0);
 // A visible editor is still read-only while contact discovery restores its draft.
 await f.page.route('**/api/v1/*agents',async route=>{await new Promise(resolve=>setTimeout(resolve,200));await route.continue();});
 await f.discuss();assert.equal(await f.msg.inputValue(),'未完成');
 await send.click();await f.page.locator('[data-account-messages]').getByText('未完成',{exact:true}).waitFor();assert.equal(f.writes.length,1);assert.equal(await send.isDisabled(),true);
 await f.back();await f.request('/records/'+f.a.id,'DELETE',{expected_version:1});
 await f.page.locator('[data-card-nav=conversation]').click();
 await f.page.locator('.conversation-directory').getByRole('button',{name:'未完成',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('未完成',{exact:true}).waitFor();
 await f.page.getByText('The discussion source is unavailable.',{exact:true}).waitFor();
 await f.msg.fill('Cannot continue');assert.equal(await send.isDisabled(),true);
 await f.msg.press('Control+Enter');assert.equal(f.writes.length,1);
});

test('historical work opens its own settings-bound discussion and layer after the default changes',async t=>{
 const f=await reviewWorkspace(t),store=f.app.store;
 const note=store.createRecord(f.owner,{text:'Written caption',kind:'audio',meta:{text_layer:'original_text',transcript:{derived:true,text:'Attached spoken words'}}},'layers');
 const card={record_id:note.id,version:1,coordinate:'derived_transcript'};
 const first=await f.request('/messages','POST',{text:'Earlier transcript discussion',card_context:card,request_ai:true});
 f.saveSettings('Updated configuration');
 const second=await f.request('/messages','POST',{text:'Current transcript discussion',card_context:{...card,space_version:1},request_ai:true});
 const written=await f.request('/messages','POST',{text:'Caption discussion',card_context:{...card,coordinate:'original_text'},request_ai:true});
 assert.notEqual(first.conversation.id,second.conversation.id);
 assert.equal(second.conversation.id,written.conversation.id);
 assert.equal(written.message.sources[0].coordinate,'original_text');
 assert.equal(second.message.sources[0].coordinate,'derived_transcript');
 const {work}=await f.request('/record-work?record_ids='+note.id);
 assert.equal(work.find(r=>r.run_id===first.run.id).coordinate,'derived_transcript');
 assert.equal(work.find(r=>r.run_id===written.run.id).coordinate,'original_text');
 await f.page.reload();
 const historical=f.page.locator('[data-work-discuss="'+first.run.id+'"]');await historical.click();
 const messages=f.page.locator('[data-account-messages]');
 await messages.getByText('Earlier transcript discussion',{exact:true}).waitFor();
 assert.doesNotMatch(await messages.innerText(),/Current transcript discussion|Caption discussion/);
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).count(),1);
 const disclosure=messages.getByRole('button',{name:'1 source',exact:true}).first();
 await disclosure.click();
 const transcript=f.page.getByRole('dialog',{name:'Sources',exact:true}).getByRole('button',{name:'Derived transcript · version 1'});
 await transcript.click();
 const panel=f.page.locator('.discussion-inspection');
 await panel.getByText('Attached spoken words',{exact:true}).waitFor();assert.doesNotMatch(await panel.innerText(),/Written caption/);
 await panel.getByRole('button',{name:'Back to discussion',exact:true}).click();
 assert.equal(await disclosure.evaluate(control=>control===document.activeElement),true);
 await f.msg.fill('Continue original settings');await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await messages.getByText('Continue original settings',{exact:true}).waitFor();
 assert.equal(f.writes.at(-1).body.conversation_id,first.conversation.id);
});

test('feedback Retry survives a lost HTTP response and reopening the same failed result',async t=>{
 const f=await reviewWorkspace(t);
 const {run}=await f.request('/records/'+f.a.id+'/feedback','POST',{expected_version:1});
 f.app.store.db.prepare("UPDATE runs SET status='failed',error=? WHERE id=?").run(JSON.stringify({retryable:true,message:'Synthetic retryable failure'}),run.id);
 // Retain the real, read-only Notes preview of this original failed result.
 // Run reads and both retry POSTs continue to use the live service.
 const retainedPreview=await f.request('/record-work?record_ids='+f.a.id);
 assert.ok(retainedPreview.work.some(row=>row.run_id===run.id));
 await f.page.route('**/api/v1/record-work?*',route=>route.fulfill({json:retainedPreview}));
 await f.page.reload();
 const clickOriginal=()=>f.page.locator('[data-note-work="'+run.id+'"]').click();
 await clickOriginal();const retry=f.page.getByRole('button',{name:'Retry',exact:true}),keys=[];
 let lostResponse,replayResponse;
 const firstLost=new Promise(resolve=>{lostResponse=resolve;}),replayConfirmed=new Promise(resolve=>{replayResponse=resolve;});
 await f.page.route('**/records/'+f.a.id+'/feedback',async route=>{
  keys.push(route.request().headers()['idempotency-key']);
  assert.equal(route.request().postDataJSON().retry_run_id,run.id);
  const response=await route.fetch();assert.equal(response.status(),202);
  if(keys.length===1){await route.abort('failed');lostResponse();return;}
  await route.fulfill({response});replayResponse();
 });
 await retry.click();await firstLost;await f.page.waitForFunction(()=>!!document.querySelector('.discussion-workspace > [role=status]')?.textContent);
 await f.back();await f.page.reload();
 await clickOriginal();await retry.click();await replayConfirmed;await f.page.locator('.discussion-inspection').getByText('AI is not configured. Your original has been saved.',{exact:true}).waitFor();
 assert.deepEqual(keys,['feedback-retry:'+run.id,'feedback-retry:'+run.id]);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,2);
});

test('previous service keeps an unsupported Reply draft and exact audio Retry makes no account write',async t=>{
 const f=await reviewWorkspace(t),{page,app,owner}=f;
 const daily=app.store.createMessage(owner,{text:'Earlier ordinary daily words'},'prior');
 const audio=app.store.createRecord(owner,{kind:'audio',text:'Original caption',meta:{text_layer:'original_text',transcript:{derived:true,text:'Verified spoken layer'}}},'audio');
 const run=app.runs.insert(owner,{kind:'feedback',record_id:audio.id,include_transcript:true});
 app.store.db.prepare("UPDATE runs SET status='failed',error=? WHERE id=?").run(JSON.stringify({retryable:true,message:'Prior failed attempt'}),run.id);
 // Captured from f11f21d's actual GET /config on an isolated synthetic service.
 const previous=require('./fixtures/pre-typed-replies-config.json'),advertised=previous.capabilities,writes=[];
 await page.route('**/api/v1/config',route=>route.fulfill({json:previous}));
 page.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(new URL(r.url()).pathname);});
 await page.reload();await page.locator('[data-card-nav=conversation]').click();
 const target=page.locator('[data-account-messages] [data-message-id="'+daily.id+'"]');await target.locator('summary').first().click();await target.getByRole('button',{name:'Reply',exact:true}).click();
 await f.msg.fill('Keep the exact selection');await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('This service cannot save a reply to this message. Your words and quote are kept in this draft.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Send',exact:true}).click();
 assert.equal(await f.msg.inputValue(),'Keep the exact selection');await page.locator('.conversation-reply-context').getByText(daily.text,{exact:true}).waitFor();
 const queue=await page.evaluate(async owner=>{
   const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');const drafts=new WorkspaceDrafts({getIdentity:()=>({origin:location.origin,userId:owner,generation:1})});
   try{return (await drafts.read('workspace-delivery-v1'))?.items||[];}finally{await drafts.close();}
 },owner);assert.equal(queue.length,0);
 await page.reload();await page.locator('[data-note-work="'+run.id+'"]').click();
 await page.getByText('This service cannot retry the saved source layers. Review the original before requesting new feedback.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Retry',exact:true}).count(),0);
 assert.ok(advertised.conversation_context_management);assert.equal(advertised.feedback_run_retry,undefined);assert.deepEqual(writes,[]);
 await f.back();await page.locator('[data-card-nav=conversation]').click();
 await page.locator('.conversation-reply-context').getByText(daily.text,{exact:true}).waitFor();assert.equal(await f.msg.inputValue(),'Keep the exact selection');
 // A verified upgrade can now deliver this exact retained draft using the real service.
 await page.unroute('**/api/v1/config');await legacyShell(page);await page.reload();await page.locator('[data-card-nav=conversation]').click();
 await page.locator('.conversation-reply-context').getByText(daily.text,{exact:true}).waitFor();assert.equal(await f.msg.inputValue(),'Keep the exact selection');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 const sent=page.locator('[data-account-messages] .message').filter({hasText:'Keep the exact selection'});
 await sent.locator('blockquote').waitFor();assert.equal(await sent.locator('blockquote').textContent(),daily.text);
 assert.deepEqual(writes,['/api/v1/messages']);
 assert.equal(f.writes[0].body.reply_to_message_id,daily.id);assert.equal(f.writes[0].body.text,'Keep the exact selection');
});

test('desktop reply recovery keeps one saved message after a provider timeout and an offline retry',async t=>{
 let attempts=0,allowReply=false;
 const provider=async(_url,{signal})=>{
  attempts++;
  if(!allowReply)return new Promise((_,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  return new Response(JSON.stringify({choices:[{message:{content:'Synthetic recovered reply'},finish_reason:'stop'}]}),{
   headers:{'content-type':'application/json'},
  });
 };
 const f=await reviewWorkspace(t,{desktop:true,provider});
 const {page,app,owner}=f;
 const viewport=page.locator('.web-conversations-page');
 await page.locator('[data-desktop-menu="'+f.a.id+'"]').click();
 await page.getByRole('menuitem',{name:'Reference in conversation',exact:true}).click();
 await f.msg.fill('Synthetic message awaiting retry');
 assert.equal(await viewport.getByRole('checkbox',{name:/reply/i}).count(),0);
 await viewport.getByRole('button',{name:'Send',exact:true}).click();
 const original=viewport.locator('[data-account-messages]').getByText('Synthetic message awaiting retry',{exact:true});
 await original.waitFor();
 const timeout=viewport.locator('.chat-timeout > summary');
 await timeout.click();
 const interrupted=viewport.getByText(/^The reply timed out( after \d+ attempts)?\. Your message is saved\.$/);
 await interrupted.waitFor();
 const failedAttempts=attempts;
 assert.ok(failedAttempts>=1);
 await page.reload();
 await page.locator('#sidebar-nav-conversation').click();
 await original.waitFor();
 const retry=viewport.getByRole('button',{name:'Retry reply',exact:true});
 await retry.waitFor();
 await page.context().setOffline(true);
 await retry.focus();await retry.press('Space');
 await viewport.getByText('Retry could not connect. Your message is saved.',{exact:true}).waitFor();
 assert.equal(await retry.evaluate(node=>document.activeElement===node),true,'failed retry keeps keyboard focus');
 await page.context().setOffline(false);
 let release,requested,retryRequests=0;
 const pending=new Promise(resolve=>release=resolve),started=new Promise(resolve=>requested=resolve);
 t.after(()=>release());
 await page.route('**/api/v1/runs/*/retry',async route=>{retryRequests++;requested();await pending;await route.continue().catch(()=>{});});
 await retry.press('Space');
 await started;
 await viewport.getByText('Retrying reply…',{exact:true}).waitFor();
 assert.equal(await viewport.getByText('Retry could not connect. Your message is saved.',{exact:true}).count(),0);
 assert.equal(await retry.evaluate(node=>document.activeElement===node),true,'pending retry keeps keyboard focus');
 assert.equal(await retry.getAttribute('aria-disabled'),'true');
 await retry.press('Space');
 allowReply=true;release();
 await viewport.locator('[data-account-messages]').getByText('Synthetic recovered reply',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);
 assert.equal(retryRequests,1);
 assert.ok(attempts>failedAttempts);
 assert.equal(app.store.db.prepare("SELECT count(*) n FROM messages WHERE user_id=? AND role='user'").get(owner).n,1);
 assert.equal(await original.count(),1);
});

test('the desktop note menu attaches a draft to the primary conversation without opening a discussion',async t=>{
 const f=await reviewWorkspace(t,{desktop:true});
 const select=async note=>{
  await f.page.locator('[data-desktop-menu="'+note.id+'"]').click();
  await f.page.getByRole('menuitem',{name:'Reference in conversation',exact:true}).click();
  await f.page.locator('.conversation-reference').getByText(note.text,{exact:true}).waitFor();
 };
 await select(f.a);
 await f.page.locator("[data-desktop-route=notes]").click();
 await select(f.b);
 await f.page.locator('.conversation-reference').getByText(f.a.text,{exact:true}).waitFor();
 assert.equal(f.writes.length,0);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='card'").get().n,0);
 await f.msg.fill('Compare both exact notes.');
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('Compare both exact notes.',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);
 assert.equal(f.writes[0].body.conversation_id,f.app.store.primaryConversation(f.owner).id);
 assert.deepEqual(f.writes[0].body.sources.map(source=>[source.record_id,source.version]),[[f.a.id,1],[f.b.id,1]]);
});

test('opening an edited note resumes its discussion without a chooser or a write',async t=>{
 const f=await reviewWorkspace(t);
 const first=await f.request('/messages','POST',{text:'Original discussion',card_context:{record_id:f.a.id,version:1},request_ai:false});
 await f.request('/records/'+f.a.id,'PATCH',{text:'New synthetic version',expected_version:1});
 await f.page.reload();
 await f.page.locator('[data-card-menu="'+f.a.id+'"]').click();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('Original discussion',{exact:true}).waitFor();
 const {context}=await f.request('/conversations/'+first.conversation.id+'/context');
 assert.equal(context.anchor.version,2);
 assert.deepEqual(context.sources,[]);
 assert.equal(f.writes.length,0);
 assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE kind='card'").get().n,1);
});

test('one voice card keeps its first reply after two corrections and uses the latest transcript on follow-up',async t=>{
 const calls=[];
 const provider=async(_url,{body})=>{
  calls.push(JSON.parse(body));
  const content=calls.length===1
   ? JSON.stringify({decision:'send',text:'Synthetic original voice response.',sources:[1]})
   : 'Synthetic response after corrections.';
  return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
 };
 const f=await reviewWorkspace(t,{desktop:true,provider});
 const {page,app,owner}=f;
 app.onboarding.save(owner,{expected_version:app.onboarding.get(owner).version,
  proactive:{enabled:true,timezone:'UTC',start:'',end:'',cards:false}},randomUUID());
 const id=randomUUID();
 app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id,owner,require('node:crypto').createHash('sha256').update(id).digest('hex'),
  'synthetic.wav','audio/wav',64,'/synthetic/voice.wav',new Date().toISOString());
 const {record}=await f.request('/records','POST',{kind:'audio',text:'Synthetic voice one',assets:[id],task_capture:'new',
  meta:{source:'web',text_layer:'derived_transcript',transcript:{original_asset_id:id,provider:'doubao',derived:true}}});
 app.tasks.tick();
 await page.reload();
 const card=page.locator('[data-record="'+record.id+'"]');
 await require('./helpers/ui.cjs').showAgentReplies(page);
 // Rendering precedes the IndexedDB receipt. The second load must prove
 // the saved preference, without toggling it again or racing the write.
 const shown=page.locator('[data-note-replies]:checked:enabled:not([aria-disabled="true"])');
 await shown.waitFor({state:'attached'});
 const preview=card.locator('[data-desktop-work]');
 await preview.waitFor();
 const originalRun=await preview.getAttribute('data-desktop-work');
 assert.ok(originalRun);
 const first=app.agents.contexts.lookupCard(owner,'tormie',{record_id:record.id,version:1}).conversation;
 for(const version of [1,2])
  await f.request('/records/'+record.id,'PATCH',{expected_version:version,text:'Synthetic corrected voice '+(version+1)});
 app.tasks.tick();
 const {work}=await f.request('/record-work?record_ids='+record.id);
 assert.equal(work.filter(item=>item.run_id===originalRun).length,1);
 await page.reload();
 await shown.waitFor({state:'attached'});
 await card.scrollIntoViewIfNeeded();
 await preview.waitFor();
 assert.equal(await preview.count(),1);
 assert.equal(await preview.getAttribute('data-desktop-work'),originalRun);
 assert.match(await preview.getAttribute('aria-label'),/Based on version 1/);
 await preview.click();
 const pane=page.getByRole('dialog',{name:'Note discussion',exact:true});
 await pane.getByText('Synthetic original voice response.',{exact:true}).waitFor();
 assert.equal(calls.length,1);
 assert.equal(f.writes.length,0);
 await pane.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic follow-up question');
 await pane.getByRole('button',{name:'Send',exact:true}).click();
 await pane.getByText('Synthetic response after corrections.',{exact:true}).waitFor();
 assert.equal(calls.length,2);
 assert.match(JSON.stringify(calls[1].messages),/Synthetic corrected voice 3/);
 assert.match(JSON.stringify(calls[1].messages),/Synthetic original voice response/);
 assert.equal(f.writes[0].body.conversation_id,first.id);
 assert.equal(app.store.db.prepare("SELECT count(*) n FROM conversation_contexts WHERE record_id=? AND kind='card'").get(record.id).n,1);
});

test('discussion input stays available while recorded activity is loading',async t=>{
 const f=await reviewWorkspace(t);
 const earlier=await f.request('/messages','POST',{text:'Earlier synthetic activity',card_context:{record_id:f.a.id,version:1},request_ai:true});
 const preview=await f.request('/record-work?record_ids='+f.a.id);
 assert.ok(preview.work.some(row=>row.run_id===earlier.run.id));
 let releaseWork,requestedWork;
 const waiting=new Promise(resolve=>releaseWork=resolve),requested=new Promise(resolve=>requestedWork=resolve);
 t.after(()=>releaseWork());
 let calls=0;
 await f.page.route('**/api/v1/record-work**',async route=>{
  if((new URL(route.request().url()).searchParams.get('record_ids')||'')!==f.a.id)return route.continue();
  calls++;
  requestedWork();
  await waiting;
  await route.continue();
 });
 await f.openMenu();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 await requested;
 assert.equal(calls,1);
 const send=f.page.getByRole('button',{name:'Send',exact:true});
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).count(),0);
 await f.msg.fill('Reply while activity loads');
 await send.click();
 await f.page.locator('[data-account-messages]').getByText('Reply while activity loads',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).count(),0);
 releaseWork();
 await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).first().waitFor();
 assert.equal(f.writes.length,1);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM messages WHERE text=?').get('Reply while activity loads').n,1);
});

test('failed recorded activity keeps the discussion composer usable and retries once',async t=>{
 const f=await reviewWorkspace(t);
 await f.request('/messages','POST',{text:'Earlier synthetic activity',card_context:{record_id:f.a.id,version:1},request_ai:true});
 let workCalls=0;
 await f.page.route('**/api/v1/record-work**',async route=>{
  if((new URL(route.request().url()).searchParams.get('record_ids')||'')!==f.a.id)return route.continue();
  workCalls++;
  if(workCalls===1)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'unavailable',message:'Synthetic activity unavailable'}})});
  return route.continue();
 });
 await f.openMenu();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 const retry=f.page.locator('.discussion-toolbar').getByRole('button',{name:'Try again',exact:true});
 await retry.waitFor();
 assert.match(await f.page.locator('.discussion-workspace > [role=status]').innerText(),/Synthetic activity unavailable/);
 await f.msg.fill('Reply despite activity failure');
 await f.page.getByRole('button',{name:'Send',exact:true}).click();
 await f.page.locator('[data-account-messages]').getByText('Reply despite activity failure',{exact:true}).waitFor();
 assert.equal(f.writes.length,1);
 await retry.click();
 await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).first().waitFor();
 assert.equal(workCalls,2);
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:'Try again',exact:true}).count(),0);
 assert.doesNotMatch(await f.page.locator('.discussion-workspace > [role=status]').innerText(),/Synthetic activity unavailable/);
 assert.equal(f.writes.length,1);
});

test('a late activity response for a previous note never appears in the next discussion',async t=>{
 const f=await reviewWorkspace(t);
 await f.request('/messages','POST',{text:'Earlier synthetic activity',card_context:{record_id:f.a.id,version:1},request_ai:true});
 let releaseA,requestedA;
 const held=new Promise(resolve=>releaseA=resolve),started=new Promise(resolve=>requestedA=resolve);
 t.after(()=>releaseA());
 await f.page.route('**/api/v1/record-work**',async route=>{
  const ids=new URL(route.request().url()).searchParams.get('record_ids')||'';
  if(ids===f.a.id){requestedA();await held;}
  await route.continue();
 });
 await f.openMenu();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 await started;
 await f.msg.fill('Draft on the first note');
 await f.back();
 await f.page.locator('[data-card-menu="'+f.b.id+'"]').click();
 await f.page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
 await f.msg.waitFor();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.matches(':enabled'));
 await f.msg.fill('Draft on the second note');
 const late=f.page.waitForResponse(response=>response.url().includes('/api/v1/record-work')&&response.url().includes(f.a.id));
 releaseA();
 await late;
 await f.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await f.msg.inputValue(),'Draft on the second note');
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:/Discussion reply/}).count(),0);
 assert.equal(await f.page.locator('.discussion-toolbar').getByRole('button',{name:'Try again',exact:true}).count(),0);
 assert.equal(f.writes.length,0);
});

test('recovering an updated-settings draft keeps the reviewed configuration', async t => {
 const f = await reviewWorkspace(t);
 await f.request('/messages','POST',{text:'Start prior discussion',card_context:{record_id:f.a.id,version:1},request_ai:false});
 f.saveSettings('Synthetic updated instructions');
 const updated = async () => {
   await f.discuss();
   await f.page.getByRole('button',{name:'Use updated settings'}).click();
   await f.page.getByRole('heading',{name:'Discuss note'}).waitFor();
   await f.msg.waitFor();
 };
 await updated();
 await f.msg.fill('Draft on updated settings');
 await f.back();
 await f.request('/records/'+f.a.id,'PATCH',{text:'Synthetic revised after draft',expected_version:1});
 await f.page.reload();
 await updated();
 await f.page.locator('[data-draft-recovery] button').click();
 await f.page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Draft on updated settings');
 assert.equal(f.writes.length,0);
});
