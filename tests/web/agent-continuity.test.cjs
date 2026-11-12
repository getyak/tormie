const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');

async function fixture(t) {
 const server=createServer(async(req,res)=>{
  if(req.url==='/')return res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><button id="entrance">Conversation</button></body></html>');
  try{const file=req.url.startsWith('/vendor/')?join(__dirname,'../../node_modules',req.url.slice(8)):join(__dirname,'../../apps/web',req.url);res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await(process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();const page=await browser.newPage({viewport:{width:1300,height:900}});page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(60000);
 t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async()=>{
  const {createDesktopWorkspace}=await import('/desktop-workspace.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};window.calls=[];window.spaces={};
  window.roster=[{id:'tormie',name:'Tormie',status:'online',location:'cloud'},{id:'20000000-0000-4000-8000-000000000002',name:'Pi',status:'online',location:'mac'},{id:'20000000-0000-4000-8000-000000000003',name:'Claude',status:'offline',location:'mac'}];
  window.sharedID='30000000-0000-4000-8000-000000000001';window.syntheticMessages=[{id:'40000000-0000-4000-8000-000000000001',role:'assistant',agent_id:'tormie',agent_name:'Tormie',text:'Synthetic earlier reply',sources:[]}];
  for(const a of roster)spaces[a.id]={version:1,updated_at:'2026-11-12T00:00:00Z',profile:{name:a.name,tagline:'',role:'',pose:'idle'},soul:'',prompt:'Synthetic instructions',memory:[],skills:[],links:[]};
  window.request=async(path,options={})=>{
   calls.push({path,method:options.method,body:options.body,key:options.idempotencyKey});
   if(window.spaceGate&&path.endsWith('/space')&&!options.method)await spaceGate;
   if(path==='/conversation')return{conversation:{id:sharedID,kind:'shared'}};
   if(path==='/agents')return{agents:roster};
   if(path.startsWith('/messages?')){const id=new URLSearchParams(path.split('?')[1]).get('conversation_id');return{conversation_id:id,messages:id===sharedID?syntheticMessages:[{id:'40000000-0000-4000-8000-000000000009',role:'assistant',agent_name:'Pi',text:'Synthetic previous conversation'}]};}if(path.endsWith('/conversation'))return{conversation:{id:'30000000-0000-4000-8000-000000000009'}};
   if(path==='/messages')return{message:{...options.body,role:'user',status:'complete'},run:{status:'not_requested'}};
   if(path.endsWith('/space')){const id=decodeURIComponent(path.split('/')[2]),remote=id!=='tormie';if(options.method==='PUT')window.pending={id:'synthetic-command',status:'queued',expected_version:1};return{space:structuredClone(spaces[id]),runtime:{configured:roster.find(a=>a.id===id).status==='online',location:remote?'mac':'cloud',editable_fields:remote?['profile.name','prompt']:undefined,scheduled_tasks:!remote},...(window.pending&&remote?{pending_update:structuredClone(pending)}:{})};}
   if(path.endsWith('/card-tools')){window.grant||={enabled:false,tools:[],scope:{kind:'selected',refs:[]},allow_collection_save:false,generation:1};if(options.method==='PATCH')grant={...options.body,generation:grant.generation+1};return{grant,tools:[{name:'tormie_notes_list',description:'List admitted notes'},{name:'tormie_eval',description:'Calculate using admitted snapshots'}]};}
   if(path.endsWith('/tasks'))return{tasks:[]};if(path.endsWith('/connections'))return{connections:[]};if(path.endsWith('/connection-presets'))return{presets:[]};if(path==='/records')return{records:[]};return{};
  };
  window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});window.desktop=createDesktopWorkspace({request,getIdentity:()=>identity,drafts,capabilities:{ai:false,shared_agent_conversation:true}});
  window.chat=await desktop.open('conversation');
 });return{page};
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
 assert.equal(await page.getByText('Tormie · AI',{exact:true}).count(),1);
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>calls.some(c=>c.path==='/messages'));
 const sent=await page.evaluate(()=>calls.find(c=>c.path==='/messages').body);assert.equal(sent.conversation_id,'30000000-0000-4000-8000-000000000001');assert.equal(sent.agent_id,'20000000-0000-4000-8000-000000000002');assert.equal(sent.sources[0].version,2);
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
 await page.getByRole('button',{name:'Inspect Tormie · Online',exact:true}).click();await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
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

test('Continue waits for the inspected Agent acknowledged settings snapshot',async t=>{
 const{page}=await fixture(t);await page.getByRole('button',{name:'Open Tormie Agent space',exact:true}).click();await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 await page.evaluate(()=>{window.spaceGate=new Promise(r=>window.releaseSpace=r);});await page.getByRole('button',{name:'Inspect Pi · Online',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Continue with Pi',exact:true}).count(),0);
 await page.evaluate(()=>{releaseSpace();window.spaceGate=null;});await page.getByRole('button',{name:'Continue with Pi',exact:true}).waitFor();
});
