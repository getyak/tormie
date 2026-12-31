'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright');
async function fixture(t,options) {
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic Agent space</title><main id="root"></main></html>');try{res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();const page=await browser.newPage(options);t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});await page.goto(`http://127.0.0.1:${server.address().port}`);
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
 await page.getByLabel('Name',{exact:true}).fill('Synthetic updated Agent');await page.getByLabel('Soul',{exact:true}).fill('Synthetic soul');await page.getByRole('button',{name:'Add instruction Skill',exact:true}).click();await page.getByLabel('Skill name',{exact:true}).fill('Synthetic instruction');await page.getByLabel('Instructions',{exact:true}).fill('Keep originals exact.');await page.getByRole('button',{name:'Add Memory',exact:true}).click();await page.getByLabel('Memory text',{exact:true}).fill('Synthetic curated interpretation');await page.getByText('Original sources (0)',{exact:true}).click();await page.getByText('Link by ID or earlier version',{exact:true}).click();await page.getByLabel('Original record ID',{exact:true}).fill(await page.evaluate(()=>original.id));await page.getByLabel('Exact version',{exact:true}).fill('1');await page.getByLabel('Exact excerpt (optional)',{exact:true}).fill('Exact synthetic');await page.getByRole('button',{name:'Link exact original',exact:true}).click();await page.getByText('Original sources (1)',{exact:true}).waitFor();await page.getByRole('button',{name:'Save space',exact:true}).click();await page.getByText('Space saved.',{exact:true}).waitFor();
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
 await page.getByText('Original sources (0)',{exact:true}).nth(target).click();await page.locator('[data-memory]').nth(target).getByText('Link by ID or earlier version',{exact:true}).click();await page.getByLabel('Original record ID',{exact:true}).nth(target).fill('30000000-0000-4000-8000-000000000001');await page.locator('[data-memory]').nth(target).getByRole('button',{name:'Link exact original',exact:true}).click();await page.waitForFunction(()=>window.sourceRequested);
 if(scenario==='edited target')await page.getByLabel('Memory text',{exact:true}).first().fill('Changed while source lookup pending');else await page.getByRole('button',{name:'Remove Memory',exact:true}).first().click();
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));await page.evaluate(()=>releaseSource());await page.waitForFunction(()=>window.sourceSettled);
 await page.evaluate(()=>workspace.prepareClose());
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

async function macOverview(t){
 const {page}=await fixture(t,{deviceScaleFactor:process.env.TORMIE_OVERVIEW_PROOF?2:1});
 await page.setViewportSize({width:894,height:788});
 await page.addStyleTag({url:'/desktop-surface.css'});
 await page.addStyleTag({path:join(__dirname,'../../apps/macos-prototype/web/styles.css')});
 await page.addStyleTag({url:'/desktop-workspace.css'});
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.addStyleTag({url:'/account-settings.css'});
 await page.route('**/design/assets/tormie/*.png',route=>route.fulfill({path:join(__dirname,'../../design/assets/tormie/',new URL(route.request().url()).pathname.split('/').pop())}));
 await page.addStyleTag({content:'body{margin:0}#root{height:100vh}'});
 await page.evaluate(async()=>{
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  workspace.dispose();
  space.profile.name='Tormie';space.profile.tagline='A little space for what stays with you.';
  window.permissions={user_id:identity.userId,ai_processing:true,voice_transcription:false,chat_model:'sol',
   chat_thinking:'low',chat_thinking_options:['low','medium','high','xhigh','max'],
   disclosure:{version:'1',voice:{provider:'Synthetic'},ai:{provider:'OpenAI and DeepSeek',chat_models:[
    {id:'sol',model:'gpt-6.2-sol',label:'OpenAI · GPT-6.2 Sol'},
    {id:'deepseek',model:'deepseek-flash',label:'DeepSeek · deepseek-flash'}]}}};
  const service=async(path,options={})=>{
   if(path.endsWith('/space/versions/1'))return {space:structuredClone(space)};
   if(path.startsWith('/records?')){
    calls.push({path});
    return {records:[{id:'30000000-0000-4000-8000-000000000002',version:3,text:'Synthetic book club notes',captured_at:'2026-12-15T12:00:00Z'}]};
   }
   if(path==='/privacy'){
    calls.push({path,...options});
    if(window.hold)await window.hold;
    if(options.method==='PUT'){
     if(options.body.chat_model){
      permissions.chat_model=options.body.chat_model;
      permissions.chat_thinking_efforts=permissions.chat_model==='deepseek'?
       {low:'low',medium:'high',high:'max'}:{low:'low',medium:'medium',high:'high',xhigh:'xhigh',max:'max'};
      permissions.chat_thinking_options=Object.keys(permissions.chat_thinking_efforts);
      if(!permissions.chat_thinking_options.includes(permissions.chat_thinking))permissions.chat_thinking='medium';
     }
     if(options.body.chat_thinking)permissions.chat_thinking=options.body.chat_thinking;
    }
    return structuredClone(permissions);
   }
   if(path==='/onboarding')return {onboarding:{version:1,proactive:{configured:true,enabled:true}}};
   if(path==='/agents')return {agents:[{id:'tormie',name:'Tormie',status:'available'},
    {id:'custom',name:'Writing partner',status:'available'},{id:'study',name:'Reading notes',status:'available'},
    {id:'local',name:'Local assistant',location:'mac',host_name:'My Mac',status:'online'}]};
   const result=await request(path,options);
   if(result.runtime)Object.assign(result.runtime,{provider:'deepseek',model:'deepseek-flash',web_search:true,proactive_mode:true},
    path.includes('/local/')?{location:'mac',provider:'Local',model:'Synthetic model',editable_fields:['prompt']}:null);
   return result;
  };
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),macSettings:true,getIdentity:()=>identity,drafts,request:service,
   getSelectedAgent:()=>({id:'tormie'}),capabilities:{agent_markdown_workspace:true,unified_capabilities:true},
   onPlugins:()=>{},onManageLocalAgents:()=>{}});
  await workspace.open();
 });
 return page;
}

