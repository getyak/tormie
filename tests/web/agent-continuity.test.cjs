const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');

async function fixture(t, seed = {}) {
 const server=createServer(async(req,res)=>{
  if(req.url==='/')return res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><button id="entrance">Conversation</button></body></html>');
  try{const file=req.url.startsWith('/vendor/')?join(__dirname,'../../node_modules',req.url.slice(8)):join(__dirname,'../../apps/web',req.url);res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const profile=await mkdtemp(join(tmpdir(),'tormie-continuity-synthetic-'));
 const context=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launchPersistentContext(profile,{headless:true,viewport:{width:1300,height:900}});const page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(60000);
 t.after(async()=>{await context.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});});await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async seed=>{
  const {createDesktopWorkspace}=await import('/desktop-workspace.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};window.calls=[];window.spaces={};
  window.cloudAI=seed.cloudAI??true;window.roster=[{id:'tormie',name:'Tormie',location:'cloud'},{id:'20000000-0000-4000-8000-000000000002',name:'Pi',status:'online',location:'mac'},{id:'20000000-0000-4000-8000-000000000003',name:'Claude',status:'offline',location:'mac'}];
  window.sharedID='30000000-0000-4000-8000-000000000001';window.syntheticMessages=[{id:'40000000-0000-4000-8000-000000000001',role:'assistant',agent_id:'tormie',agent_name:'Tormie',text:'Synthetic earlier reply',sources:[]}];
  for(const a of roster)spaces[a.id]={version:1,updated_at:'2026-11-12T00:00:00Z',profile:{name:a.name,tagline:'',role:'',pose:'idle'},soul:'',prompt:'Synthetic instructions',memory:[],skills:[],links:[]};
  window.request=async(path,options={})=>{
   calls.push({path,method:options.method,body:options.body,key:options.idempotencyKey});
   if(window.spaceGate&&path.endsWith('/space')&&!options.method)await spaceGate;
   if(window.rosterGate&&path==='/conversation-agents'){window.rosterRequested=true;await rosterGate;}
   if(path==='/config')return {product:'Tormie',capabilities:{typed_replies:true,shared_agent_conversation:true}};
   if(path==='/conversation')return{conversation:{id:sharedID,kind:'shared'}};
   if(path==='/assets'&&options.method==='POST')return{asset:{id:'90000000-0000-4000-8000-000000000001',sha256:options.headers['X-Content-SHA256'],size_bytes:options.body.size,filename:decodeURIComponent(options.headers['X-Filename']),mime_type:options.body.type}};
   if(path==='/records'&&options.method==='POST')return{record:{...options.body,user_id:identity.userId,version:1}};
   if(path==='/agents')return{agents:structuredClone(roster.filter(a=>a.location==='cloud'))};if(path==='/conversation-agents')return{agents:structuredClone(roster)};
   if(path.startsWith('/messages?')){const id=new URLSearchParams(path.split('?')[1]).get('conversation_id');return{conversation_id:id,runs:window.currentRuns||[],messages:id===sharedID?syntheticMessages:window.previousMessages||[{id:'40000000-0000-4000-8000-000000000009',role:'assistant',agent_name:'Pi',text:'Synthetic previous conversation'}]};}if(path.endsWith('/conversation'))return{conversation:{id:'30000000-0000-4000-8000-000000000009'}};
   if(path==='/card-tools/call')return{result:window.previewRead};
   if(path.startsWith('/runs/'))return{run:(window.currentRuns||[]).find(r=>r.id===path.split('/').pop())};
   if(path==='/messages'&&window.busyFailure)throw Object.assign(new Error('A reply is already running in this conversation.'),{code:'conversation_busy',status:409});
   if(path==='/messages')return{message:{...options.body,role:'user',status:'complete'},run:{status:'not_requested'}};
   if(path==='/privacy'&&window.privacyValue){if(options.method==='PUT')window.privacyValue={...window.privacyValue,...(options.body.chat_model?{chat_model:options.body.chat_model}:{})};return structuredClone(window.privacyValue);}
   if(path.endsWith('/space')){const id=decodeURIComponent(path.split('/')[2]),remote=id!=='tormie';if(options.method==='PUT')window.pending={id:'synthetic-command',status:'queued',expected_version:1};return{space:structuredClone(spaces[id]),runtime:{configured:remote?true:cloudAI,location:remote?'mac':'cloud',editable_fields:remote?['profile.name','prompt']:undefined,scheduled_tasks:!remote,...(window.taskSummary&&!remote?{task_summary:structuredClone(window.taskSummary),schedule_rules:true}:{})},...(window.pending&&remote?{pending_update:structuredClone(pending)}:{})};}
   if(path.endsWith('/card-tools')){window.grant||={enabled:false,tools:[],scope:{kind:'selected',refs:[]},allow_collection_save:false,generation:1};if(options.method==='PATCH')grant={...options.body,generation:grant.generation+1};return{grant,tools:[{name:'tormie_notes_list',description:'List admitted notes'},{name:'tormie_eval',description:'Calculate using admitted snapshots'}]};}
   if(path.endsWith('/tasks'))return{tasks:structuredClone(window.taskList||[])};if(path.endsWith('/connections'))return{connections:[]};if(path.endsWith('/connection-presets'))return{presets:[]};if(path==='/records')return{records:[]};return{};
  };
  window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});
  if(seed.legacy){
   window.oldPrimary={text:'Synthetic primary draft before upgrade',references:[{record_id:'50000000-0000-4000-8000-000000000001',version:2,quote:'Synthetic retained v2'}],reply:{messageID:'40000000-0000-4000-8000-000000000001',author:'Tormie',quote:'Synthetic retained reply'},prepared:{id:'60000000-0000-4000-8000-000000000001',key:'synthetic-stable-key'},pendingRuns:[{id:'70000000-0000-4000-8000-000000000001',conversationID:sharedID}],reactionIntents:{synthetic:{emoji:'👍',key:'synthetic-reaction'}},toolDecisions:{synthetic:{key:'synthetic-decision',approved:false,argumentsKey:'synthetic-arguments'}}};
   window.oldMedia={version:1,attachments:[{id:'80000000-0000-4000-8000-000000000001',key:'synthetic-original-key',transcriptionKey:'synthetic-transcription-key',filename:'Synthetic old original.wav',mime:'audio/wav',blob:new Blob([new Uint8Array([0,255,17,30])],{type:'audio/wav'}),transcript:null}]};
   await drafts.save('account-conversation:tormie',oldPrimary);await drafts.save('account-conversation-media:tormie',oldMedia);
   await drafts.save('account-conversation:'+roster[1].id,{text:'Synthetic separate Pi draft',references:[],pendingRuns:[],toolDecisions:{pi:{key:'synthetic-pi-decision'}}});await drafts.save('account-conversation-media:'+roster[1].id,{...oldMedia,attachments:oldMedia.attachments.map(a=>({...a,id:'80000000-0000-4000-8000-000000000002',filename:'Synthetic separate Pi.wav'}))});
  }
  if(seed.existingShared) {await drafts.save('account-conversation:'+sharedID,{text:'Synthetic newer shared draft',references:[]});await drafts.save('account-conversation-media:'+sharedID,{version:1,attachments:[]});}
  if(seed.copyFailure){const proto=Object.getPrototypeOf(drafts),save=proto.save;proto.save=async function(key,value){if(key==='account-conversation-media:'+sharedID)throw new Error('Synthetic copy failure');return save.call(this,key,value);};}
  window.desktop=createDesktopWorkspace({request,getIdentity:()=>identity,drafts,onPlugins:seed.unified?()=>{}:undefined,capabilities:{ai:cloudAI,vision:seed.vision===true,continuous_chat:seed.continuous===true,shared_agent_conversation:true,remote_agent_chat:true,typed_replies:true,...(seed.markdown?{agent_markdown_workspace:true}:{}),...(seed.unified?{unified_capabilities:true}:{})}});
  window.chat=await desktop.open('conversation');
 },seed);return{page};
}

