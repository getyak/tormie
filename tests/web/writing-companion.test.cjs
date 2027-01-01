const {test}=require('node:test');
const assert=require('node:assert/strict');
const {webkit}=require('playwright');

test('Mac writing observes only after opt-in, waits for an Agent-selected event, then retires the offer',async t=>{
 const {fixture}=await import('../../apps/macos-prototype/tests/helpers/mac-surface.mjs');
 const capabilities={desktop_application:true,conversation_context_management:true,shared_agent_conversation:true,ai:true,writing_companion:true,proactive_mode:true};
 const {page,errors}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true,openCapture:false,capabilities});
 const id='30000000-0000-4000-8000-000000000001';
 const conversation={id,kind:'primary',agent_id:'tormie',is_primary:true};
 const history=Array.from({length:24},(_,index)=>({
  id:'synthetic-'+index,conversation_id:id,role:index%2?'user':'assistant',
  text:'Synthetic long conversation. '.repeat(8),created_at:'2026-11-10T00:00:00Z',sequence:index+1
 }));
 const calls=[],sent=[];
 let enabled=false;
 await page.route('**/api/shared/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname.replace('/api/shared','');
  const ok=json=>route.fulfill({json});
  if(path==='/config')return ok({capabilities});
  if(path==='/conversation-agents')return ok({agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'available'}]});
  if(path==='/conversation')return ok({conversation});
  if(path==='/conversations/'+id+'/context')return ok({context:{revision:1,sources:[]}});
  if(path==='/messages'){if(req.method()==='POST')sent.push(req.postDataJSON());return ok({conversation,conversation_id:id,messages:history,runs:[]});}
  if(path==='/writing-companion'){
   if(req.method()==='GET')return ok({enabled,ready:true,epoch:'synthetic'});
   const body=req.postDataJSON();calls.push(body);
   if(calls.length===1)return ok({revision:body.revision,decision:'wait',topic:'launch',condition:'reconsider after a break',wake:{idle_ms:150}});
   return ok({revision:body.revision,decision:'offer',anchor:'launch',content:'What felt different on Saturday?',sources:[{record_id:'note',version:2,coordinate:'original_text',quote:'Synthetic Saturday',captured_at:'2026-11-10T00:00:00Z'}],tools:['tormie_notes_search']});
  }
  return route.fallback();
 });
 await page.locator('[data-capture-rest]').click();
 const editor=page.locator('[data-capture-editor] [contenteditable=true]:visible').first();
 await editor.fill('Synthetic private thought.');
 await page.waitForTimeout(1800);assert.equal(calls.length,0);
 enabled=true;
 await page.evaluate(()=>window.dispatchEvent(new Event('writing-settings')));
 await editor.fill('Synthetic: why did I miss the launch?');
 const entry=page.locator('[data-writing-ai]');
 await page.locator('[data-writing-ai][data-discovery]').waitFor();
 assert.equal(calls[1].event,'idle');assert.equal(calls[1].previous.topic,'launch');
 assert.equal(await editor.evaluate(el=>el===document.activeElement),true);
 await entry.click();
 const aside=page.locator('.writing-observation');
 await aside.getByText('What felt different on Saturday?').waitFor();
 await page.waitForFunction(()=>{const m=document.querySelector('.writing-observation')?.parentElement.querySelector('.message-scroller');return m&&m.scrollHeight>m.clientHeight;});
 const fits=()=>aside.evaluate(el=>{
  const timeline=el.parentElement.querySelector('.message-scroller');
  return el.scrollHeight<=el.clientHeight+1&&el.getBoundingClientRect().bottom<=timeline.getBoundingClientRect().top+1;
 });
 assert.ok(await fits(),'A long history must not clip a short suggestion');
 if(process.env.WRITING_PROOF)await page.screenshot({path:process.env.WRITING_PROOF});
 await aside.getByText('Discuss',{exact:true}).click();
 const chat=page.locator('textarea[name=message]');
 assert.match(await chat.inputValue(),/What felt different/);
 assert.deepEqual(sent,[]);
 await editor.fill('I needed the time to think.');
 assert.equal(await aside.locator('blockquote').count(),0);
 assert.ok(await fits(),'The companion controls remain visible above the conversation');
 const pause=await aside.getByText('Pause for this note').elementHandle();
 await page.keyboard.insertText(' 继续写。');
 assert.ok(await pause.evaluate(el=>el.isConnected),'Typing should retain the pause button');
 await aside.getByText('Pause for this note').click();
 await editor.fill('Synthetic second launch.');
 await page.waitForTimeout(1850);
 assert.equal(calls.length,2);assert.deepEqual(errors,[]);
});