test('Mac overview separates chat from service tools and confirms a model switch independently of profile edits',async t=>{
 const page=await macOverview(t);
 const model=page.getByRole('combobox',{name:'Chat model'});
 assert.equal(await model.inputValue(),'sol');
 assert.match(await page.locator('.aw-route').last().innerText(),/DeepSeek Flash/);
 const preview=async name=>{if(process.env.TORMIE_OVERVIEW_PROOF)await page.screenshot({animations:'disabled',path:process.env.TORMIE_OVERVIEW_PROOF+'/'+name+'.png'});};
 await page.locator('.aw-settings-title img').evaluate(img=>img.decode());
 await preview('overview');
 await page.emulateMedia({colorScheme:'dark'});
 await preview('dark');
 await page.emulateMedia({colorScheme:'light'});
 await model.selectOption('deepseek');
 await preview('switch');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await model.inputValue(),'sol');
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method==='PUT')),false);
 await page.locator('[data-profile-disclosure=profile] summary').click();
 await page.locator('[data-space] [name=tagline]').fill('Synthetic edit');
 await page.getByRole('radio',{name:'Wave'}).check();
 await page.locator('[data-space-bar]').getByText('Draft on this device').waitFor();
 await page.locator('.aw-poses img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
 await preview('profile');
 await model.selectOption('deepseek');
 await page.getByRole('button',{name:'Switch model'}).click();
 await page.getByText('Chat model updated on all devices.').waitFor();
 assert.equal(await model.inputValue(),'deepseek');
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.method==='PUT').map(c=>c.body)),[
  {chat_model:'deepseek',model_only:true,previous_chat_model:'sol',ai_processing:true,voice_transcription:false,disclosure_version:'1'}]);
 await page.locator('[data-profile-disclosure=skills] > summary').click();
 await page.locator('[data-add=skills]').click();
 await page.getByLabel('Skill name').fill('Synthetic skill');
 await page.locator('[data-skills] textarea').fill('Use short sentences.');
 await page.getByRole('button',{name:'Save changes'}).click();
 await page.getByText('Space saved.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>space.profile.pose),'wave');
 assert.deepEqual(await page.evaluate(()=>[space.profile.tagline,space.skills[0].name,space.skills[0].enabled]),['Synthetic edit','Synthetic skill',false]);
 await page.setViewportSize({width:375,height:690});
 await page.locator('[data-profile-disclosure=skills] > summary').click();
 await page.locator('.aw-settings-scroll').evaluate(n=>n.scrollTop=0);
 await preview('compact');
 assert.ok(await page.locator('.aw-settings-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth));
});

test('Mac overview saves thinking depth independently of the selected chat model',async t=>{
 const page=await macOverview(t);
 const depth=page.getByRole('combobox',{name:'Thinking depth'});
 await depth.waitFor();
 assert.equal(await depth.inputValue(),'low');
 await depth.selectOption('high');
 await page.getByText('Thinking depth updated on all devices.').waitFor();
 assert.equal(await depth.inputValue(),'high');
 assert.equal(await page.getByLabel('Chat model').inputValue(),'sol');
 assert.equal(await page.getByRole('button',{name:'Switch model'}).count(),0);
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.method==='PUT').map(c=>c.body)),[
  {thinking_only:true,chat_thinking:'high',previous_chat_thinking:'low',previous_chat_model:'sol',ai_processing:true,voice_transcription:false,disclosure_version:'1'}]);
 await page.evaluate(()=>{permissions.voice_transcription=true;});
 await depth.selectOption('medium');
 await page.getByText(/Thinking depth was not updated/).waitFor();
 assert.equal(await depth.inputValue(),'high');
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='PUT').length),1);
});

