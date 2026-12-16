'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');
async function fixture(t) {
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic Agent space</title><main id="root"></main></html>');try{res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();const page=await browser.newPage();t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});await page.goto(`http://127.0.0.1:${server.address().port}`);
 const setup=()=>page.evaluate(async()=>{
 const {createAgentWorkspace}=await import('/agent-workspace.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
 window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};window.calls=[];window.inspected=[];
 window.space={version:1,profile:{name:'Synthetic Tormie',tagline:'',role:'',pose:'idle'},soul:'Original soul',prompt:'',memory:[{id:'20000000-0000-4000-8000-000000000001',title:'Synthetic Memory',text:'Curated',enabled:true,sources:[{record_id:'30000000-0000-4000-8000-000000000001',version:2,quote:'Exact synthetic original',source_hash:'exact-hash',coordinate:{start:0,end:24},kind:'text'}]}],skills:[],links:[]};window.tasks=[];
 window.request=async(path,options={})=>{calls.push({path,...options});if(window.gate&&path.endsWith('/space')&&!options.method)await window.gate;if(path==='/agents')return {agents:[{id:'tormie',name:'Synthetic Tormie'}]};if(path.endsWith('/space')){if(options.method==='PUT'){if(window.conflict){space={...space,version:2,soul:'Remote soul'};throw Object.assign(new Error('Newer version'),{status:409});}space={...options.body,version:options.body.expected_version+1};}return {space:structuredClone(space),runtime:{configured:window.runtime!==false}};}if(path.endsWith('/tasks')){if(options.method==='POST'){const task={...options.body,version:1};tasks.push(task);return {task};}return {tasks:structuredClone(tasks)};}if(path.includes('/tasks/')){const id=path.split('/tasks/')[1].split('/')[0];const task=tasks.find(x=>x.id===id);if(options.method==='PUT'){if(window.taskConflict){task.version++;task.title='Remote task';throw Object.assign(new Error('Task changed'),{status:409});}Object.assign(task,options.body,{version:task.version+1});return {task};}if(path.endsWith('/runs'))return {history:[]};return {task:structuredClone(task)};}if(path.endsWith('connection-presets'))return {presets:[]};return {connections:[]};};
 window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request,onOriginal:ref=>inspected.push(ref)});await workspace.open();
 });await setup();assert.ok(await page.getByLabel('Soul',{exact:true}).count(),await page.locator('#root').textContent());return {page,setup};
}
test('rendered space edits retain exact sources and survive reload with a durable dirty draft',async t=>{
 const {page,setup}=await fixture(t);await page.getByLabel('Soul',{exact:true}).fill('Synthetic draft');await page.getByText('Original sources (1)',{exact:true}).click();await page.getByRole('button',{name:'Inspect original version 2'}).click();await page.getByRole('dialog',{name:'Sources'}).getByRole('button',{name:'Original · version 2'}).click();assert.equal(await page.evaluate(()=>calls.filter(x=>x.method).length),0);assert.deepEqual(await page.evaluate(()=>inspected[0]),await page.evaluate(()=>space.memory[0].sources[0]));await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));await page.reload();await setup();assert.equal(await page.getByLabel('Soul',{exact:true}).inputValue(),'Synthetic draft');await page.getByRole('button',{name:'Save space',exact:true}).click();await page.waitForFunction(()=>calls.some(x=>x.method==='PUT'));const saved=await page.evaluate(()=>calls.find(x=>x.method==='PUT'));assert.equal(saved.body.expected_version,1);assert.equal(saved.body.memory[0].sources[0].source_hash,'exact-hash');assert.ok(saved.idempotencyKey);
});
test('space conflict compares both versions and keeps draft explicitly against latest version',async t=>{
 const {page}=await fixture(t);await page.getByLabel('Soul',{exact:true}).fill('My soul');await page.evaluate(()=>window.conflict=true);await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Remote soul',{exact:false}).waitFor();await page.getByRole('button',{name:'Keep my draft',exact:true}).click();assert.equal(await page.getByLabel('Soul',{exact:true}).inputValue(),'My soul');await page.evaluate(()=>window.conflict=false);await page.getByRole('button',{name:'Save space',exact:true}).click();await page.waitForFunction(()=>calls.filter(x=>x.method==='PUT').length===2);assert.equal(await page.evaluate(()=>calls.filter(x=>x.method==='PUT')[1].body.expected_version),2);
});
test('task creation stays paused without runtime; task version conflict preserves editor',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{window.runtime=false;await workspace.refresh();});await page.getByRole('button',{name:'Tasks',exact:true}).click();await page.getByRole('button',{name:'New task',exact:true}).click();await page.getByLabel('Task title').fill('Synthetic task');await page.getByLabel('Task prompt').fill('Explicit synthetic task');await page.getByRole('button',{name:'Save task',exact:true}).click();await page.waitForFunction(()=>tasks.length===1);assert.equal(await page.evaluate(()=>tasks[0].enabled),false);assert.equal(await page.getByRole('button',{name:'Run now',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Edit task',exact:true}).click();await page.getByLabel('Task title').fill('My task draft');await page.evaluate(()=>window.taskConflict=true);await page.getByRole('button',{name:'Save task',exact:true}).click();await page.getByRole('button',{name:'Keep my task draft',exact:true}).waitFor();assert.equal(await page.getByLabel('Task title').inputValue(),'My task draft');await page.getByRole('button',{name:'Keep my task draft',exact:true}).click();await page.evaluate(()=>window.taskConflict=false);await page.getByRole('button',{name:'Save task',exact:true}).click();await page.waitForFunction(()=>calls.filter(x=>x.method==='PUT'&&x.path.includes('/tasks/')).length===2);assert.equal(await page.evaluate(()=>calls.filter(x=>x.method==='PUT'&&x.path.includes('/tasks/'))[1].body.expected_version),2);
});
test('account switch rejects delayed space reads and stale rendered controls',async t=>{
 const {page}=await fixture(t);await page.evaluate(()=>{window.gate=new Promise(r=>window.release=r);window.pending=workspace.refresh();});await page.evaluate(async()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};document.querySelector('[data-space] button[type=submit]').click();release();await pending;});assert.equal(await page.evaluate(()=>calls.filter(x=>x.method).length),0);assert.equal(await page.locator('#root').textContent(),'Account changed. Reopen Agent space.');
});
test('Markdown workspace preserves a conflicted edit and reviews an exact external proposal', async t => {
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  workspace.dispose();
  const base=request;
  const paths=['AGENTS.md','SOUL.md','IDENTITY.md','USER.md','MEMORY.md','HEARTBEAT.md','BOOTSTRAP.md'];
  window.markdownSpace={revision:1,files:paths.map(path=>({path,revision:1,hash:'old-'+path,content:path==='SOUL.md'?'Original character.':''})),bootstrap:{status:'pending'},settings:{time_zone:'UTC',automatic_journal:false}};
  window.suggestion={id:'synthetic-proposal',version:1,status:'pending',rationale:'Make notes easier to read.',changes:[{op:'create',path:'blogs/reading.md',content:'A synthetic draft.'}]};
  workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,capabilities:{agent_markdown_workspace:true},request:async(path,options={})=>{
   if(!path.includes('/workspace'))return base(path,options);
   calls.push({path,...options});
   if(path.endsWith('/proposals'))return {proposals:[structuredClone(suggestion)]};
   if(path.endsWith('/grants'))return {grants:[]};
   if(path.endsWith('/heartbeat'))return {tasks:[]};
   if(path.endsWith('/review')){
    suggestion.status='approved';markdownSpace.revision++;
    markdownSpace.files.push({...suggestion.changes[0],revision:markdownSpace.revision,hash:'new-draft'});
    return {proposal:structuredClone(suggestion),workspace:structuredClone(markdownSpace)};
   }
   if(options.method==='PATCH'){
    if(options.body.expected_revision!==markdownSpace.revision)throw Object.assign(new Error('Workspace changed.'),{status:409});
    markdownSpace.revision++;const file=markdownSpace.files.find(item=>item.path===options.body.changes[0].path);Object.assign(file,options.body.changes[0],{hash:'changed-draft',revision:markdownSpace.revision});
   }
   return {workspace:structuredClone(markdownSpace)};
  }});
  await workspace.open();
 });
 await page.getByRole('button',{name:'Workspace',exact:true}).click();
 for(const path of ['AGENTS.md','SOUL.md','IDENTITY.md','USER.md','MEMORY.md','HEARTBEAT.md','BOOTSTRAP.md','memory/','skills/','tools/','blogs/']){
  await page.getByText(path,{exact:true}).first().waitFor();
 }
 await page.getByRole('button',{name:'SOUL.md',exact:true}).click();
 await page.getByRole('textbox',{name:'Markdown',exact:true}).fill('My synthetic draft.');
 await page.evaluate(()=>{markdownSpace.revision++;Object.assign(markdownSpace.files.find(item=>item.path==='SOUL.md'),{hash:'remote-soul',content:'A newer version.'});});
 await page.getByRole('button',{name:'Save file',exact:true}).click();
 await page.getByText('A newer version.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Markdown',exact:true}).inputValue(),'My synthetic draft.');
 await page.getByRole('button',{name:'Keep draft against latest',exact:true}).click();
 await page.getByRole('button',{name:'Save file',exact:true}).click();
 await page.getByText('File saved.',{exact:true}).waitFor();
 await page.getByText('Make notes easier to read.',{exact:true}).click();
 await page.getByRole('button',{name:'Approve proposal',exact:true}).click();
 await page.getByText('Proposal approved.',{exact:true}).waitFor();
 const approval=await page.evaluate(()=>calls.find(call=>call.path.endsWith('/review')));
 assert.equal(approval.body.proposal_version,1);
 assert.equal(approval.body.expected_revision,3);
 assert.match(approval.idempotencyKey,/^[0-9a-f-]+$/);
});
test('uncertain space save reuses durable idempotency identity after reload',async t=>{
 const {page,setup}=await fixture(t);await page.getByLabel('Soul',{exact:true}).fill('Uncertain synthetic edit');await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));await page.evaluate(()=>{const actual=request;window.workspace.dispose();window.request=async(path,options={})=>{if(options.method==='PUT'){calls.push({path,...options});throw new Error('Synthetic acknowledgment lost');}return actual(path,options);};});
 // Reopen through the same imported implementation with the failing transport.
 await page.evaluate(async()=>{const {createAgentWorkspace}=await import('/agent-workspace.mjs');workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request});await workspace.open();});
 await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Synthetic acknowledgment lost',{exact:true}).waitFor();const first=await page.evaluate(()=>calls.find(x=>x.method==='PUT').idempotencyKey);await page.reload();await setup();await page.getByRole('button',{name:'Save space',exact:true}).click();await page.waitForFunction(()=>calls.some(x=>x.method==='PUT'));assert.equal(await page.evaluate(()=>calls.find(x=>x.method==='PUT').idempotencyKey),first);
});
test('connection forms clear credentials and never write them into durable drafts',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{const actual=request;workspace.dispose();const {createAgentWorkspace}=await import('/agent-workspace.mjs');workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request:async(path,options={})=>{if(path.endsWith('/connections')&&options.method==='POST'){calls.push({path,...options});throw new Error('Synthetic service unavailable');}return actual(path,options);}});await workspace.open({tab:'connections'});});
 await page.getByText('Add a remote MCP service',{exact:true}).click();await page.getByLabel('Service name',{exact:true}).fill('Synthetic remote');await page.getByLabel('Remote HTTPS endpoint',{exact:true}).fill('https://synthetic.example.test/mcp');await page.locator('[data-connect] select').selectOption('bearer');await page.getByLabel('Service access token',{exact:true}).fill('synthetic-short-lived-credential');await page.getByRole('button',{name:'Connect service',exact:true}).click();await page.getByText('Synthetic service unavailable',{exact:true}).waitFor();assert.equal(await page.getByLabel('Service access token',{exact:true}).inputValue(),'');await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByLabel('Soul',{exact:true}).fill('Keep synthetic draft');await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));const draft=await page.evaluate(async()=>JSON.stringify(await drafts.read('agent-space:tormie')));assert.equal(draft.includes('synthetic-short-lived-credential'),false);assert.equal(await page.evaluate(()=>calls.filter(x=>x.path.endsWith('/connections')&&x.method==='POST').length),1);
});
test('narrow layout fits real controls and unsafe links are rejected before persistence',async t=>{
 const {page}=await fixture(t);await page.addStyleTag({url:'/agent-workspace.css'});await page.setViewportSize({width:360,height:760});await page.getByRole('button',{name:'Add link',exact:true}).click();await page.getByLabel('HTTPS link',{exact:true}).fill('https://synthetic.example.test/?token=synthetic-secret');await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));assert.equal((await page.evaluate(async()=>JSON.stringify(await drafts.read('agent-space:tormie')))).includes('synthetic-secret'),false);await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Use HTTPS links without credentials or access tokens.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(x=>x.method).length),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(process.env.TORMIE_PARITY_PROOF)await page.screenshot({path:process.env.TORMIE_PARITY_PROOF,fullPage:true});
});
test('rendered controls round-trip real service space, exact sources, agents and task revisions without providers',async t=>{
 const [{createApplication},{configuration}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs')]);const {mkdtemp,rm}=require('node:fs/promises');const {tmpdir}=require('node:os');const directory=await mkdtemp(join(tmpdir(),'tormie-agent-browser-'));let providerCalls=0;
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}),fetchImpl:async()=>{providerCalls++;throw Error('Provider prohibited');}});
 const server=createServer(async(req,res)=>{if(req.url.startsWith('/api/v1/'))return app.handle(req,res);if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic real service Agent</title><main id="root"></main></html>');try{res.setHeader('Content-Type','text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();const page=await browser.newPage();t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));await app.close();await rm(directory,{recursive:true,force:true});});await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async()=>{const [{TormieAPI},{WorkspaceDrafts},{createAgentWorkspace}]=await Promise.all([import('/api.mjs'),import('/workspace-drafts.mjs'),import('/agent-workspace.mjs')]);window.api=new TormieAPI();const result=await api.request('/auth/email/register',{method:'POST',body:{email:'synthetic-agent@example.invalid',password:'synthetic-agent-password'}});api.bindUser(result.user.id);await api.request('/auth/session');window.identity={origin:location.origin,userId:result.user.id,generation:1};window.original=(await api.request('/records',{method:'POST',body:{text:'Exact synthetic original v1'}})).record;window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts:new WorkspaceDrafts({getIdentity:()=>identity}),request:(...args)=>api.request(...args)});await workspace.open();});
 await page.getByLabel('Name',{exact:true}).fill('Synthetic updated Agent');await page.getByLabel('Soul',{exact:true}).fill('Synthetic soul');await page.getByRole('button',{name:'Add instruction Skill',exact:true}).click();await page.getByLabel('Skill name',{exact:true}).fill('Synthetic instruction');await page.getByLabel('Instructions',{exact:true}).fill('Keep originals exact.');await page.getByRole('button',{name:'Add Memory',exact:true}).click();await page.getByLabel('Memory text',{exact:true}).fill('Synthetic curated interpretation');await page.getByText('Original sources (0)',{exact:true}).click();await page.getByLabel('Original record ID',{exact:true}).fill(await page.evaluate(()=>original.id));await page.getByLabel('Exact version',{exact:true}).fill('1');await page.getByLabel('Exact excerpt (optional)',{exact:true}).fill('Exact synthetic');await page.getByRole('button',{name:'Link exact original',exact:true}).click();await page.getByText('Original sources (1)',{exact:true}).waitFor();await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Space saved.',{exact:true}).waitFor();
 const read=await page.evaluate(async()=>({space:(await api.request('/agents/tormie/space')).space,record:(await api.request('/records/'+original.id)).record}));assert.equal(read.space.profile.name,'Synthetic updated Agent');assert.equal(read.space.skills[0].name,'Synthetic instruction');assert.equal(read.space.memory[0].sources[0].version,1);assert.ok(read.space.memory[0].sources[0].source_hash);assert.equal(read.record.text,'Exact synthetic original v1');
 await page.getByRole('button',{name:'Tasks',exact:true}).click();await page.getByRole('button',{name:'New task',exact:true}).click();await page.getByLabel('Task title').fill('Synthetic paused task');await page.getByLabel('Task prompt').fill('Synthetic prompt, never dispatched');await page.getByRole('button',{name:'Save task',exact:true}).click();await page.getByText('Task saved.',{exact:true}).waitFor();const task=await page.evaluate(async()=>(await api.request('/agents/tormie/tasks')).tasks[0]);assert.equal(task.enabled,false);assert.equal(await page.getByRole('button',{name:'Enable task',exact:true}).isDisabled(),true);
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,(await page.evaluate(()=>identity.userId)));
 const pendingRun=app.tasks.insertRun((await page.evaluate(()=>identity.userId)),task,'synthetic-pending',new Date().toISOString());app.store.db.prepare("UPDATE runs SET status='pending' WHERE id=?").run(pendingRun.id);await page.getByRole('button',{name:'Run history',exact:true}).click();await page.getByRole('button',{name:'Cancel active run',exact:true}).click();await page.getByRole('heading',{name:'cancelled',exact:true}).waitFor();
 await page.getByText('Create shared Agent',{exact:true}).click();await page.getByLabel('New Agent name',{exact:true}).fill('Synthetic second Agent');await page.getByRole('button',{name:'Create Agent',exact:true}).click();await page.getByLabel('Name',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('[data-space] [name=name]')?.value==='Synthetic second Agent');assert.equal((await page.evaluate(async()=>(await api.request('/agents')).agents)).length,2);
 await page.evaluate(async()=>{
  const [{createAgentWorkspace},{WorkspaceDrafts}]=await Promise.all([import('/agent-workspace.mjs'),import('/workspace-drafts.mjs')]);
  const {capabilities}=await api.request('/config');workspace.dispose();window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,
   capabilities:{agent_markdown_workspace:capabilities.agent_markdown_workspace},drafts:new WorkspaceDrafts({getIdentity:()=>identity}),request:(...args)=>api.request(...args)});
  await workspace.open();
 });
 await page.getByRole('button',{name:'Workspace',exact:true}).click();
 await page.getByText('Import & export',{exact:true}).click();
 const incoming='Address the synthetic user by their chosen name.';
 await page.getByLabel('Import JSON archive or root Markdown files').setInputFiles({name:'USER.md',mimeType:'text/markdown',buffer:Buffer.from(incoming)});
 await page.getByText('Review import',{exact:true}).waitFor();
 const userFile=()=>page.evaluate(async()=>(await api.request('/agents/tormie/workspace')).workspace.files.find(file=>file.path==='USER.md').content);
 assert.notEqual(await userFile(),incoming);
 await page.getByRole('button',{name:'Apply import',exact:true}).click();
 await page.getByText('Workspace imported.',{exact:true}).waitFor();
 assert.equal(await userFile(),incoming);
 const downloading=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export workspace ZIP',exact:true}).click();
 const download=await downloading,archive=await readFile(await download.path());
 assert.equal(archive.readUInt32LE(),0x04034b50);
 assert.equal(archive.readUInt32LE(archive.length-22),0x06054b50);
 for(const member of ['workspace/USER.md','workspace/skills/','workspace/workspace.manifest.json',incoming])assert.ok(archive.includes(Buffer.from(member)));
 assert.equal(providerCalls,0);
});
test('remote preset, policy, reconnect and disconnect controls use account Agent endpoints',async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{workspace.dispose();const {createAgentWorkspace}=await import('/agent-workspace.mjs');const actual=request;window.remoteItems=[];const id='40000000-0000-4000-8000-000000000001';workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request:async(path,options={})=>{if(path.endsWith('/connection-presets'))return {presets:[{id:'synthetic',name:'Synthetic service',available:true,auth_type:'none'}]};if(path.includes('/connections')){calls.push({path,...options});if(options.method==='POST'&&path.endsWith('/connections'))remoteItems=[{id,name:'Synthetic service',url:'https://synthetic.example.test/mcp',status:'connected',enabled:true,tools:[{name:'synthetic_read'}],auto_approved_tools:[]}];if(options.method==='DELETE')remoteItems=[];return {connections:structuredClone(remoteItems)};}return actual(path,options);}});await workspace.open({tab:'connections'});});
 await page.getByRole('button',{name:'Connect Synthetic service',exact:true}).click();await page.getByText('Tool permissions',{exact:true}).waitFor();await page.getByText('Tool permissions',{exact:true}).click();await page.getByLabel('Allow synthetic_read without asking',{exact:true}).check();await page.getByRole('button',{name:'Save permissions',exact:true}).click();await page.waitForFunction(()=>calls.some(x=>x.path.endsWith('/policy')));assert.deepEqual(await page.evaluate(()=>calls.find(x=>x.path.endsWith('/policy')).body),{enabled:true,auto_approved_tools:['synthetic_read']});await page.getByRole('button',{name:'Reconnect',exact:true}).click();await page.waitForFunction(()=>calls.some(x=>x.path.endsWith('/connect')));await page.getByRole('button',{name:'Disconnect',exact:true}).click();await page.waitForFunction(()=>calls.some(x=>x.method==='DELETE'));assert.equal(await page.evaluate(()=>calls.filter(x=>x.path.endsWith('/call')).length),0);assert.deepEqual(await page.evaluate(()=>calls.find(x=>x.method==='POST'&&x.path.endsWith('/connections')).body),{preset_id:'synthetic'});
});
for(const scenario of ['removed target','edited target','preceding row removed']) test(`delayed exact source lookup stays bound to its unchanged Memory: ${scenario}`,async t=>{
 const {page}=await fixture(t);await page.evaluate(async()=>{workspace.dispose();space.memory[0].sources=[];space.memory.push({...structuredClone(space.memory[0]),id:'20000000-0000-4000-8000-000000000002',title:'Memory B',text:'Synthetic B'});const actual=request;window.sourceGate=new Promise(resolve=>window.releaseSource=resolve);const {createAgentWorkspace}=await import('/agent-workspace.mjs');workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request:async(path,options)=>{if(path.startsWith('/records/')){window.sourceRequested=true;await sourceGate;setTimeout(()=>window.sourceSettled=true,0);return {record:{id:'30000000-0000-4000-8000-000000000001',version:1,text:'Exact synthetic source'}};}return actual(path,options);}});await workspace.open();});
 const target=scenario==='preceding row removed'?1:0;
 await page.getByText('Original sources (0)',{exact:true}).nth(target).click();await page.getByLabel('Original record ID',{exact:true}).nth(target).fill('30000000-0000-4000-8000-000000000001');await page.locator('[data-memory]').nth(target).getByRole('button',{name:'Link exact original',exact:true}).click();await page.waitForFunction(()=>sourceRequested);
 if(scenario==='edited target')await page.getByLabel('Memory text',{exact:true}).first().fill('Changed while source lookup pending');else await page.getByRole('button',{name:'Remove Memory',exact:true}).first().click();
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));await page.evaluate(()=>releaseSource());await page.waitForFunction(()=>sourceSettled);
 const memories=await page.evaluate(async()=>(await drafts.read('agent-space:tormie')).document.memory);
 if(scenario==='edited target'){assert.equal(memories[0].text,'Changed while source lookup pending');assert.deepEqual(memories[0].sources,[]);assert.deepEqual(memories[1].sources,[]);}else{assert.equal(memories.length,1);assert.equal(memories[0].id,'20000000-0000-4000-8000-000000000002');assert.equal(memories[0].sources.length,scenario==='preceding row removed'?1:0);}
});

