import test from 'node:test';
import assert from 'node:assert/strict';
import {AccountCapabilities} from '../account-capabilities.mjs';
import {installCardConnection} from '../card-connection.mjs';
import {AccountConnections} from '../account-connections.mjs';

function fixture(){
 const agent={id:'local-pi',kind:'pi',revision:2,enabled:true,capabilities:{skills:[],connections:[{id:'workspace-files',tools:['read'],autoApprovedTools:[]}]}};
 const store={data:{owner:{id:'owner'},agentInstallationID:'installation',agents:[agent],capabilityLibrary:{connections:[{id:'workspace-files',kind:'workspace',tools:[]}],skills:[]}},save(){}};
 const manifest={agent_id:'contact',revision:1,setup_revision:4,mode:'workspace',connections:[{id:'research',name:'Research',kind:'mcp',location:'remote',status:'connected',generation:2,tools:[{name:'search',description:'Synthetic research',inputSchema:{type:'object'},schemaHash:'schema'}],autoApprovedTools:['search'],grantRevision:1}],skills:[{id:'skill',version:1,name:'Synthetic method',description:'Use the research tool',instructions:'Read the synthetic research source.',requires:['research'],hash:'skill-hash',resources:[{path:'references/method.txt',hash:'resource-hash'}]}],links:[],unavailable:[]};
 const requests=[];const account={status:'signed_in',store,epoch:1,configuration:{capabilities:{unified_capabilities:true}},current:(epoch,owner)=>epoch===1&&owner===store,async signedInRequest(path,input={}){requests.push({path,input});if(path==='capability-library')return {library:{agents:[{id:'contact',location:'mac',installation_id:'installation',local_agent_id:'local-pi'}],connections:manifest.connections,skills:manifest.skills}};if(path==='agents/contact/capabilities')return {revision:1,mode:'workspace',manifest};if(path==='agents/contact/capabilities/validate'){if(input.body.manifest.revision!==manifest.revision)throw Error('Permission changed');return {valid:true};}if(path==='agents/contact/skills/read')return {text:'Synthetic resource',next_offset:null};throw Error('unexpected '+path);}};
 return {agent,store,account,manifest,requests,capabilities:new AccountCapabilities({account})};
}

test('account manifest maps an existing Mac contact and preserves local file ceilings',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);
 assert.equal(f.agent.accountAgentID,'contact');assert.equal(f.agent.accountManifest.mode,'workspace');
 assert.deepEqual(f.agent.capabilities.connections.map(x=>x.id),['workspace-files','research']);
 assert.deepEqual(f.agent.capabilities.connections[1].tools,['search']);
 assert.equal(f.store.data.capabilityLibrary.skills.find(x=>x.id==='skill').versions[0].instructions,f.manifest.skills[0].instructions);
 assert.equal(f.requests.some(x=>x.path==='agents'&&x.input.method==='POST'),false,'must not create a shadow cloud Agent');
});

test('a selected Skill read carries the trusted version/hash and revalidates live selection',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);
 const run={profile:structuredClone(f.agent),agentId:f.agent.id};
 const result=await f.capabilities.readSkill(f.store,1,run,{skillId:'skill',version:1,path:'references/method.txt'});
 assert.equal(result.text,'Synthetic resource');const sent=f.requests.findLast(item=>item.path.endsWith('/skills/read'));assert.equal(sent.input.body.id,'skill');assert.equal(sent.input.body.hash,'skill-hash');
 assert.deepEqual(sent.input.body.manifest,f.manifest);
 f.manifest.revision=2;await assert.rejects(f.capabilities.validate(f.store,1,run),/changed|permission/i);
});

test('late account responses and unregistered contacts cannot replace capability ownership',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);f.store.data.agentInstallationID='other';
 await assert.rejects(f.capabilities.prepare(f.store,1,f.agent),/registered|Mac|contact/i);
 assert.equal(f.agent.accountManifest,undefined);
 f.account.current=()=>false;await assert.rejects(f.capabilities.refresh(f.store,1),/account|workspace/i);
});

test('legacy and unsupported setup do not silently widen old grants',async()=>{
 const f=fixture();f.account.configuration.capabilities.unified_capabilities=false;
 await f.capabilities.refresh(f.store,1);assert.equal(f.requests.length,0);assert.deepEqual(f.agent.capabilities.connections[0].tools,['read']);
});