test('avatar opens mounted Agent inspector; inspect and Continue preserve shared draft, refs and historical authors',async t=>{
 const{page}=await fixture(t);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic unsent draft');
 await page.evaluate(()=>chat.reference({record_id:'50000000-0000-4000-8000-000000000001',version:2,quote:'Synthetic exact quote'}));
 await page.evaluate(()=>window.retainedInput=document.querySelector('.conversation-composer textarea'));
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
 await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'web-agent-inspector-desktop.png')});
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic unsent draft');
 await page.getByRole('button',{name:'Continue with Pi',exact:true}).click();
 assert.equal(await page.evaluate(()=>retainedInput===document.querySelector('.conversation-composer textarea')),true);
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic unsent draft');
 assert.equal(await page.getByText('Synthetic exact quote',{exact:true}).count(),1);
 await page.getByRole('article',{name:'Reply from Tormie',exact:true}).getByText('Synthetic earlier reply',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));
 const sent=await page.evaluate(()=>calls.find(c=>c.path==='/messages').body);assert.equal(sent.conversation_id,'30000000-0000-4000-8000-000000000001');assert.equal(sent.agent_id,'20000000-0000-4000-8000-000000000002');assert.equal(sent.sources[0].version,2);
});

test('the Notes example preserves a Pi draft and switches to Tormie when explicitly used',async t=>{
 const{page}=await fixture(t);
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 await page.evaluate(()=>chat.selectAgent(roster[1]));
 await input.fill('Synthetic Pi draft');
 await page.evaluate(async()=>{window.chat=await desktop.open('conversation',{askNotes:'old notes'});});
 const use=page.getByRole('button',{name:'Use example question',exact:true});
 await use.waitFor();
 assert.equal(await page.getByRole('button',{name:'Open Pi Agent space',exact:true}).isVisible(),true);
 assert.equal(await input.inputValue(),'Synthetic Pi draft');
 await input.fill('');
 await use.click();
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value.includes('old notes'));
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'&&c.body?.note_research===true));
 const sent=await page.evaluate(()=>calls.find(c=>c.path==='/messages').body);
 assert.equal(sent.agent_id,'tormie');
 assert.equal(sent.note_research,true);
});

