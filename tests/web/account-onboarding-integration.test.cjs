'use strict';
const{test}=require('node:test');const assert=require('node:assert/strict');const{createServer}=require('node:http');const{mkdtemp,rm}=require('node:fs/promises');const{tmpdir}=require('node:os');const{join}=require('node:path');const{chromium,webkit}=require('playwright');
async function fixture(t,{firstVisit=false,syntheticAI=false,provider}={}){
 const[{createApplication},{configuration},{createPreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'tormie-primary-guide-'));
 const serviceConfig=configuration({TORMIE_DATA_DIR:directory,...(syntheticAI?{DEEPSEEK_API_KEY:'synthetic'}:{TORMIE_AI_PROVIDER:'none'})});
 const app=createApplication({config:serviceConfig,...(syntheticAI?{startBackgroundWork:false,fetchImpl:provider|| (async()=>{
   const content=app.store.db.prepare('SELECT 1 FROM messages LIMIT 1').get()
     ?'Synthetic second reply.':JSON.stringify({decision:'send',text:'Synthetic card observation.',sources:[1]});
   return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
 })}:{})});
 const preview=createPreviewServer({application:app});const requests=[];
 const server=createServer((req,res)=>{if(req.url.startsWith('/api/v1/'))requests.push({path:new URL(req.url,'http://synthetic').pathname,method:req.method,owner:req.headers['x-tormie-user-id']});preview.emit('request',req,res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});const context=await browser.newContext({viewport:{width:1280,height:1000},serviceWorkers:'block'});const registered=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email:'synthetic-primary-guide@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(registered.status(),201);const user=(await registered.json()).user;
 const page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});assert.deepEqual(errors,[]);});
 const progress=async()=>{const response=await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}});assert.equal(response.status(),200);return(await response.json()).onboarding;};
 await page.goto(origin);if(!firstVisit)await openGuideFromAccount(page);const config=await(await context.request.get(origin+'/api/v1/config')).json();assert.equal(config.capabilities.shared_workspace,true);assert.equal(config.capabilities.ai,syntheticAI);const session=await(await context.request.get(origin+'/api/v1/auth/session')).json();assert.equal(session.user.id,user.id);
 return{app,page,context,origin,user,requests,progress};
}
const firstRecordResponse=page=>page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/onboarding'&&response.request().method()==='PUT'&&!!response.request().postDataJSON()?.first_record_id);
async function openGuideFromAccount(page){if(await page.locator('[data-workspace-close]').count())await page.locator('[data-workspace-close]').click();await page.locator('.account-row[data-desktop-route="settings"]').click();await page.getByRole('button',{name:'Continue getting started',exact:true}).click();await page.getByRole('heading',{name:'Getting started',exact:true}).waitFor();}
function noAutomaticProcessing(app,user,requests){assert.equal(app.store.listMessages(user.id).messages.length,0);assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);assert.equal(requests.filter(item=>item.method==='POST'&&['/api/v1/messages','/api/v1/agent/run','/api/v1/voice/transcribe'].includes(item.path)).length,0);}