test('the depth picker shows provider efforts and sends the corresponding stable preference ID',async t=>{
 const page=await macOverview(t);
 const depth=page.getByRole('combobox',{name:'Thinking depth'});
 await depth.waitFor();
 const labels=()=>depth.locator('option').allTextContents();
 assert.deepEqual(await labels(),['Low','Medium','High','Extra High','Max']);
 for(const value of ['xhigh','max']){
  await depth.selectOption(value);
  await page.waitForFunction(v=>permissions.chat_thinking===v,value);
  assert.equal(await depth.inputValue(),value);
 }
 await page.getByLabel('Chat model').selectOption('deepseek');
 await page.getByRole('button',{name:'Switch model'}).click();
 await page.getByText('Chat model updated on all devices.').waitFor();
 assert.deepEqual(await labels(),['Low','High','Max']);
 assert.equal(await depth.locator('option:checked').innerText(),'High');
 await depth.selectOption({label:'Max'});
 await page.getByText('Thinking depth updated on all devices.').waitFor();
 assert.equal(await depth.inputValue(),'high');
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='PUT').at(-1).body.previous_chat_model),'deepseek');
});

test('Mac model errors and stale reads cannot substitute the base model or follow a different Agent',async t=>{
 const page=await macOverview(t);
 await page.evaluate(async()=>{permissions.user_id='wrong';await workspace.refresh();});
 await page.getByText('Could not verify the chat model.').waitFor();
 assert.doesNotMatch(await page.locator('.aw-runtime').innerText(),/DeepSeek/);
 await page.evaluate(()=>{permissions.user_id=identity.userId;});
 await page.getByRole('button',{name:'Check model'}).click();
 await page.getByLabel('Chat model').selectOption('deepseek');
 await page.evaluate(()=>{permissions.voice_transcription=true;});
 await page.getByRole('button',{name:'Switch model'}).click();
 await page.getByText(/Switch not confirmed/).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method==='PUT')),false);
 await page.evaluate(()=>{window.hold=new Promise(r=>window.release=r);window.pending=workspace.refresh();});
 await page.waitForFunction(()=>calls.filter(c=>c.path==='/privacy').length===5);
 await page.evaluate(async()=>{await workspace.open({agentID:'local'});release();await pending;});
 assert.match(await page.locator('.aw-runtime').innerText(),/Synthetic model/);
 assert.equal(await page.getByLabel('Chat model').count(),0);
});

test('Mac memory search pins an exact version in a draft without copying note text or sending a message',async t=>{
 const page=await macOverview(t);
 await page.locator('[data-profile-disclosure=memory] > summary').click();
 await page.locator('.aw-item > summary').click();
 await page.getByText('Original sources (1)',{exact:true}).click();
 assert.equal(await page.getByRole('searchbox',{name:'Find a note'}).isVisible(),true);
 assert.equal(await page.getByLabel('Original record ID',{exact:true}).isVisible(),false);
 const find=page.getByRole('searchbox',{name:'Find a note'});
 await find.fill('book club');
 await find.press('Enter');
 const note=page.getByRole('button',{name:/Synthetic book club notes.*Version 3/});
 await note.waitFor();
 if(process.env.TORMIE_OVERVIEW_PROOF)await page.screenshot({animations:'disabled',path:process.env.TORMIE_OVERVIEW_PROOF+'/memory.png'});
 await note.click();
 await page.getByText('Original sources (2)',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
 await page.getByRole('button',{name:'Save changes'}).click();
 await page.getByText('Space saved.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>space.memory[0].sources[1]),{
  record_id:'30000000-0000-4000-8000-000000000002',version:3,quote:''});
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.method).map(c=>c.path)),['/agents/tormie/space']);
});