test('rendering built-in catalogs cannot invalidate the account-owned policy generation',async()=>{
 const f=fixture();const definition={name:'synthetic_note_tool',description:'Synthetic scoped metadata',inputSchema:{type:'object'}};
 f.manifest.connections[0]={id:'tormie-cards',name:'Tormie notes',kind:'cards',status:'connected',location:'account',generation:7,scope:'library',tools:[{...definition,schemaHash:'synthetic',requiresConfirmation:false}],autoApprovedTools:['synthetic_note_tool']};
 f.manifest.skills=[];await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);
 installCardConnection(f.store,[definition]);
 assert.equal(f.store.data.capabilityLibrary.connections.find(item=>item.id==='tormie-cards').generation,7,'catalog display must not masquerade as a policy update');
});

test('background connection refresh preserves grants assigned to the canonical Mac contact',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);
 const connections=new AccountConnections({account:f.account,publish:()=>{}});
 connections.project(f.store,{connections:[{id:'research',name:'Research',status:'connected',generation:2,tools:f.manifest.connections[0].tools,grants:[{agent_id:'contact',enabled:true,tools:['search'],auto_approved_tools:['search'],revision:1}]}]});
 assert.deepEqual(f.agent.capabilities.connections.find(row=>row.id==='research')?.tools,['search']);
});
test('conversation-only clears local executable selections as well as account selections',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);Object.assign(f.manifest,{mode:'none',connections:[],skills:[]});await f.capabilities.prepare(f.store,1,f.agent);
 assert.deepEqual(f.agent.capabilities,{connections:[],skills:[]});
});
test('host-local selection uses the existing Mac connection only within its independent local ceiling',()=>{
 const f=fixture(),tool={name:'lookup',schemaHash:'a'.repeat(64),inputSchema:{type:'object'}},local={id:'local-mcp',kind:'mcp',location:'local',status:'connected',generation:1,tools:[tool]};
 f.store.data.capabilityLibrary.connections.push(local);f.agent.capabilities.connections.push({id:local.id,tools:['lookup'],autoApprovedTools:[]});
 const manifest={...f.manifest,skills:[],connections:[{id:'host-local:opaque',kind:'host-local',location:'host',installation_id:'installation',localConnectionId:local.id,executionReady:true,tools:[tool],autoApprovedTools:[]}]};
 f.capabilities.project(f.store,f.agent,manifest);
 assert.deepEqual(f.agent.capabilities.connections.map(x=>x.id),['workspace-files','local-mcp']);assert.equal(f.store.data.capabilityLibrary.connections.find(x=>x.id===local.id),local);
 assert.equal(f.store.data.capabilityLibrary.connections.some(x=>x.id==='host-local:opaque'),false);
 f.agent.localCapabilityCeilings.find(x=>x.id===local.id).tools=[];assert.throws(()=>f.capabilities.project(f.store,f.agent,manifest),/local|Mac|permission/i);
});