test('primary shared guide saves an exact first original, continues to Connections and finishes against the same account service',async t=>{
 const{app,page,context,origin,user,requests,progress}=await fixture(t);assert.equal((await progress()).first_record_id,null);
 await page.getByRole('button',{name:'Write or record my first note',exact:true}).click();await page.getByRole('button',{name:'Show Markdown source',exact:true}).click();const editor=page.getByRole('textbox',{name:'Note Markdown source',exact:true});await editor.waitFor();assert.equal((await progress()).step,'record');const text='  Synthetic **shared first original** 你好🦦.\n\nKeep the exact original.  ';await editor.fill(text);assert.equal(await page.getByRole('checkbox',{name:'Brief response to typed text',exact:true}).isChecked(),false);
 const first=firstRecordResponse(page);await page.getByRole('button',{name:'Save note',exact:true}).click();const acknowledged=await first.catch(async error=>{throw new Error(JSON.stringify({error:error.message,progress:await progress(),requests,status:await page.locator('body').innerText()}));});const confirmed=(await acknowledged.json()).onboarding;assert.ok(confirmed.first_record_id);assert.equal(confirmed.status,'active');assert.equal(confirmed.step,'connections');const saved=app.store.getRecord(user.id,confirmed.first_record_id).record;assert.equal(saved.text,text);assert.equal(saved.version,1);assert.equal(saved.user_id,user.id);assert.equal(app.store.listRecords(user.id).records.length,1);assert.equal((await progress()).first_record_id,saved.id);noAutomaticProcessing(app,user,requests);
 await openGuideFromAccount(page);await page.getByText('Your first note is saved. Its original is available in Records.',{exact:true}).waitFor();await page.getByRole('button',{name:'Connect a service',exact:true}).click();const agent=page.locator('.agent-workspace');await agent.getByRole('heading',{name:'Agent space',exact:true}).waitFor();assert.equal(await agent.getByRole('button',{name:'Connections',exact:true}).getAttribute('aria-pressed'),'true');assert.equal((await progress()).first_record_id,saved.id);
 await openGuideFromAccount(page);await page.getByRole('button',{name:'Keep chatting',exact:true}).click();await page.locator('.account-conversation').getByRole('textbox',{name:'Message',exact:true}).waitFor();const complete=await progress();assert.equal(complete.status,'completed');assert.equal(complete.step,'finish');assert.equal(complete.first_record_id,saved.id);
 await page.locator('[data-card-nav=records]').click();await page.reload();await page.locator('[data-card-nav="records"]').click();await page.locator('[data-record="'+saved.id+'"]').waitFor();assert.equal(await page.getByRole('button',{name:'Write or record my first note',exact:true}).count(),0);const readBack=await context.request.get(origin+'/api/v1/records/'+saved.id,{headers:{'X-Tormie-User-ID':user.id}});assert.equal((await readBack.json()).record.text,text);assert.ok(requests.filter(item=>item.method==='PUT'&&item.path==='/api/v1/onboarding').every(item=>item.owner===user.id));noAutomaticProcessing(app,user,requests);
});

test('primary guide does not claim a first record until the actual account save acknowledgement is delivered',async t=>{
 const{app,page,user,requests,progress}=await fixture(t);await page.getByRole('button',{name:'Write or record my first note',exact:true}).click();await page.getByRole('button',{name:'Show Markdown source',exact:true}).click();const text='Synthetic first original with a delayed save acknowledgement.';await page.getByRole('textbox',{name:'Note Markdown source',exact:true}).fill(text);
 let release,arrived;const gate=new Promise(resolve=>release=resolve),stored=new Promise(resolve=>arrived=resolve);await page.route('**/api/v1/records',async route=>{if(route.request().method()!=='POST')return route.continue();const response=await route.fetch();arrived();await gate;await route.fulfill({response});});const confirmed=firstRecordResponse(page);await page.getByRole('button',{name:'Save note',exact:true}).click();await stored;
 assert.equal(app.store.listRecords(user.id).records.length,1);assert.equal((await progress()).first_record_id,null);assert.equal((await progress()).step,'record');noAutomaticProcessing(app,user,requests);release();const acknowledged=await confirmed.catch(async error=>{throw new Error(JSON.stringify({error:error.message,progress:await progress(),requests,status:await page.locator('body').innerText()}));});const result=(await acknowledged.json()).onboarding;assert.equal(result.first_record_id,app.store.listRecords(user.id).records[0].id);assert.equal(app.store.listRecords(user.id).records[0].text,text);assert.equal(result.step,'connections');noAutomaticProcessing(app,user,requests);
});

async function openTormie(page){
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-more-route=agent]').click();
 const toggle=page.locator('.agent-workspace').getByRole('switch',{name:'Proactive Mode'});
 await toggle.waitFor();
 return toggle;
}