test('Mac personalization preserves edits across sections and offers explicit discard without an account write',async t=>{
 const page=await macOverview(t);
 await page.locator('[data-profile-disclosure=instructions] > summary').click();
 await page.getByLabel('Role',{exact:true}).fill('Synthetic editor');
 await page.locator('[data-profile-disclosure=links] > summary').click();
 await page.locator('[data-add=links]').click();
 await page.getByLabel('Link label').fill('Reference');
 await page.getByLabel('HTTPS link').fill('https://example.invalid/?token=synthetic');
 await page.locator('[data-profile-disclosure=profile] > summary').click();
 await page.getByRole('button',{name:'Save changes'}).click();
 await page.getByText('Use HTTPS links without credentials or access tokens.').waitFor();
 await page.getByLabel('HTTPS link').waitFor();
 await page.locator('[data-reset-space]').click();
 await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
 assert.equal(await page.locator('[name=role]').inputValue(),'Synthetic editor');
 await page.locator('[data-reset-space]').click();
 await page.getByRole('dialog').getByRole('button',{name:'Discard edits'}).click();
 await page.getByText('Edits discarded.').waitFor();
 assert.equal(await page.locator('[name=role]').inputValue(),'');
 assert.equal(await page.locator('[data-links]').count(),0);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
});