test('offline Agent remains inspectable with disabled Continue; keyboard close restores current avatar',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
 await page.getByRole('button',{name:'Inspect Claude · Offline',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Claude is offline',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Close Agent space',exact:true}).focus();await page.keyboard.press('Enter');
 assert.equal(await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).evaluate(e=>e===document.activeElement),true);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('remote save retains draft and reports queued acknowledgement; switching inspected Agent keeps each draft',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).fill('Synthetic changed Mac instructions');
 assert.equal(await page.getByRole('textbox',{name:'Soul',exact:true}).count(),0);
 await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Waiting for Mac acknowledgement.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Prompt',exact:true}).inputValue(),'Synthetic changed Mac instructions');
 await page.getByRole('button',{name:'Inspect Tormie · Available',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Prompt',exact:true}).inputValue(),'Synthetic changed Mac instructions');
 const put=await page.evaluate(()=>calls.find(c=>c.method==='PUT'));assert.equal(put.body.expected_version,1);assert.equal(put.body.prompt,'Synthetic changed Mac instructions');assert.ok(put.key);
});

test('narrow Agent inspector fits viewport and keeps conversation mounted behind the full page',async t=>{
 const{page}=await fixture(t);await page.setViewportSize({width:390,height:844});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic narrow draft');await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
 await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 const bounds=await page.locator('[data-agent-inspector]').boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=391);
 if(process.env.TORMIE_UI_EVIDENCE_DIR)await page.screenshot({path:join(process.env.TORMIE_UI_EVIDENCE_DIR,'web-agent-inspector-narrow.png')});
 assert.equal(await page.evaluate(()=>document.querySelector('dialog').scrollWidth<=innerWidth),true);
 await page.getByRole('button',{name:'Close Agent space',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic narrow draft');
});

test('sending freezes its responder while the next responder remains selected after delivery and reopen',async t=>{
 const{page}=await fixture(t);await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic frozen recipient');
 await page.evaluate(()=>{const proto=Object.getPrototypeOf(drafts),original=proto.save;window.sendGate=new Promise(r=>window.releaseSend=r);proto.save=async function(key,value){if(value.prepared){window.savingSend=true;await sendGate;}return original.call(this,key,value);};});
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>window.savingSend);
 await page.evaluate(()=>{window.selection=chat.selectAgent(roster[1]);releaseSend();});
 await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'),{},{timeout:5000});
 assert.equal(await page.evaluate(()=>calls.find(c=>c.path==='/messages').body.agent_id),'tormie');
 await page.evaluate(async()=>{await selection;await desktop.close();window.chat=await desktop.open('conversation');});
 assert.equal(await page.getByRole('button',{name:'Open Pi Agent space',exact:true}).count(),1);
});