test('welcome and Tormie share one switch, preserve hidden preferences and keep Account clear',async t=>{
 const {page,progress,app,user,requests}=await fixture(t,{firstVisit:true});
 const first=page.getByRole('switch',{name:'Proactive Mode'});
 await page.waitForFunction(()=>document.querySelector('[data-mode=enabled]')?.disabled===false);
 assert.equal(await first.isChecked(),true);
 assert.equal(await page.locator('.proactive-mode details,[data-mode=start],[data-mode=cards]').count(),0);
 const saved=page.waitForResponse(r=>r.url().endsWith('/onboarding')&&r.request().postDataJSON()?.proactive?.enabled===false);
 await first.click();await saved;
 const before=await progress();
 assert.equal(before.proactive.enabled,false);
 app.onboarding.save(user.id,{expected_version:before.version,proactive:{enabled:false,cards:true,start:'17:30',end:'21:15',timezone:'Asia/Singapore'}},require('node:crypto').randomUUID());
 await page.reload();
 await page.locator('.account-row[data-desktop-route="settings"]').click();
 await page.locator('[data-settings-section=account]').first().waitFor();
 assert.equal(await page.locator('.account-settings [data-mode],.account-settings [data-agenda]').count(),0);
 await page.reload();
 const toggle=await openTormie(page);
 assert.equal(await toggle.isChecked(),false);
 const enabled=page.waitForResponse(r=>r.url().endsWith('/onboarding')&&r.request().postDataJSON()?.proactive?.enabled===true);
 await toggle.click();await enabled;
 await page.locator('.agent-workspace [data-mode=enabled]:checked:enabled').waitFor();
 assert.equal(await page.locator('.agent-workspace [data-mode]').count(),1);
 assert.equal(await page.locator('.agent-workspace [data-agenda]').count(),0);
 assert.deepEqual((await progress()).proactive,{enabled:true,configured:true,cards:true,start:'17:30',end:'21:15',timezone:'Asia/Singapore'});
 if(process.env.TORMIE_MODE_PREVIEW)await page.screenshot({path:process.env.TORMIE_MODE_PREVIEW});
 noAutomaticProcessing(app,user,requests);
});

test('schedule presents the appointment independently of the Agent check and saves across clients',async t=>{
 const {app,page,progress,user,requests}=await fixture(t,{firstVisit:true});
 await page.waitForFunction(()=>document.querySelector('[data-mode=enabled]')?.disabled===false);
 const owner=user.id;
 const {randomUUID}=require('node:crypto');
 const mode=app.store.proactive;
 assert.equal((await progress()).proactive.configured,true);
 const record=app.store.createRecord(owner,{text:'Synthetic trial at 15:00',meta:{source:'web'}},randomUUID());
 const start=new Date(Date.now()+86400000);start.setHours(15,0,0,0);
 const later=new Date(+start+75*60000).toISOString();
 app.store.transaction(()=>{
   mode.enroll(owner,record,0);
   mode.agenda.put(owner,{record_id:record.id,version:1},{title:'Synthetic trial',start:start.toISOString(),end:null},false);
   app.store.db.prepare('INSERT INTO proactive_schedule VALUES(?,?)').run(record.id,later);
 });
 const open=page.locator('[data-month-schedule]');
 await open.click();
 const dialog=page.locator('dialog.tm-agenda');
 await dialog.locator('.tm-plan').click();
 assert.equal(await dialog.locator('[data-start]').inputValue().then(s=>s.slice(-5)),'15:00');
 assert.equal(await dialog.locator('[data-times] input').inputValue().then(s=>s.slice(-5)),'16:15');
 const download=page.waitForEvent('download');
 await dialog.locator('[data-export] button').click();
 const ics=require('node:fs').readFileSync(await (await download).path(),'utf8');
 assert.ok(ics.includes('DTSTART:'+start.toISOString().replace(/[-:]/g,'').replace('.000','')));
 assert.ok(ics.includes('SUMMARY:Synthetic trial\r\n'));
 assert.ok(!ics.includes('Synthetic trial at 15:00'));
 await dialog.locator('[data-title]').fill('Updated trial');
 await dialog.getByRole('button',{name:'Remove follow-up'}).click();
 await dialog.locator('.tm-save').click();
 await dialog.locator('.tm-plan').filter({hasText:'Updated trial'}).waitFor();
 const [saved]=mode.agenda.list(owner).plans;
 assert.deepEqual(saved.checks,[]);
 assert.equal(saved.event.title,'Updated trial');
 assert.ok(requests.some(r=>r.path==='/api/v1/agenda'&&r.method==='PUT'&&r.owner===owner));
 await dialog.locator('[data-close]').click();
 await openTormie(page);
 await page.locator('.agent-workspace [data-tab=tasks]').click();
 await page.locator('[data-agenda]').click();
 await dialog.locator('.tm-plan').filter({hasText:'Updated trial'}).waitFor();
});