test('Mac activity shows a readable snapshot and task cancellation keeps the draft until confirmed',async t=>{
 const page=await macOverview(t);
 await page.getByRole('button',{name:'Activity',exact:true}).click();
 await page.getByRole('button',{name:'Inspect space version'}).click();
 await page.locator('.aw-snapshot dd').filter({hasText:'Original soul'}).waitFor();
 assert.equal(await page.locator('.aw-snapshot pre').isVisible(),false);
 await page.getByRole('button',{name:'Tasks',exact:true}).click();
 await page.getByRole('button',{name:'New task'}).click();
 await page.getByLabel('Task title').fill('Synthetic draft');
 await page.getByRole('button',{name:'Close task editor'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
 assert.equal(await page.getByLabel('Task title').inputValue(),'Synthetic draft');
 await page.getByRole('button',{name:'Close task editor'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Discard draft'}).click();
 await page.getByRole('button',{name:'New task'}).waitFor();
 await page.getByText('Task draft discarded.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
});

test('Mac weekday task removal waits for confirmation, retains focus on cancel and removes once',async t=>{
 const page=await macOverview(t);
 await page.getByRole('button',{name:'Tasks',exact:true}).click();
 await page.getByRole('button',{name:'New task'}).click();
 await page.getByLabel('Task title').fill('Synthetic weekday task');
 await page.getByLabel('Task prompt').fill('Synthetic prompt');
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.getByText('Task saved.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await dialog.waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),0);
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-delete-task')),true);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count()>0,true);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),0);
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-delete-task')),true);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count()>0,true);
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Remove task'}).click();
 await page.getByText('Task removed.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),1);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count(),0);
});

test('Web task drafts and weekday task removal share the Mac confirmation policy without premature mutations',async t=>{
 const {page}=await fixture(t);
 await page.getByRole('button',{name:'Tasks',exact:true}).click();
 await page.getByRole('button',{name:'New task',exact:true}).click();
 await page.getByLabel('Task title').fill('Synthetic weekday draft');
 await page.getByRole('button',{name:'Close task editor'}).click();
 const dialog=page.getByRole('dialog');
 await dialog.waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method).length),0);
 await dialog.getByRole('button',{name:'Cancel'}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(await page.getByLabel('Task title').inputValue(),'Synthetic weekday draft');
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-task-close')),true);
 assert.equal(await page.evaluate(async()=>JSON.parse(JSON.stringify(await drafts.read('agent-space:tormie'))).taskDraft.title),'Synthetic weekday draft');
 await page.getByRole('button',{name:'Close task editor'}).click();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'detached'});
 assert.equal(await page.getByLabel('Task title').inputValue(),'Synthetic weekday draft');
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-task-close')),true);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
 await page.getByRole('button',{name:'Close task editor'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Discard draft'}).click();
 await page.getByRole('button',{name:'New task',exact:true}).waitFor();
 await page.getByText('Task draft discarded.',{exact:true}).waitFor();
 const stored=await page.evaluate(async()=>JSON.parse(JSON.stringify(await drafts.read('agent-space:tormie'))));
 assert.equal(stored.taskDraft,null);
 await page.getByRole('button',{name:'New task',exact:true}).click();
 await page.getByLabel('Task title').fill('Synthetic weekday task');
 await page.getByLabel('Task prompt').fill('Synthetic prompt');
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.getByText('Task saved.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),0);
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 await page.getByRole('dialog').waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),0);
 await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
 await page.getByRole('dialog').waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-delete-task')),true);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count()>0,true);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),0);
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-delete-task')),true);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count()>0,true);
 await page.getByRole('button',{name:'Remove task',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Remove task'}).click();
 await page.getByText('Task removed.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method==='DELETE').length),1);
 assert.equal(await page.getByText('Synthetic weekday task',{exact:true}).count(),0);
});

test('Mac scheduled tasks keep the next run visible, preserve rules and retain stale rows on retry',async t=>{
 const page=await macOverview(t);
 await page.evaluate(async()=>{
  const original=window.request;
  const titles=['Draft a Friday reading list','Prepare a writing prompt','Review product ideas','Plan the next interview'];
  const rows=titles.map((title,i)=>{
   const date=new Date(Date.now()+[1440,12,95,1440][i]*60000);
   date.setUTCSeconds(0,0);
   if(i===0||i===3)date.setUTCHours(1,0);
   if(i===0){const days=(5-date.getUTCDay()+7)%7;date.setUTCDate(date.getUTCDate()+(days||7));}
   const start=new Date(date.getTime()+8*3600000).toISOString().slice(0,19).replace(/[-:]/g,'');
   return {id:crypto.randomUUID(),title,agent_id:'tormie',version:1,prompt:'Suggest one question to ask a first-time reader.',
    timezone:'Asia/Shanghai',rrule:'DTSTART;TZID=Asia/Shanghai:'+start+'\nRRULE:FREQ='+(i===0?'WEEKLY;BYDAY=FR':i===1?'DAILY;COUNT=1':'DAILY'),
    scheduled_at:date.toISOString(),next_run_at:i===3?null:date.toISOString(),enabled:i!==3};
  });
  window.tasks=rows;
  window.request=async(path,options={})=>{
   if(path.endsWith('/tasks')&&!options.method){
    if(window.unavailable)throw Error('Synthetic offline');
    return {tasks:[],schedules:structuredClone(rows)};
   }
   const value=await original(path,options);
   if(value.runtime)Object.assign(value.runtime,{schedule_rules:true,task_summary:{total:4,paused:1,next:rows[1].next_run_at}});
   return value;
  };
  await workspace.refresh();
 });
 const proof=async name=>{if(process.env.TORMIE_SCHEDULE_PROOF)await page.screenshot({path:process.env.TORMIE_SCHEDULE_PROOF+'/'+name+'.png'});};
 await proof('schedule-overview');
 await page.getByRole('button',{name:/4 scheduled tasks/}).click();
 const items=page.locator('[data-schedule]');
 await items.first().waitFor();
 assert.deepEqual(await items.locator('strong').allTextContents(),['Prepare a writing prompt','Review product ideas','Draft a Friday reading list','Plan the next interview']);
 await proof('upcoming');
 await page.evaluate(()=>workspace.open({agentID:'tormie',tab:'tasks',taskID:tasks[3].id}));
 assert.equal(await items.last().evaluate(el=>el.open),true);
 assert.equal(await items.locator('summary:focus').count(),1);
 await proof('review');
 await items.last().getByRole('button',{name:'Edit task'}).click();
 await proof('schedule-editor');
 await page.getByLabel('Starts',{exact:true}).fill('2099-12-03T10:30');
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.getByText('Task saved.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>tasks[3].rrule),'DTSTART;TZID=Asia/Shanghai:20991203T103000\nRRULE:FREQ=DAILY');
 await page.evaluate(async()=>{window.unavailable=true;await workspace.refresh();});
 await page.getByText('Could not load scheduled tasks.',{exact:true}).waitFor();
 assert.equal(await items.count(),4);
 await page.evaluate(()=>window.unavailable=false);
 await page.getByRole('button',{name:'Retry tasks'}).click();
 await page.getByText('Could not load scheduled tasks.',{exact:true}).waitFor({state:'hidden'});
 await page.setViewportSize({width:450,height:800});
 await proof('narrow');
 assert.equal(await items.first().evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 await page.getByRole('button',{name:'New task',exact:true}).click();
 await page.getByLabel('When to run').selectOption('rule');
 await page.getByLabel('Task title').fill('One-time check');
 await page.getByLabel('Task prompt').fill('Ask one short question.');
 assert.equal(await page.getByLabel('Repeat',{exact:true}).inputValue(),'RRULE:FREQ=DAILY;COUNT=1');
 await page.getByRole('button',{name:'Save task',exact:true}).click();
 await page.waitForFunction(()=>tasks.length===5);
 assert.equal(await page.evaluate(()=>tasks[4].enabled),false);
 assert.match(await page.evaluate(()=>tasks[4].rrule),/T\d{6}Z?\nRRULE:FREQ=DAILY;COUNT=1$/);
 const cadence=await page.evaluate(async()=>{
  const {ruleParts}=await import('/task-schedule.mjs');
  const rule='DTSTART:20991201T090000Z\nRRULE:FREQ=MINUTELY;INTERVAL=5';
  return [ruleParts(rule).repeat,ruleParts(rule+';COUNT=3').repeat];
 });
 assert.deepEqual(cadence,['Every 5 minutes · 288 times per 24 hours','Every 5 minutes · 3 occurrences']);
});

test('Web memory search previews and pins an exact version, makes zero writes and saves once',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  const actual=request;
  space.memory[0].sources=[];
  const note={id:'30000000-0000-4000-8000-000000000002',version:3,text:'Synthetic book club notes',captured_at:'2026-12-15T12:00:00Z'};
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,onOriginal:ref=>inspected.push(ref),request:async(path,options={})=>{
   if(path.startsWith('/records?')){calls.push({path});return {records:[note],next_cursor:null};}
   return actual(path,options);
  }});
  await workspace.open();
 });
 await page.getByText('Original sources (0)',{exact:true}).click();
 assert.equal(await page.getByRole('searchbox',{name:'Find a note'}).isVisible(),true);
 assert.equal(await page.getByLabel('Original record ID',{exact:true}).isVisible(),false);
 await page.getByText('Link by ID or earlier version',{exact:true}).click();
 assert.equal(await page.getByLabel('Original record ID',{exact:true}).isVisible(),true);
 const find=page.getByRole('searchbox',{name:'Find a note'});
 await find.fill('book club');
 await find.press('Enter');
 const note=page.locator('[data-note-results] button').filter({hasText:'Synthetic book club notes'});
 await note.waitFor();
 assert.match(await note.innerText(),/Version 3 · Link this version/);
 await note.click();
 await page.getByText('Original sources (1)',{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Draft saved'));
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
 assert.deepEqual(await page.evaluate(async()=>(await drafts.read('agent-space:tormie')).document.memory[0].sources),[{record_id:'30000000-0000-4000-8000-000000000002',version:3,quote:''}]);
 assert.equal(await page.getByRole('searchbox',{name:'Find a note'}).isVisible(),true);
 await page.getByRole('button',{name:'Inspect original version 3',exact:true}).click();
 const preview=page.getByRole('dialog',{name:'Sources'});
 await preview.getByText('Original · v3',{exact:true}).waitFor();
 await preview.getByRole('button',{name:'Original · version 3',exact:true}).click();
 await page.waitForFunction(()=>inspected.length===1);
 assert.deepEqual(await page.evaluate(()=>inspected[0]),{record_id:'30000000-0000-4000-8000-000000000002',version:3,quote:''});
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
 await page.getByRole('button',{name:'Save space',exact:true}).click();
 await page.getByText('Space saved.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.method).map(c=>c.path)),['/agents/tormie/space']);
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.method)[0].body.memory[0].sources[0].version),3);
});

test('Web activity exposes readable space history with full data on demand',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  const actual=request;
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request:async(path,options={})=>{
   if(path.endsWith('/space/versions/1'))return {space:structuredClone(space)};
   return actual(path,options);
  }});
  await workspace.open();
 });
 await page.getByRole('button',{name:'Activity',exact:true}).click();
 await page.getByRole('button',{name:'Inspect space version',exact:true}).click();
 await page.locator('.aw-snapshot dd').filter({hasText:'Original soul'}).waitFor();
 assert.equal(await page.locator('.aw-snapshot pre').isVisible(),false);
 assert.match(await page.locator('.aw-snapshot').innerText(),/Version 1/);
 assert.match(await page.locator('.aw-snapshot').innerText(),/Synthetic Memory/);
 await page.getByText('Full version data',{exact:true}).click();
 assert.equal(await page.locator('.aw-snapshot pre').isVisible(),true);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
});