for(const active of [true,false])test('schema rediscovery prunes the independent local ceiling even when active grants '+(active?'exist':'are conversation-only'),async()=>{
 const {replaceConnectionDiscovery}=await import('../capability-library.mjs');const f=fixture(),old={name:'lookup',description:'Synthetic lookup',schemaHash:'old-local-schema',inputSchema:{type:'object'}},row={id:'local-mcp',kind:'mcp',location:'local',status:'connected',generation:1,tools:[old]};
 f.store.data.capabilityLibrary.connections.push(row);f.agent.capabilities.connections.push({id:row.id,tools:['lookup'],autoApprovedTools:['lookup']});
 await f.capabilities.refresh(f.store,1);f.capabilities.project(f.store,f.agent,f.manifest);
 const ceiling=f.agent.localCapabilityCeilings.find(binding=>binding.id===row.id);
 if(!active)f.capabilities.project(f.store,f.agent,{...f.manifest,mode:'none',connections:[],skills:[]});
 replaceConnectionDiscovery(f.store,row.id,{tools:[{...old,schemaHash:'new-local-schema',inputSchema:{type:'object',properties:{changed:{type:'boolean'}}}}]});
 assert.deepEqual(ceiling.tools,[]);assert.deepEqual(ceiling.autoApprovedTools,[]);assert.deepEqual(ceiling.schemaHashes,{});
 f.capabilities.project(f.store,f.agent,f.manifest);const restored=f.agent.capabilities.connections.find(binding=>binding.id===row.id);assert.deepEqual(restored.tools,[]);assert.deepEqual(restored.autoApprovedTools,[]);
 const accountReviewed={...f.manifest,skills:[],connections:[{id:'host-local:opaque',location:'host',installation_id:'installation',localConnectionId:row.id,executionReady:true,tools:row.tools}]};
 assert.throws(()=>f.capabilities.project(f.store,f.agent,accountReviewed),/local|Mac|permission/);
});
test('initial local capture pins exact schemas and an old persisted ceiling cannot be upgraded by account projection',async()=>{
 const f=fixture(),tool={name:'lookup',schemaHash:'current',inputSchema:{type:'object'}},row={id:'local-mcp',kind:'mcp',location:'local',status:'connected',generation:1,tools:[tool]};f.store.data.capabilityLibrary.connections.push(row);f.agent.capabilities.connections.push({id:row.id,tools:['lookup'],autoApprovedTools:['lookup']});await f.capabilities.refresh(f.store,1);f.capabilities.project(f.store,f.agent,f.manifest);
 assert.deepEqual(f.agent.localCapabilityCeilings.find(binding=>binding.id===row.id).schemaHashes,{lookup:'current'});
 f.agent.localCapabilityCeilings.find(binding=>binding.id===row.id).schemaHashes={lookup:'earlier'};f.capabilities.project(f.store,f.agent,f.manifest);assert.deepEqual(f.agent.capabilities.connections.find(binding=>binding.id===row.id).tools,[]);
});
for(const requirement of ['host-local:opaque:with:colons','host-local:opaque:with:colons:lookup',{connectionId:'host-local:opaque:with:colons',tool:'lookup'},{connection_id:'host-local:opaque:with:colons',tools:['lookup']}])test('host-dependent portable Skill maps its account dependency without splitting opaque IDs: '+JSON.stringify(requirement),async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');const {agentAbilities,freezeCapabilities}=await import('../capability-library.mjs');const {CapabilityRuntime}=await import('../capability-runtime.mjs');
 const f=fixture();f.store.directory=mkdtempSync(join(tmpdir(),'tormie-host-skill-'));t.after(()=>rmSync(f.store.directory,{recursive:true,force:true}));
 const tool={name:'lookup',description:'Synthetic local lookup',schemaHash:'local-schema',inputSchema:{type:'object'}},row={id:'actual-local-binding',name:'Synthetic local service',kind:'mcp',location:'local',status:'connected',generation:1,tools:[tool]};f.store.data.capabilityLibrary.connections.push(row);f.agent.capabilities.connections.push({id:row.id,tools:['lookup'],autoApprovedTools:[]});
 f.manifest.connections=[{id:'host-local:opaque:with:colons',location:'host',installation_id:'installation',localConnectionId:row.id,executionReady:true,tools:[tool],autoApprovedTools:[]}];f.manifest.skills[0].requires=[requirement];
 await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);assert.deepEqual(f.store.data.capabilityLibrary.skills.find(skill=>skill.id==='skill').versions[0].requires,[row.id]);assert.equal(agentAbilities(f.store,f.agent).status,'ready');
 const profile=freezeCapabilities(f.store,f.agent),run={id:'run',threadId:'thread',agentId:f.agent.id,direct:true,status:'running',profile,toolRequests:[]};f.store.data.runs=[run];
 const listed=await f.capabilities.listSkills(f.store,1,run);assert.deepEqual(listed.skills[0].requires,[row.id]);
 assert.equal((await f.capabilities.readSkill(f.store,1,run,{skillId:'skill',version:1})).text,'Synthetic resource');
 const runtime=new CapabilityRuntime({current:()=>true,publish:()=>{},call:async(connection,input,_store,context)=>{assert.equal(connection.id,row.id);assert.equal(input.name,'lookup');assert.equal(context.reviewed,true);return {content:[{type:'text',text:'Actual synthetic local result'}]};}});t.after(()=>runtime.close());const token=runtime.register('thread',{store:f.store,epoch:1,profile});runtime.begin(run,f.store,1);const pending=runtime.invoke(token,{runId:'run',connectionId:row.id,name:'lookup',arguments:{},callId:'synthetic-call'});assert.equal(runtime.pending.size,1);runtime.decide(f.store,'run',run.toolRequests[0].id,true);assert.match((await pending).content[0].text,/Actual synthetic local result/);
});

test('reprojecting an already saved portable version repairs derived dependencies without changing its immutable hash',async()=>{
 const f=fixture();await f.capabilities.refresh(f.store,1);await f.capabilities.prepare(f.store,1,f.agent);const version=f.store.data.capabilityLibrary.skills.find(skill=>skill.id==='skill').versions[0];version.requires=['incorrect-legacy-derived-id'];const revision=f.agent.revision;await f.capabilities.prepare(f.store,1,f.agent);assert.deepEqual(version.requires,['research']);assert.equal(version.hash,'skill-hash');assert.ok(f.agent.revision>revision,'repairing runtime capability context must refresh the isolated adapter');
});