test('profile opens while the directory is pending and loads schedules only on demand', async t => {
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  workspace.dispose();
  calls.length=0;
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  const realRequest=request;
  const directory=new Promise(resolve=>window.releaseDirectory=resolve);
  window.failTasks=true;
  workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,
   request:async(path,options)=>{
    if(path==='/agents')await directory;
    if(path.endsWith('/tasks')&&window.failTasks)throw new Error('Synthetic task error');
    return realRequest(path,options);
   }});
  window.opening=workspace.open();
 });
 await page.getByRole('textbox',{name:'Soul',exact:true}).waitFor({timeout:1500});
 assert.equal(await page.evaluate(()=>calls.some(call=>call.path.endsWith('/tasks'))),false);
 await page.getByRole('textbox',{name:'Soul',exact:true}).fill('Synthetic draft before directory');
 await page.evaluate(()=>releaseDirectory());
 await page.getByRole('button',{name:'Inspect Synthetic Tormie · Available',exact:true}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Soul',exact:true}).inputValue(),'Synthetic draft before directory');
 await page.getByRole('button',{name:'Tasks',exact:true}).click();
 await page.getByText('Could not load scheduled tasks.',{exact:true}).waitFor();
 await page.evaluate(()=>window.failTasks=false);
 await page.getByRole('button',{name:'Retry tasks',exact:true}).click();
 await page.getByRole('button',{name:'New task',exact:true}).waitFor();
});