test('Web memory reports an unavailable original without enabling writes',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  space.memory[0].source_available=false;
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,onOriginal:async()=>{throw new Error('Original unavailable.');},request});
  await workspace.open();
 });
 await page.getByText('Original unavailable. This Memory will not be used until reviewed.',{exact:true}).waitFor();
 await page.getByText('Original sources (1)',{exact:true}).click();
 await page.getByRole('button',{name:'Inspect original version 2',exact:true}).click();
 const preview=page.getByRole('dialog',{name:'Sources'});
 await preview.getByRole('button',{name:'Original · version 2',exact:true}).click();
 await page.getByText('Original unavailable.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
});

test('Web source search drops a delayed response after an account change with zero writes',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  const actual=request;
  window.searchGate=new Promise(resolve=>window.releaseSearch=resolve);
  window.searchStarted=false;
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request:async(path,options={})=>{
   if(path.startsWith('/records?')){window.searchStarted=true;await window.searchGate;return {records:[{id:'30000000-0000-4000-8000-000000000002',version:3,text:'Synthetic book club notes'}],next_cursor:null};}
   return actual(path,options);
  }});
  await workspace.open();
 });
 await page.getByText('Original sources (1)',{exact:true}).click();
 await page.getByRole('searchbox',{name:'Find a note'}).fill('book club');
 await page.locator('[data-find-source] button').click();
 await page.waitForFunction(()=>window.searchStarted===true);
 await page.evaluate(()=>{window.identity={...window.identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};window.releaseSearch();});
 await page.waitForFunction(()=>document.querySelector('#root').textContent.includes('Account changed. Reopen Agent space.'));
 assert.equal(await page.evaluate(()=>calls.some(c=>c.method)),false);
 assert.equal(await page.getByRole('button',{name:/Synthetic book club notes/}).count(),0);
 assert.equal(await page.evaluate(async()=>{const draft=await drafts.read('agent-space:tormie');return draft?.document?.memory?.[0]?.sources?.length??null;}),null);
});