for(const scenario of [
 {name:'Mac reply to cloud save-only',start:1,next:0,reply:true,images:true,nextImages:false},
 {name:'cloud save-only to Mac reply',start:0,next:1,reply:false,images:false,nextImages:true},
])test(`held send keeps all original consent when switching ${scenario.name}`,async t=>{
 const{page}=await fixture(t,{cloudAI:false,vision:true});
 await page.evaluate(async start=>{await chat.selectAgent(roster[start]);await chat.reference({record_id:'50000000-0000-4000-8000-000000000001',version:2,quote:'Synthetic frozen consent source'});},scenario.start);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic frozen send consent');await page.locator('.conversation-attachments > summary').click();await page.locator('.conversation-vision-option input').setChecked(scenario.images);
 await page.evaluate(()=>{const proto=Object.getPrototypeOf(drafts),original=proto.save;window.sendGate=new Promise(resolve=>window.releaseSend=resolve);proto.save=async function(key,value){if(value.prepared){if(!window.savingSend)window.originalPrepared=structuredClone(value.prepared);window.savingSend=true;await sendGate;}return original.call(this,key,value);};});
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>window.savingSend);
 await page.evaluate(({next,nextImages})=>{window.nextSelection=chat.selectAgent(roster[next]);document.querySelector('.conversation-vision-option input').checked=nextImages;releaseSend();},scenario);
 await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));
 const sent=await page.evaluate(()=>({call:calls.find(c=>c.path==='/messages'),prepared:originalPrepared}));
 assert.deepEqual(sent.call.body,{id:sent.prepared.id,text:'Synthetic frozen send consent',sources:[{record_id:'50000000-0000-4000-8000-000000000001',version:2,quote:'Synthetic frozen consent source',purpose:'reference'}],conversation_id:'30000000-0000-4000-8000-000000000001',agent_id:scenario.start===1?'20000000-0000-4000-8000-000000000002':'tormie',request_ai:scenario.reply,allow_reaction:scenario.reply,analyze_images:scenario.images});assert.equal(sent.call.key,sent.prepared.key);
 await page.evaluate(()=>nextSelection);assert.equal(await page.evaluate(()=>chat.selectedAgent().id),scenario.next===1?'20000000-0000-4000-8000-000000000002':'tormie');
});

test('Mac acknowledgement updates confirmed version without losing the currently focused draft',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).fill('Synthetic acknowledged instructions');await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Waiting for Mac acknowledgement.',{exact:true}).waitFor();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).focus();
 await page.evaluate(()=>{const id=roster[1].id;spaces[id]={...spaces[id],version:2,prompt:'Synthetic acknowledged instructions'};pending.status='applied';});
 await page.getByText('Saved on Mac.',{exact:true}).waitFor({timeout:5000});
 assert.equal(await page.getByRole('textbox',{name:'Prompt',exact:true}).evaluate(e=>e===document.activeElement),true);
 assert.equal(await page.getByRole('textbox',{name:'Prompt',exact:true}).inputValue(),'Synthetic acknowledged instructions');
});

test('note permissions use returned definitions and require an explicit library choice even for remote Agents',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();await page.getByRole('button',{name:'Tools',exact:true}).click();
 assert.equal(await page.getByRole('checkbox',{name:'Enable note tools',exact:true}).isChecked(),false);
 await page.getByRole('checkbox',{name:'Enable note tools',exact:true}).check();await page.getByRole('checkbox',{name:'tormie_eval',exact:true}).check();await page.getByRole('button',{name:'Save note permissions',exact:true}).click();
 await page.waitForFunction(()=>calls.some(c=>c.method==='PATCH'));let patch=await page.evaluate(()=>calls.find(c=>c.method==='PATCH'));assert.deepEqual(patch.body.scope,{kind:'selected',refs:[]});assert.deepEqual(patch.body.tools,['tormie_eval']);assert.equal(patch.body.expected_generation,1);assert.ok(patch.key);
 await page.getByText('Note permissions saved.',{exact:true}).waitFor();
 await page.getByRole('combobox',{name:'Note access',exact:true}).selectOption('library');await page.getByRole('button',{name:'Save note permissions',exact:true}).click();await page.waitForFunction(()=>calls.filter(c=>c.method==='PATCH').length===2);patch=await page.evaluate(()=>calls.filter(c=>c.method==='PATCH')[1]);assert.deepEqual(patch.body.scope,{kind:'library'});assert.equal(patch.body.expected_generation,2);
});

test('previous Agent conversation is explicitly readable while the shared composer stays mounted',async t=>{
 const{page}=await fixture(t);await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic shared draft');await page.evaluate(()=>window.retainedInput=document.querySelector('.conversation-composer textarea'));
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();await page.getByRole('button',{name:'Previous conversation',exact:true}).click();
 await page.getByText('Synthetic previous conversation',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>retainedInput===document.querySelector('.conversation-composer textarea')),true);
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic shared draft');
 assert.equal(await page.locator('[data-agent-history] textarea').count(),0);assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
 await page.getByRole('button',{name:'Back to Agent space',exact:true}).click();await page.getByRole('button',{name:'Continue with Pi',exact:true}).waitFor();
});