test('Tormie overview opens the editable proactive instructions in the real AGENTS.md',async t=>{
 const {page,app,user}=await fixture(t,{firstVisit:true});
 await page.waitForFunction(()=>document.querySelector('[data-mode=enabled]')?.disabled===false);
 await page.locator('#sidebar-nav-conversation').click();
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).first().click();
 await page.getByRole('button',{name:'Edit AGENTS.md'}).click();
 const editor=page.locator('[name=workspace-markdown]');
 const text=await editor.inputValue();
 assert.match(text,/## Proactive Mode/);
 assert.match(text,/## Deep Reflection/);
 await page.getByRole('button',{name:'Deep Reflection',exact:true}).click();
 assert.equal(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'## Deep Reflection');
 await editor.fill(text+'\nSynthetic owner preference.');
 await page.getByRole('button',{name:'Save file',exact:true}).click();
 await page.getByText('File saved.',{exact:true}).waitFor();
 assert.match(app.agents.readSpace(user.id).prompt,/Synthetic owner preference/);
 await page.locator('.agent-workspace [data-tab=overview]').first().click();
 await page.waitForFunction(()=>document.querySelector('.agent-workspace textarea[name=prompt]')?.value.includes('Synthetic owner preference'));
});

test('a proactive reply opens on its note and accepts a follow-up in the same discussion',async t=>{
 const {page,app,user}=await fixture(t,{firstVisit:true,syntheticAI:true});
 await page.waitForFunction(()=>document.querySelector('[data-mode=enabled]')?.disabled===false);
 const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
 grantSyntheticProcessing(app,user.id);
 await page.locator('#sidebar-nav-records').click();
 await page.locator('[data-capture-rest]').click();
 const composer=page.locator('#captureForm');
 await composer.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic first original');
 const saved=page.waitForResponse(r=>r.url().endsWith('/library/captures')&&r.request().method()==='POST');
 await composer.getByRole('button',{name:'Save',exact:true}).click();
 const {record}=await (await saved).json();
 app.tasks.tick();
 await require('./helpers/ui.cjs').showAgentReplies(page);
 await page.locator('[data-record="'+record.id+'"] [data-desktop-work]').click({timeout:30000});
 const db=app.store.db;
 const reply=db.prepare("SELECT * FROM messages WHERE role='assistant'").get();
 assert.ok(reply);
 await page.getByText('Synthetic card observation.',{exact:true}).last().waitFor();
 await page.getByLabel('Message',{exact:true}).last().fill('Synthetic follow up');
 await page.getByRole('button',{name:'Send',exact:true}).last().click();
 await page.getByText('Synthetic second reply.',{exact:true}).last().waitFor();
 assert.deepEqual(db.prepare('SELECT conversation_id FROM messages ORDER BY rowid').all().map(m=>m.conversation_id),Array(3).fill(reply.conversation_id));
 assert.notEqual(reply.conversation_id,app.store.primaryConversation(user.id).id);
 const followUp=JSON.parse(db.prepare("SELECT input FROM runs WHERE kind='conversation' AND conversation_id=?").get(reply.conversation_id).input);
 assert.equal(followUp.tools_authorized,true);
 assert.equal(followUp.context_anchor.record_id,record.id);
});

test('sparkle explores with real Notes and Library receipts, reopens once and supports Explore further',async t=>{
 let release;
 const held=new Promise(resolve=>{release=resolve;});
 const calls=[];
 const provider=async(_,options)=>{
   calls.push(JSON.parse(options.body));
   await held;
   return Response.json({choices:[{message:{content:'Synthetic reflection '+calls.length+'.'},finish_reason:'stop'}]});
 };
 const {page,app,user}=await fixture(t,{firstVisit:true,syntheticAI:true,provider});
 t.after(()=>release());
 await page.waitForFunction(()=>document.querySelector('[data-mode=enabled]')?.disabled===false);
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user.id);
 const {reading,libraryAgentResult}=await import('../fixtures/library-agent.mjs');
 app.library.organize=libraryAgentResult;
 app.library.setSettings(user.id,{enabled:true,agent_read_enabled:true,disclosure_version:app.library.privacy.disclosure().version});
 app.library.capture(user.id,{text:reading},'library-reading');
 assert.equal(await app.library.processNext(),true);
 const save=text=>app.store.createRecord(user.id,{text},require('node:crypto').randomUUID());
 save('In earlier fieldwork at the old pier, the first birds returned a full season after the seagrass.');
 const note=save('Reading The Silent Garden made me wonder what a quiet shoreline tells us. At the new pier the seagrass is back, but the birds are still missing.');
 await page.reload();
 await page.locator('#sidebar-nav-records').click();
 const sparkle=page.locator('[data-desktop-discuss="'+note.id+'"]');
 const explore=async()=>{await page.locator('[data-record="'+note.id+'"]').hover();await sparkle.click();};
 const pane=page.getByRole('dialog',{name:'Note discussion'});
 // The workspace's temporary close button is hidden once the discussion header mounts.
 const back=pane.locator('.account-conversation-heading').getByRole('button',{name:'Back to note',exact:true});
 const db=app.store.db;
 const rows=()=>db.prepare('SELECT * FROM runs').all();
 try{
   await explore();
   await pane.getByText('Related notes',{exact:true}).waitFor();
   await pane.getByText('Notes read',{exact:true}).waitFor();
   await pane.getByText('Library sources',{exact:true}).click();
   await pane.locator('[data-tool-source]:visible').filter({hasText:reading}).click();
   await pane.locator('.discussion-inspection-body').filter({hasText:reading}).waitFor();
   await pane.getByRole('button',{name:/Back to discussion|Close details/}).click();
   await pane.getByText('Library sources',{exact:true}).click();
   await pane.getByRole('button',{name:'Stop reply'}).waitFor();
   await back.click();
   await pane.waitFor({state:'hidden'});
   await explore();
   await pane.getByText('Exploring this note…',{exact:true}).first().waitFor();
   assert.equal(rows().length,1);
   assert.equal(calls.length,1);
   assert.match(JSON.stringify(calls[0].messages),/earlier fieldwork/);
   assert.match(JSON.stringify(calls[0].messages.filter(m=>m.role==='user')),/## Deep Reflection/);
   assert.doesNotMatch(JSON.stringify(calls[0].messages.filter(m=>m.role==='system')),/## Deep Reflection|## Proactive Mode/);
   const first=JSON.parse(rows()[0].input);
   assert.equal(first.context_anchor.record_id,note.id);
   assert.equal(first.tools_authorized,true);
   assert.equal(first.card_reflection,'start');
   const recall=first.tool_state.requests.find(item=>item.tool==='tormie_library_recall');
   assert.ok(recall.result.evidence.some(item=>item.source.quote===reading));
   const file=app.workspace.current(user.id).files.find(item=>item.path==='AGENTS.md');
   app.workspace.commit(user.id,'tormie',{expected_revision:app.workspace.current(user.id).revision,
     changes:[{op:'replace',path:file.path,content:file.content.replace('## Deep Reflection','## Deep Reflection\nSYN_NEXT_REFLECTION'),base_hash:file.hash}]},require('node:crypto').randomUUID());
 }finally{release();}
 await pane.getByText('Synthetic reflection 1.',{exact:true}).waitFor();
 await back.click();
 await pane.waitFor({state:'hidden'});
 await explore();
 await pane.getByText('Synthetic reflection 1.',{exact:true}).waitFor();
 assert.equal(calls.length,1);
 const draft=pane.getByRole('textbox',{name:'Message',exact:true});
 await draft.fill('Keep this unsent question.');
 await pane.getByLabel('More',{exact:true}).click();
 await pane.getByRole('button',{name:'Explore further'}).click();
 await pane.getByText('Synthetic reflection 2.',{exact:true}).waitFor();
 assert.equal(await draft.inputValue(),'Keep this unsent question.');
 assert.equal(rows().length,2);
 assert.match(JSON.stringify(calls[1].messages.filter(m=>m.role==='user')),/SYN_NEXT_REFLECTION/);
 assert.doesNotMatch(JSON.stringify(calls[1].messages.filter(m=>m.role==='system')),/SYN_NEXT_REFLECTION/);
 assert.equal(rows()[0].conversation_id,rows()[1].conversation_id);
 assert.notEqual(rows()[0].conversation_id,app.store.primaryConversation(user.id).id);
});

test('Automations shares the Agent filter, account switch and task editor without running work',async t=>{
 const {page,progress,app,user,requests}=await fixture(t,{firstVisit:true});
 await openTormie(page);
 await page.locator('[data-automations]').click();
 const filter=page.locator('[data-auto-filter]');
 await filter.waitFor();
 assert.equal(await filter.inputValue(),'tormie');
 await filter.selectOption('');
 const mode=page.locator('[data-auto-mode]');
 await mode.waitFor();
 const before=(await progress()).proactive;
 const saved=page.waitForResponse(r=>r.url().endsWith('/onboarding')&&r.request().method()==='PUT');
 await mode.click();await saved;
 assert.equal((await progress()).proactive.enabled,!before.enabled);
 await page.locator('[data-auto-agent="tormie"]:enabled').first().waitFor();
 if(process.env.DEV_ARTIFACT_DIR)await page.locator('.account-settings').screenshot({path:join(process.env.DEV_ARTIFACT_DIR,'automations.png')});
 await page.locator('[data-auto-agent="tormie"]').first().click();
 await page.locator('.agent-workspace [data-new-task]').waitFor();
 noAutomaticProcessing(app,user,requests);
});

test('Automations deep link separates Agent tasks and keeps failed loads visible',async t=>{
 const {page,origin,app,user,requests}=await fixture(t,{firstVisit:true});
 const other='20000000-0000-4000-8000-000000000047';
 const roster=[{id:'tormie',name:'Tormie'},{id:other,name:'Synthetic research'}];
 await page.route('**/api/v1/agents',r=>r.fulfill({json:{agents:roster}}));
 let fail=true;
 await page.route('**/api/v1/agents/*/tasks',r=>{
   const builtin=r.request().url().includes('/tormie/');
   if(!builtin&&fail)return r.fulfill({status:503,json:{error:{message:'Synthetic failure'}}});
   return r.fulfill({json:builtin?{tasks:[],schedules:[{id:'weekly',title:'Weekly review',pending_review:true,enabled:false}]}:
     {tasks:[{id:'follow',title:'Follow up <safely>',trigger:'note.created',enabled:true}]}});
 });
 await page.goto(origin+'/?settings=automations');
 await page.locator('[data-auto-retry]').waitFor();
 assert.equal(await page.locator('[data-auto-task=weekly]').count(),1);
 fail=false;await page.locator('[data-auto-retry]').click();
 await page.locator('[data-auto-task=follow]').waitFor();
 assert.match(await page.locator('[data-auto-task=follow]').innerText(),/Follow up <safely>/);
 const filter=page.locator('[data-auto-filter]');
 const list=page.locator('.choice-menu:popover-open');
 await filter.click();
 await list.getByRole('option',{selected:true}).waitFor();
 await page.keyboard.press('End');
 assert.equal(await filter.inputValue(),'');
 await page.keyboard.press('Escape');
 assert.ok(await filter.evaluate(node=>node===document.activeElement));
 await filter.click();
 await list.getByRole('option',{name:'Synthetic research',exact:true}).click();
 assert.equal(await filter.inputValue(),other);
 assert.equal(await page.locator('[data-auto-task=weekly],[data-auto-mode],[data-library-organize]').count(),0);
 assert.equal(await page.locator('[data-auto-task=follow]').getAttribute('data-auto-agent'),other);
 await filter.press('Space');
 await list.waitFor();
 await page.keyboard.press('Home');
 await page.keyboard.press('Enter');
 assert.equal(await filter.inputValue(),'');
 assert.equal(await page.locator('[data-auto-task]').count(),2);
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:860});
  await page.mouse.move(0,0);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.locator('.as-panel').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  const choices=await page.locator('[data-auto-filter],[data-capture-default]').evaluateAll(nodes=>nodes.map(n=>{
    const style=getComputedStyle(n),rect=n.getBoundingClientRect();
    return {right:rect.right,height:rect.height,appearance:style.appearance,arrow:style.backgroundImage,
      inset:parseFloat(style.paddingInlineEnd),fill:style.backgroundColor};
  }));
  assert.equal(choices.length,2);
  for(const choice of choices){
    assert.equal(choice.appearance,'none');
    assert.match(choice.arrow,/svg/);
    assert.ok(choice.inset>=28);
    assert.equal(choice.fill,'rgba(0, 0, 0, 0)');
    assert.ok(choice.height>=(width===390?44:32));
    assert.ok(Math.abs(choice.right-choices[0].right)<1);
  }
  if(process.env.DEV_ARTIFACT_DIR)await page.locator('.account-settings').screenshot({path:join(process.env.DEV_ARTIFACT_DIR,'automations-'+width+'.png')});
 }
 noAutomaticProcessing(app,user,requests);
});