test('Web inspector overview exposes runtime, host, availability and scheduled work before collapsed personalization and switches model once',async t=>{
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  const actual=request;
  window.permissions={user_id:identity.userId,ai_processing:true,voice_transcription:false,chat_model:'sol',
   disclosure:{version:'synthetic-v1',voice:{provider:'Synthetic voice'},ai:{provider:'Synthetic AI',chat_models:[
    {id:'sol',model:'gpt-6.2-sol',label:'OpenAI · Sol'},{id:'deepseek',model:'deepseek-flash',label:'DeepSeek · Flash'}]}}};
  window.taskSummary={total:2,paused:1,next:'2099-12-21T09:00:00Z'};
  tasks.push({id:'50000000-0000-4000-8000-000000000001',version:1,title:'Synthetic weekly review',prompt:'Synthetic prompt',timezone:'UTC',hour:9,minute:0,weekdays:[1],enabled:true,next_run_at:'2099-12-21T09:00:00Z'});
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),webInspector:true,getIdentity:()=>identity,drafts,request:async(path,options={})=>{
   if(path==='/privacy'){calls.push({path,...options});if(options.method==='PUT')permissions.chat_model=options.body.chat_model;return structuredClone(permissions);}
   if(path.endsWith('/space')){const result=await actual(path,options);result.runtime={...(result.runtime||{}),configured:true,task_summary:structuredClone(taskSummary),schedule_rules:true};return result;}
   return actual(path,options);
  }});
  await workspace.open();
 });
 assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('.aw-content .aw-runtime,.aw-content .aw-schedule-link,.aw-content form[data-space]')).map(node=>node.matches('.aw-runtime')?'runtime':node.matches('.aw-schedule-link')?'schedule':'personalization')),['runtime','schedule','personalization']);
 await page.getByRole('heading',{name:'Runtime',exact:true}).waitFor();
 await page.locator('.aw-runtime .aw-route').filter({hasText:'Availability'}).getByText('Available',{exact:true}).waitFor();
 await page.locator('.aw-runtime .aw-route').filter({hasText:'Runs on'}).getByText('Tormie service',{exact:true}).waitFor();
 await page.getByRole('button',{name:/2 scheduled tasks/}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Prompt',exact:true}).isVisible(),false);
 const model=page.getByRole('combobox',{name:'Chat model'});
 await model.waitFor();
 await page.getByRole('button',{name:/2 scheduled tasks/}).click();
 assert.equal(await page.locator('[data-tab=tasks]').getAttribute('aria-pressed'),'true');
 await page.getByRole('button',{name:'Overview',exact:true}).click();
 await page.locator('[data-profile-disclosure=instructions] > summary').click();
 await page.getByRole('textbox',{name:'Prompt',exact:true}).waitFor();
 await model.selectOption('deepseek');
 await page.getByRole('button',{name:'Switch model',exact:true}).click();
 await page.getByText('Chat model updated on all devices.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.filter(call=>call.method).map(call=>({path:call.path,body:call.body}))),[{path:'/privacy',body:{model_only:true,chat_model:'deepseek',previous_chat_model:'sol',disclosure_version:'synthetic-v1',ai_processing:true,voice_transcription:false}}]);
});