test('Mac Agent overview controls an actual isolated service session through the pinned bridge',async t=>{
 const {fixture}=await import('../../apps/macos-prototype/tests/helpers/mac-surface.mjs');
 const {handleAccountAPI}=await import('../../apps/macos-prototype/account-api.mjs');
 const {serviceRequest}=await import('../../apps/macos-prototype/service-transport.mjs');
 const {createApplication}=await import('../../server/http.mjs');
 const {configuration}=await import('../../server/config.mjs');
 const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
 const {randomUUID}=require('node:crypto');
 const {mkdtempSync,rmSync}=require('node:fs');
 const dir=mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'writing-bridge-'));
 const calls=[];
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic'}),startBackgroundWork:false,
  fetchImpl:async(url,options)=>{
   calls.push(JSON.parse(options.body));
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({decision:'offer',anchor:'Saturday',content:'What changed on Saturday?'})}}]});
  }});
 const server=require('node:http').createServer(app.handle);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();server.close();await app.close();rmSync(dir,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+server.address().port;
 const user=app.store.createUser('synthetic@example.invalid','synthetic-pass');
 const token=app.store.issueSession(user.id).token;
 grantSyntheticProcessing(app,user.id);
 app.onboarding.save(user.id,{expected_version:app.onboarding.get(user.id).version,proactive:{enabled:true,start:'',end:'',timezone:'UTC',cards:false}},randomUUID());
 const store={data:{}};
 const account={session:{user},store,current:()=>true,signedInRequest:(path,opts)=>serviceRequest(origin,path,{...opts,token,owner:user.id})};
 const capabilities={desktop_application:true,conversation_context_management:true,shared_agent_conversation:true,agent_space:true,agent_module:true,ai:true,writing_companion:true,writing_sessions:true,proactive_mode:true};
 const {page,errors,state}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true,openCapture:false,capabilities,account:{userId:user.id,origin}});
 const failures=[];
 let draftID;
 await page.route('**/api/records?receipt=local',async route=>{
  const {text,writingRecordID,receipt}=route.request().postDataJSON();
  const record=app.store.createRecord(user.id,{text,id:writingRecordID,meta:{source:'macos'}},receipt,{interactive:true});
  state.records.unshift({...record,createdAt:record.captured_at,syncState:'synced'});
  state.recordsRevision=randomUUID();
  return route.fulfill({json:{recordId:record.id,record:state.records[0]}});
 });
 await page.route('**/api/shared/**',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/shared','');
  if(!/^\/(privacy|agents|conversation-agents|onboarding|writing-companion|messages|conversations)/.test(path))return route.fallback();
  try{
   if(path==='/writing-companion'&&req.method()==='POST')draftID=req.postDataJSON().draft_id;
   const json=await handleAccountAPI({account,store,epoch:1,path:path+url.search,method:req.method(),body:req.postDataJSON()??undefined});
   return route.fulfill({json});
  }catch(e){failures.push([path,e.message]);return route.fulfill({status:e.status||500,json:{error:e.message}});}
 });
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-more-route=agent]').click();
 const toggle=page.locator('[data-writing-enabled]');
 try{await toggle.waitFor();}catch(e){throw Error(JSON.stringify([errors,failures,await page.locator('body').innerText()]).slice(0,900));}
 assert.equal(await toggle.isChecked(),false);
 await toggle.click();
 await page.locator('[data-writing-enabled]:checked:enabled').waitFor();
 if(process.env.WRITING_SETTINGS)await page.screenshot({path:process.env.WRITING_SETTINGS});
 assert.equal(calls.length,0);
 await page.locator('#sidebar-nav-records').click();
 await page.locator('[data-capture-rest]').click();
 const editor=page.locator('[data-capture-editor] [contenteditable=true]:visible').first();
 await editor.fill('Synthetic Saturday.');
 const star=page.locator('[data-draft-chat]');
 try{
  await page.locator('[data-draft-chat][data-unread]').waitFor({timeout:6000});
  assert.equal(calls.length,1);
  if(process.env.DRAFT_STAR)await page.screenshot({path:process.env.DRAFT_STAR});
  await star.click();
  await page.getByText('Draft chat',{exact:true}).first().waitFor({timeout:4000});
  await page.locator('[data-draft-chat]:not([data-unread])').waitFor({timeout:2000});
  assert.equal(await page.getByText('What changed on Saturday?',{exact:true}).count(),1);
  if(process.env.DRAFT_CHAT)await page.screenshot({path:process.env.DRAFT_CHAT});
  const before=app.agents.contexts.writing(user.id,draftID);
  await star.click();
  await page.locator('[data-draft-chat][aria-expanded=false]').waitFor();
  await editor.fill('Synthetic Saturday again.');
  await page.locator('[data-draft-chat][data-unread]').waitFor();
  await page.locator('[data-capture-save]:visible').first().click();
  const saved=page.locator('[data-desktop-discuss="'+draftID+'"]');
  await saved.waitFor();
  assert.equal(await saved.getAttribute('data-unread'),'');
  assert.equal(app.store.cardContexts.get(user.id,before.id).anchor.record_id,draftID);
  if(process.env.SAVED_STAR)await page.screenshot({path:process.env.SAVED_STAR});
  await saved.click();
  await page.getByText('What changed on Saturday?',{exact:true}).first().waitFor();
  // The message renders before chat.open() resolves and marks the saved discussion read.
  await page.locator('[data-desktop-discuss="'+draftID+'"]:not([data-unread])').waitFor({state:'attached',timeout:2000});
  assert.equal(await saved.getAttribute('data-unread'),null);
 }catch(e){throw Error(JSON.stringify([String(e),errors,failures,await page.locator('body').innerText()]).slice(0,1400));}
 assert.deepEqual(errors,[]);
});