test('previous Agent conversation previews its trusted citations without touching the shared draft',async t=>{
 const{page}=await fixture(t);await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic shared draft');
 await page.evaluate(()=>{
  const ref={record_id:'50000000-0000-4000-8000-000000000001',version:2,coordinate:'derived_transcript',source_hash:'synthetic-history-hash'};
  previousMessages=[{id:'40000000-0000-4000-8000-000000000009',role:'assistant',agent_name:'Pi',text:`Previous observation from [Card 1](#tormie-source/${ref.record_id}/2/derived_transcript)`,sources:[ref]}];
  previewRead={ref,text:'Synthetic saved historical words.'};
 });
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();await page.getByRole('button',{name:'Previous conversation',exact:true}).click();
 const link=page.locator('[data-agent-history] a.card-citation');await link.waitFor();assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/card-tools/call').length),0);
 await link.focus();await page.getByRole('dialog',{name:'Cited card',exact:true}).getByText('Synthetic saved historical words.',{exact:true}).waitFor();
 const read=await page.evaluate(()=>calls.find(c=>c.path==='/card-tools/call'));
 assert.equal(read.body.scope.kind,'selected');assert.equal(read.body.arguments.coordinate,'derived_transcript');assert.equal(read.body.arguments.version,2);
 await page.getByRole('button',{name:'Back to Agent space',exact:true}).click();assert.equal(await page.locator('.card-citation-preview').count(),0);
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic shared draft');assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);
});

test('Continue waits for the inspected Agent acknowledged settings snapshot',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.locator('[data-profile-disclosure=instructions] > summary').click();await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 await page.evaluate(()=>{window.spaceGate=new Promise(r=>window.releaseSpace=r);});await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Continue with Pi',exact:true}).count(),0);
 await page.evaluate(()=>{releaseSpace();window.spaceGate=null;});await page.getByRole('button',{name:'Continue with Pi',exact:true}).waitFor();
});

test('upgrade recovers the whole primary draft bundle and keeps secondary drafts separate',async t=>{
 const{page}=await fixture(t,{legacy:true});
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic primary draft before upgrade');
 await page.getByText('Recovered your previous primary draft on this device.',{exact:true}).waitFor();
 const saved=await page.evaluate(async()=>{const composer=await drafts.read('account-conversation:'+sharedID),media=await drafts.read('account-conversation-media:'+sharedID);return{same:JSON.stringify(composer)===JSON.stringify(oldPrimary),bytes:[...new Uint8Array(await media.attachments[0].blob.arrayBuffer())],key:media.attachments[0].key,oldStillPresent:!!await drafts.read('account-conversation:tormie'),sent:calls.some(c=>c.path==='/messages')};});
 assert.deepEqual(saved,{same:true,bytes:[0,255,17,30],key:'synthetic-original-key',oldStillPresent:true,sent:false});
 await page.getByText('Previous drafts',{exact:true}).click();await page.getByRole('button',{name:'Open previous draft with Pi',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-previous-draft] textarea[name=message]')?.value==='Synthetic separate Pi draft');assert.equal(await page.locator('[data-previous-draft] textarea[name=message]').inputValue(),'Synthetic separate Pi draft');await page.getByText('Synthetic separate Pi.wav',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Back to shared conversation',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic primary draft before upgrade');
});

test('upgrade never overwrites a newer shared draft or adds old media to it',async t=>{
 const{page}=await fixture(t,{legacy:true,existingShared:true});assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic newer shared draft');
 assert.deepEqual(await page.evaluate(async()=>(await drafts.read('account-conversation-media:'+sharedID)).attachments),[]);
 await page.getByText('Previous drafts',{exact:true}).click();await page.getByRole('button',{name:'Open previous draft with Tormie',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-previous-draft] textarea[name=message]')?.value==='Synthetic primary draft before upgrade');assert.equal(await page.locator('[data-previous-draft] textarea[name=message]').inputValue(),'Synthetic primary draft before upgrade');
});

test('conversation roster follows the real cloud-only agents and combined conversation-agents contracts',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.locator('[data-profile-disclosure=instructions] > summary').click();await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Inspect Claude · Offline',exact:true}).count(),1);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/conversation-agents')),true);
 assert.equal(await page.getByRole('button',{name:'Inspect Tormie · Available',exact:true}).count(),1);
 await page.evaluate(async()=>{const inspector=await desktop.open('agent',{agentID:roster[1].id});roster[1].status='busy';roster.reverse();await inspector.refresh();});assert.equal(await page.getByRole('button',{name:'Inspect Pi · Busy',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Pi is busy',exact:true}).isDisabled(),true);
});

test('online owned Mac responder can reply when the cloud AI capability is false',async t=>{
 const{page}=await fixture(t,{cloudAI:false});await page.evaluate(()=>chat.selectAgent(roster[1]));
 assert.equal(await page.locator('.account-conversation').getByRole('checkbox',{name:/reply/i}).count(),0);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic Mac question');await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));
 assert.equal(await page.evaluate(()=>calls.find(c=>c.path==='/messages').body.request_ai),true);
 await page.getByRole('button',{name:'Open Pi Agent space',exact:true}).click();await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Inspect Tormie · Unavailable',exact:true}).count(),1);
});

test('an interrupted primary media copy leaves the original bundle visibly recoverable',async t=>{
 const{page}=await fixture(t,{legacy:true,copyFailure:true});assert.equal(await page.getByText('Previous drafts',{exact:true}).count(),1);
 await page.getByText('Previous drafts',{exact:true}).click();await page.getByRole('button',{name:'Open previous draft with Tormie',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-previous-draft] textarea[name=message]')?.value==='Synthetic primary draft before upgrade');await page.getByText('Synthetic old original.wav',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(async()=>[...new Uint8Array(await(await drafts.read('account-conversation-media:tormie')).attachments[0].blob.arrayBuffer())]),[0,255,17,30]);
});

test('a cloud reply in progress freezes author and blocks the next Mac send without losing its draft',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{window.currentRuns=[{id:'70000000-0000-4000-8000-000000000001',conversation_id:sharedID,agent_id:'tormie',agent_name:'Original Cloud Name',status:'running',partial_text:'Synthetic work in progress'}];await chat.refresh();await chat.selectAgent(roster[1]);});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic next Mac question');assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isDisabled(),true);
 await page.getByRole('textbox',{name:'Message',exact:true}).press('Control+Enter');assert.equal(await page.evaluate(()=>calls.some(c=>c.path==='/messages')),false);assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic next Mac question');await page.getByRole('article',{name:'Reply from Original Cloud Name',exact:true}).getByText('Synthetic work in progress',{exact:true}).waitFor();
 await page.evaluate(()=>{currentRuns[0].status='complete';});await page.waitForFunction(()=>!document.querySelector('.conversation-composer button[type=submit]').disabled);await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));assert.equal(await page.evaluate(()=>calls.find(c=>c.path==='/messages').body.agent_id),'20000000-0000-4000-8000-000000000002');
});