test('new-note and digest triggers show their scope, hide irrelevant clocks and keep activation explicit',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.evaluate(async()=>{
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  workspace.dispose();
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),macSettings:true,getIdentity:()=>identity,drafts,request,capabilities:{agent_task_triggers:true}});
  await workspace.open({tab:'tasks'});
 });
 await page.getByRole('button',{name:'New task',exact:true}).click();
 const trigger=page.locator('[name=trigger]');
 await trigger.selectOption('digest.weekly');
 await page.getByLabel('Day of week').selectOption('5');
 assert.equal(await page.getByLabel('Task title').inputValue(),'Weekly review');
 await page.getByLabel('Task prompt').fill('Find the next step in my synthetic notes.');
 await trigger.selectOption('digest.daily');
 assert.equal(await page.getByLabel('Day of week').count(),0);
 assert.equal(await page.getByLabel('Task prompt').inputValue(),'Find the next step in my synthetic notes.');
 await trigger.selectOption('note.created');
 assert.equal(await page.getByLabel('Hour').count(),0);
 await page.getByText(/Enabling shares new Mac and Web text notes/).waitFor();
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.getByText('Task saved.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>[tasks[0].enabled,tasks[0].trigger]),[false,'note.created']);
 assert.equal(await page.getByRole('button',{name:'Run now'}).count(),0);
 await page.getByRole('button',{name:'Enable task',exact:true}).click();
 await page.getByRole('button',{name:'Pause task'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>[tasks[0].enabled,tasks[0].trigger]),[true,'note.created']);
 await page.getByRole('button',{name:'New task',exact:true}).click();
 await trigger.selectOption('digest.weekly');
 await page.getByLabel('Day of week').selectOption('3');
 await page.setViewportSize({width:840,height:800});
 if(process.env.TORMIE_TRIGGER_PROOF)await page.screenshot({path:process.env.TORMIE_TRIGGER_PROOF});
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.waitForFunction(()=>tasks.length===2);
 assert.deepEqual(await page.evaluate(()=>[tasks[1].trigger,tasks[1].weekdays]),['digest.weekly',[3]]);
});