test('IME composition stays private, Agent event filters survive typing, late results cannot reopen a paused draft',async t=>{
 const {fixture}=await import('../../apps/macos-prototype/tests/helpers/mac-surface.mjs');
 const {page,errors}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true,openCapture:false});
 await page.clock.install();
 await page.evaluate(async()=>{
  const {createWritingCompanion}=await import('/writing-companion.mjs');
  const entry=document.createElement('button'),editor=document.createElement('textarea'),node=document.createElement('section');
  document.body.prepend(editor,entry,node);
  const getIdentity=()=>({origin:'https://synthetic.example.invalid',userId:'synthetic',workspaceKey:'test',generation:1});
  window.posts=[];window.caretReads=0;
  const request=async(path,opts)=>{
   if(!opts.body)return {enabled:true,ready:true,epoch:'mock'};
   posts.push(opts.body);
   if(posts.length===1)return {decision:'wait',revision:opts.body.revision,topic:'复盘',condition:'等新段落',wake:{events:['paragraph'],settle_ms:256}};
   return new Promise(resolve=>{window.deliver=()=>resolve({decision:'offer',revision:opts.body.revision,anchor:'新段落',content:'Late question',sources:[]});});
  };
  const agent=createWritingCompanion({host:{getIdentity,request},editor,entry,current:()=>true,foreground:()=>true,read:()=>editor.value,caret:()=>{caretReads++;return editor.value.length;}});
  agent.setOpen(true);agent.show(true);agent.mount({node});
  editor.focus();
  window.scenario={agent,editor,node,write(text){editor.value=text;agent.edit();}};
 });
 await page.evaluate(()=>{scenario.editor.dispatchEvent(new CompositionEvent('compositionstart'));scenario.write('weishenme');});
 await page.clock.fastForward(5000);
 assert.equal(await page.evaluate(()=>posts.length),0);
 await page.evaluate(()=>{scenario.write('为什么？');scenario.editor.dispatchEvent(new CompositionEvent('compositionend'));});
 await page.evaluate(()=>{scenario.write('为什么？继续');scenario.write('为什么？');});
 assert.equal(await page.evaluate(()=>caretReads),0,'No Markdown caret mapping while typing');
 await page.clock.fastForward(4000);
 assert.equal(await page.evaluate(()=>posts[0].draft),'为什么？');
 await page.evaluate(()=>scenario.write('为什么？继续写。'));
 await page.clock.fastForward(5000);
 assert.equal(await page.evaluate(()=>posts.length),1);
 await page.evaluate(()=>scenario.write('为什么？新段落\n'));
 await page.clock.fastForward(260);
 assert.equal(await page.evaluate(()=>posts[1].event),'paragraph');
 await page.evaluate(()=>{scenario.node.querySelector('button').click();deliver();});
 assert.doesNotMatch(await page.evaluate(()=>scenario.node.innerText),/Late question/);
 assert.deepEqual(errors,[]);
});

test('Mac Notes retains the heading and caret without copying the entire draft for ordinary prose',async t=>{
 const {fixture}=await import('../../apps/macos-prototype/tests/helpers/mac-surface.mjs');
 const {page,errors}=await fixture(t,webkit,{desktop:true,native:true,signedIn:true});
 const field=page.locator('[data-capture-editor] [contenteditable=true]:visible').first();
 await field.focus();
 await page.keyboard.insertText('#');
 await page.keyboard.press('Space');
 await page.keyboard.insertText('合成标题');
 await field.locator('h1').waitFor();
 await field.evaluate(el=>{
  const slot=el.closest('[data-capture-editor]');
  const animate=slot.animate;
  window.lineMotions=0;
  slot.animate=function(frames,...rest){
   if(frames[0]?.paddingBottom)window.lineMotions++;
   return animate.call(this,frames,...rest);
  };
 });
 await page.keyboard.press('Enter');
 await field.evaluate(el=>{
  const clone=el.cloneNode;
  window.copies=0;
  el.cloneNode=function(deep){if(deep)window.copies++;return clone.call(this,deep);};
 });
 for(const c of '新的一年。')await page.keyboard.insertText(c);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const state=await field.evaluate(el=>({
  lineMotions:window.lineMotions,copies:window.copies,heading:el.querySelector('h1')?.textContent,body:el.querySelector('p')?.textContent,
  inBody:el.querySelector('p')?.contains(getSelection().anchorNode)
 }));
 assert.match(state.heading,/合成标题/);
 assert.match(state.body,/新的一年。/);
 assert.ok(state.inBody);
 assert.equal(state.copies,0);
 assert.equal(state.lineMotions,0);
 assert.deepEqual(errors,[]);
});