test('current chat sends a follow-up directly during an active reply', async t=>{
 const {page}=await fixture(t,{continuous:true});
 await page.evaluate(async()=>{
  window.currentRuns=[{id:'70000000-0000-4000-8000-000000000001',conversation_id:sharedID,agent_id:'tormie',agent_name:'Tormie',status:'running',partial_text:'Synthetic working reply'}];
  await chat.refresh();
 });
 await page.getByText('Synthetic working reply',{exact:true}).waitFor();
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic direct follow-up');
 await page.getByRole('button',{name:'Send',exact:true}).click({timeout:2500});
 await page.waitForFunction(()=>calls.some(call=>call.path==='/messages' && call.body.text==='Synthetic direct follow-up'));
 const sent=await page.evaluate(()=>calls.find(call=>call.path==='/messages').body);
 assert.equal(sent.request_ai,true);
 assert.equal(sent.accept_while_replying,true);
});

test('cross-device conversation_busy restores the frozen draft and requires an explicit retry',async t=>{
 const{page}=await fixture(t);await page.evaluate(async()=>{await chat.selectAgent(roster[1]);await chat.reference({record_id:'50000000-0000-4000-8000-000000000001',version:3,quote:'Synthetic rejected exact source'});window.busyFailure=true;});await page.locator('.conversation-message-menu summary').first().click();await page.getByRole('button',{name:'Reply',exact:true}).click();await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic rejected while another device replies');await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea').value==='Synthetic rejected while another device replies'&&!document.querySelector('.conversation-composer textarea').disabled);
 assert.equal(await page.getByRole('button',{name:'Open Pi Agent space',exact:true}).count(),1);
 await page.getByText('Reply to Tormie',{exact:true}).waitFor();await page.getByText('Synthetic rejected exact source',{exact:true}).waitFor();
 assert.equal(await page.evaluate(async()=>{const queue=await drafts.read('workspace-delivery-v1');return queue?.items?.[0]?.body.agent_id;}),'20000000-0000-4000-8000-000000000002');
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.path==='/messages').length),1);
});