test('Mac shows one switch on the built-in Agent only and recovers from a concurrent update',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.addStyleTag({url:'/account-settings.css'});
 await page.route('**/design/assets/tormie/idle.png',route=>route.fulfill({path:join(__dirname,'../../design/assets/tormie/idle.png')}));
 await page.addStyleTag({content:'body{margin:0}#root{height:100vh}'});
 await page.evaluate(async()=>{
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  workspace.dispose();
  const service=async(path,options={})=>{
   if(path==='/onboarding'){
    if(options.method)throw Object.assign(new Error('Recheck your preference.'),{status:409});
    return {onboarding:{version:1,proactive:{enabled:true,configured:true,cards:false,start:'',end:'',timezone:'UTC'}}};
   }
   const result=await request(path,options);
   if(result.runtime)result.runtime.proactive_mode=true;
   return result;
  };
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),macSettings:true,getIdentity:()=>identity,drafts,request:service});
  await workspace.open();
 });
 const toggle=page.getByRole('switch',{name:'Proactive Mode'});
 assert.equal(await toggle.isChecked(),true);
 assert.equal(await page.locator('[data-mode]').count(),1);
 assert.equal((await toggle.boundingBox()).width,38);
 if(process.env.TORMIE_MAC_MODE_PREVIEW){
  await page.locator('.aw-settings-title img').evaluate(img=>img.decode());
  await page.screenshot({path:process.env.TORMIE_MAC_MODE_PREVIEW});
 }
 await toggle.click();
 await page.getByRole('button',{name:'Try again'}).click();
 await toggle.waitFor();
 assert.equal(await toggle.isChecked(),true);
 await page.evaluate(()=>workspace.open({agentID:'custom'}));
 assert.equal(await toggle.count(),0);
});