test('Web inspector overview preserves an open profile edit across a save conflict and explicit retry',async t=>{
 const {page}=await fixture(t);
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),webInspector:true,getIdentity:()=>identity,drafts,request});
  await workspace.open();
 });
 await page.locator('[data-profile-disclosure=profile] > summary').click();
 await page.getByLabel('Tagline',{exact:true}).fill('My synthetic tagline');
 await page.evaluate(()=>{window.conflict=true;});
 await page.getByRole('button',{name:'Save space',exact:true}).click();
 await page.getByRole('heading',{name:'Space changed on another device',exact:true}).waitFor();
 assert.equal(await page.getByLabel('Tagline',{exact:true}).inputValue(),'My synthetic tagline');
 assert.equal(await page.locator('[data-profile-disclosure=profile]').evaluate(node=>node.open),true);
 await page.getByRole('button',{name:'Keep my draft',exact:true}).click();
 await page.evaluate(()=>{window.conflict=false;});
 await page.getByRole('button',{name:'Save space',exact:true}).click();
 await page.waitForFunction(()=>calls.filter(call=>call.method==='PUT').length===2);
 assert.equal(await page.evaluate(()=>calls.filter(call=>call.method==='PUT')[1].body.expected_version),2);
});

test('dark appearance keeps agent notices and schedule links readable', async t => {
 const {page}=await fixture(t);
 await page.addStyleTag({url:'/agent-workspace.css'});
 const heading=await page.locator('.agent-workspace h1').evaluate(node=>{const s=getComputedStyle(node);return {font:s.fontFamily,size:s.fontSize,weight:s.fontWeight};});
 assert.match(heading.font,/ui-serif|Georgia|serif/i);
 assert.equal(heading.size,'30px');
 assert.equal(heading.weight,'560');
 await page.emulateMedia({colorScheme:'dark'});
 await page.evaluate(()=>{document.documentElement.style.colorScheme='dark';document.querySelector('#root').innerHTML='<section class="agent-workspace"><section class="proactive-mode"><p class="as-note">Automatic reviews paused</p></section><button type="button" class="aw-schedule-link">Automations<small>View tasks</small></button></section>';});
 const colors=await page.evaluate(()=>{const root=document.querySelector('.agent-workspace');const style=selector=>{const s=getComputedStyle(root.querySelector(selector));return {color:s.color,border:s.borderColor};};return {note:style('.proactive-mode .as-note'),link:style('.aw-schedule-link'),small:style('.aw-schedule-link small')};});
 assert.equal(colors.note.color,'rgb(170, 182, 170)');
 assert.equal(colors.small.color,'rgb(170, 182, 170)');
 assert.equal(colors.link.border,'rgb(52, 63, 55)');
 await page.evaluate(()=>{document.querySelector('#root').innerHTML='<section class="agent-workspace"><section class="proactive-mode"><label><span>Proactive Mode</span><input type="checkbox" role="switch" data-mode="enabled" checked></label></section></section>';});
 const toggle=await page.locator('.proactive-mode input[role=switch]').evaluate(node=>{const s=getComputedStyle(node);const p=getComputedStyle(node,'::before');return {appearance:s.appearance,width:s.width,height:s.height,background:s.backgroundColor,knob:p.backgroundColor,transform:p.transform};});
 assert.equal(toggle.appearance,'none');
 assert.equal(toggle.width,'38px');
 assert.equal(toggle.height,'22px');
 assert.equal(toggle.background,'rgb(127, 184, 148)');
 assert.equal(toggle.knob,'rgb(16, 36, 26)');
 assert.match(toggle.transform,/matrix\(1, 0, 0, 1, 16, 0\)/);
});

test('new task editor draft survives closing and reopening the workspace', async t => {
 const { page } = await fixture(t);
 await page.evaluate(async()=>{window.runtime=false;await workspace.refresh();});
 await page.getByRole('button',{name:'Tasks',exact:true}).click();
 await page.getByRole('button',{name:'New task',exact:true}).click();
 await page.getByLabel('Task title').fill('Synthetic task draft title');
 await page.getByLabel('Task prompt').fill('Synthetic task draft prompt');
 await page.waitForFunction(()=>document.querySelector('[data-space-status]')?.textContent.includes('Draft saved'));
 await page.evaluate(async()=>{
  workspace.dispose();
  const {createAgentWorkspace}=await import('/agent-workspace.mjs');
  window.workspace=createAgentWorkspace({root:document.querySelector('#root'),getIdentity:()=>identity,drafts,request});
  await workspace.open({tab:'tasks'});
 });
 await page.waitForFunction(()=>document.querySelector('input[name="title"]')?.value==='Synthetic task draft title');
 assert.equal(await page.getByLabel('Task title').inputValue(),'Synthetic task draft title');
 assert.equal(await page.getByLabel('Task prompt').inputValue(),'Synthetic task draft prompt');
});