test('busy message retry reuses saved attachment references without creating duplicate originals',async t=>{
 const{page}=await fixture(t);await page.evaluate(()=>window.busyFailure=true);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic attachment retry');
 await page.getByLabel('Choose original files',{exact:true}).setInputFiles({name:'Synthetic retry.wav',mimeType:'audio/wav',buffer:Buffer.from([0,255,17,30])});
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).first().waitFor();
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Your message is back in the composer. Send again when the reply finishes.',{exact:true}).waitFor();
 const before=await page.evaluate(async()=>{
  const uploads=calls.filter(c=>c.path==='/assets');
  const message=calls.find(c=>c.path==='/messages');
  return {assets:uploads.length,records:calls.filter(c=>c.path==='/records'&&c.method==='POST').length,
   ref:message.body.sources[0],bytes:[...new Uint8Array(await uploads[0].body.arrayBuffer())]};
 });
 assert.equal(before.assets,1);assert.equal(before.records,1);assert.deepEqual(before.bytes,[0,255,17,30]);
 await page.evaluate(()=>window.busyFailure=false);await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.filter(c=>c.path==='/messages').length===2);
 const after=await page.evaluate(()=>({assets:calls.filter(c=>c.path==='/assets').length,records:calls.filter(c=>c.path==='/records'&&c.method==='POST').length,sources:calls.filter(c=>c.path==='/messages')[1].body.sources}));assert.equal(after.assets,1);assert.equal(after.records,1);assert.deepEqual(after.sources,[before.ref]);
});

test('confirmed busy non-admission stops background drains while unknown delivery retains its original intent',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(async()=>{
  const{WorkspaceDelivery}=await import('/workspace-delivery.mjs');let busy=true,attempts=0;
  const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async()=>{attempts++;throw Object.assign(new Error('Synthetic admission outcome'),busy?{code:'conversation_busy',status:409}:{code:'conversation_busy',status:503});}});
  await delivery.enqueueMessage({body:{text:'Synthetic retained intent',conversation_id:sharedID,agent_id:roster[1].id,request_ai:true}});await delivery.flush();await delivery.flush();const blockedAttempts=attempts,item=(await delivery.list())[0];await delivery.withdraw(item.id);
  busy=false;await delivery.enqueueMessage({body:{text:'Synthetic unknown outcome',conversation_id:sharedID,agent_id:roster[1].id,request_ai:true}});await delivery.flush();const unknown=(await delivery.list()).find(value=>value.status==='failed');delivery.dispose();return{blockedAttempts,busyPermanent:item.error.permanent,unknownPermanent:unknown.error.permanent,unknownText:unknown.body.text};
 });assert.deepEqual(result,{blockedAttempts:1,busyPermanent:true,unknownPermanent:false,unknownText:'Synthetic unknown outcome'});
});

for(const advertised of [false,true])test(`cloud-only roster fallback respects capability and unavailable route: advertised=${advertised}`,async t=>{
 const{page}=await fixture(t);const paths=await page.evaluate(async advertised=>{
  await desktop.close();calls=[];const{createAgentWorkspace}=await import('/agent-workspace.mjs');const mount=document.createElement('section');document.body.append(mount);const base=request;
  window.fallbackSpace=createAgentWorkspace({root:mount,getIdentity:()=>identity,drafts,capabilities:{ai:true,...(advertised?{shared_agent_conversation:true}:{})},request:async(path,options)=>{if(path==='/conversation-agents'){calls.push({path});throw Object.assign(new Error('Synthetic older route'),{status:404});}return base(path,options);}});await fallbackSpace.open();return calls.map(c=>c.path);
 },advertised);assert.equal(paths.includes('/conversation-agents'),advertised);assert.equal(paths.includes('/agents'),true);assert.equal(await page.getByRole('button',{name:'Inspect Tormie · Available',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).count(),0);await page.evaluate(()=>fallbackSpace.dispose());
});

test('reopening keeps the composer disabled while Agent discovery precedes retained-draft restoration',async t=>{
 const {page}=await fixture(t);
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic retained before delayed roster');
 await page.getByText('Draft kept on this device · not sent.',{exact:true}).waitFor();
 await page.evaluate(async()=>{await desktop.close();window.rosterGate=new Promise(resolve=>window.releaseRoster=resolve);window.reopening=desktop.open('conversation');});
 await page.waitForFunction(()=>window.rosterRequested===true);
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).isDisabled(),true);
 await page.evaluate(async()=>{releaseRoster();await reopening;});
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic retained before delayed roster');
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).isDisabled(),false);
 assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/messages')),false);
});

test('cold Mac shortcut keeps sending disabled when the contact directory cannot confirm availability', async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  await desktop.close();
  calls.length=0;
  window.rosterGate=new Promise((resolve,reject)=>window.failShortcutRoster=reject);
  window.directOpening=desktop.open('conversation',{shortcutAgent:roster[1]});
 });
 await page.waitForFunction(()=>window.rosterRequested);
 await page.evaluate(async()=>{failShortcutRoster(new Error('Synthetic directory unavailable'));await directOpening;});
 await page.getByRole('heading',{name:'With Pi',exact:true}).waitFor();
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic words for Pi');
 assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isDisabled(),true);
 await page.getByText('This Mac Agent is not available to reply.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(call=>call.path.endsWith('/space'))),false);
});

test('Web inspector keeps six tabs in one row, puts runtime before collapsed personalization and preserves drafts and Web tools', async t=>{
 const {page}=await fixture(t,{markdown:true});
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic shared draft for inspector');
 await page.evaluate(()=>{
  window.privacyValue={user_id:identity.userId,ai_processing:true,voice_transcription:false,chat_model:'sol',
   disclosure:{version:'synthetic-v1',voice:{provider:'Synthetic voice',description:'Synthetic'},ai:{provider:'Synthetic AI',description:'Synthetic',chat_models:[
    {id:'sol',model:'gpt-6.2-sol',label:'OpenAI · Sol'},{id:'deepseek',model:'deepseek-flash',label:'DeepSeek · Flash'}]},terms:'Synthetic terms'}};
  window.taskSummary={total:1,paused:0,next:'2099-12-21T09:00:00Z'};
  window.taskList=[{id:'50000000-0000-4000-8000-000000000001',version:1,title:'Synthetic weekly review',prompt:'Synthetic prompt',timezone:'UTC',hour:9,minute:0,weekdays:[1],enabled:true,next_run_at:'2099-12-21T09:00:00Z'}];
 });
 await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();
 const inspector=page.locator('[data-agent-inspector]');
 await inspector.getByRole('heading',{name:'Agent space',exact:true}).waitFor();
 await inspector.getByRole('heading',{name:'Runtime',exact:true}).waitFor();
 const nav=inspector.locator('.agent-workspace header nav');
 assert.equal(await nav.getByRole('button').count(),6);
 const rows=await nav.getByRole('button').evaluateAll(buttons=>buttons.map(button=>Math.round(button.getBoundingClientRect().top)));
 assert.equal(new Set(rows).size,1,'all six tabs share one visual row');
 assert.equal(await nav.evaluate(node=>node.scrollWidth>node.clientWidth),true);
 assert.equal(await page.evaluate(()=>{const dialog=document.querySelector('dialog');return dialog.scrollWidth<=dialog.clientWidth&&document.documentElement.scrollWidth<=innerWidth;}),true);
 await inspector.locator('.aw-runtime .aw-route').filter({hasText:'Availability'}).getByText('Available',{exact:true}).waitFor();
 await inspector.locator('.aw-runtime .aw-route').filter({hasText:'Runs on'}).getByText('Tormie service',{exact:true}).waitFor();
 await inspector.getByRole('combobox',{name:'Chat model'}).waitFor();
 assert.equal(await inspector.locator('.aw-schedule-link').count(),1);
 assert.equal(await inspector.getByRole('textbox',{name:'Prompt',exact:true}).isVisible(),false);
 assert.deepEqual(await inspector.evaluate(root=>Array.from(root.querySelectorAll('.aw-content .aw-runtime,.aw-content .aw-schedule-link,.aw-content form[data-space]')).map(node=>node.matches('.aw-runtime')?'runtime':node.matches('.aw-schedule-link')?'schedule':'personalization')),['runtime','schedule','personalization']);
 assert.deepEqual(await inspector.evaluate(root=>{
  const model=root.querySelector('[aria-label="Chat model"]'),scheduled=root.querySelector('.aw-schedule-link'),profile=root.querySelector('[data-profile-disclosure=profile] > summary');
  return [!!(model.compareDocumentPosition(scheduled)&Node.DOCUMENT_POSITION_FOLLOWING),!!(scheduled.compareDocumentPosition(profile)&Node.DOCUMENT_POSITION_FOLLOWING)];
 }),[true,true]);
 await inspector.getByRole('button',{name:'Tools',exact:true}).click();
 await inspector.getByRole('checkbox',{name:'Enable note tools',exact:true}).waitFor();
 await inspector.getByRole('button',{name:'Connections',exact:true}).click();
 await inspector.getByRole('heading',{name:'Shared account connections',exact:true}).waitFor();
 await inspector.getByRole('button',{name:'Overview',exact:true}).click();
 await inspector.getByRole('heading',{name:'Runtime',exact:true}).waitFor();
 await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
 await inspector.locator('[data-profile-disclosure=profile] > summary').click();
 await inspector.getByRole('textbox',{name:'Name',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>{const dialog=document.querySelector('dialog');return dialog.scrollWidth<=dialog.clientWidth;}),true);
 assert.equal(await nav.evaluate(node=>new Set(Array.from(node.querySelectorAll('button')).map(button=>Math.round(button.getBoundingClientRect().top))).size),1);
 await inspector.getByRole('button',{name:'Close Agent space',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic shared draft for inspector');
 assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/messages')),false);
});
