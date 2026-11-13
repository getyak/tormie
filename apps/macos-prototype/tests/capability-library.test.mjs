import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as library from '../capability-library.mjs';

function fixture(t) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-abilities-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const store={directory,data:{agents:[{id:'a',name:'Reader',revision:1,tools:['read','write'],skillPaths:[]},{id:'b',name:'Researcher',revision:1,tools:['read'],skillPaths:[]}],threads:[],runs:[]},require(collection,id){const value=this.data[collection].find(x=>x.id===id);if(!value)throw new Error('Not found');return value;}};
 library.initializeCapabilities(store);return store;
}

test('a shared Skill is versioned; enabling it for one Agent never changes another or an old run',t=>{
 const store=fixture(t);const skill=library.createSkill(store,{name:'Gentle reading',description:'A short plan',instructions:'Use twenty minutes.',requires:['workspace-files']});
 const before=structuredClone(store.data.agents[1]);
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[{id:skill.id,version:1,enabled:true}],connections:[{id:'workspace-files',tools:['read','write'],autoApprovedTools:[]}]});
 const frozen=library.freezeCapabilities(store,store.data.agents[0]);
 library.updateSkill(store,skill.id,{expectedVersion:1,name:skill.name,description:skill.description,instructions:'Use ten minutes.',requires:[]});
 assert.deepEqual(store.data.agents[1],before);assert.equal(library.agentAbilities(store,store.data.agents[0]).skills.find(x=>x.id===skill.id).version,1);
 assert.equal(library.agentAbilities(store,store.data.agents[0]).skills.find(x=>x.id===skill.id).latestVersion,2);
 assert.match(readFileSync(frozen.skillPaths.at(-1),'utf8'),/twenty minutes/);
 assert.equal(frozen.capabilitySnapshot.skills[0].version,1);
 assert.throws(()=>library.updateSkill(store,skill.id,{expectedVersion:1,name:'Stale',instructions:'stale'}),/changed|version/i);
});

test('a declared connection dependency is visible and blocks execution without granting tools',t=>{
 const store=fixture(t);const connection=library.createConnection(store,{name:'Research service',url:'https://example.com/mcp',location:'remote',authType:'none'});
 const skill=library.createSkill(store,{name:'Research',instructions:'Use the research service.',requires:[connection.id]});
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[{id:skill.id,version:1,enabled:true}],connections:[]});
 assert.equal(library.agentAbilities(store,store.data.agents[0]).status,'needs_setup');
 assert.throws(()=>library.freezeCapabilities(store,store.data.agents[0]),/Research service|connection/i);
 assert.deepEqual(store.data.agents[0].capabilities.connections,[]);
});

test('grants require discovered exact tools; autoapproval is a subset and stale revisions are rejected',t=>{
 const store=fixture(t);const c=library.createConnection(store,{name:'Tools',url:'https://example.com/mcp',location:'remote',authType:'none'});
 library.replaceConnectionDiscovery(store,c.id,{tools:[{name:'lookup',description:'Look up synthetic text',inputSchema:{type:'object'},schemaHash:'hash1'}],checkedAt:new Date().toISOString()});
 assert.throws(()=>library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[],connections:[{id:c.id,tools:['delete'],autoApprovedTools:[]}]}),/tool/i);
 assert.throws(()=>library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[],connections:[{id:c.id,tools:['lookup'],autoApprovedTools:['delete']}]}),/approval|tool/i);
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[],connections:[{id:c.id,tools:['lookup'],autoApprovedTools:[]}]});
 assert.throws(()=>library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[],connections:[]}),/changed|revision/i);
 assert.equal(library.publicLibrary(store).connections.find(x=>x.id===c.id).usedBy.length,1);
 library.disconnectConnection(store,c.id);assert.equal(library.publicLibrary(store).connections.find(x=>x.id===c.id).status,'disconnected');
});

test('rediscovered tool schema changes remove previous grants rather than silently preserving approval',t=>{
 const store=fixture(t);const c=library.createConnection(store,{name:'Tools',url:'https://example.com/mcp',location:'remote',authType:'none'});
 library.replaceConnectionDiscovery(store,c.id,{tools:[{name:'lookup',inputSchema:{type:'object'},schemaHash:'one'}]});
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[],connections:[{id:c.id,tools:['lookup'],autoApprovedTools:['lookup']}]});
 library.replaceConnectionDiscovery(store,c.id,{tools:[{name:'lookup',inputSchema:{type:'object',properties:{write:{type:'boolean'}}},schemaHash:'two'}]});
 assert.deepEqual(store.data.agents[0].capabilities.connections[0].tools,[]);
 assert.deepEqual(store.data.agents[0].capabilities.connections[0].autoApprovedTools,[]);
});

test('legacy selected Skill instructions migrate once and materialize immutable owned versions',t=>{
 const store=fixture(t);const path=join(store.directory,'legacy','SKILL.md');mkdirSync(join(store.directory,'legacy'));writeFileSync(path,'---\nname: legacy-help\ndescription: A selected legacy Skill\n---\n\nKeep a useful source.');
 store.data.agents[0].skillPaths=[path];delete store.data.agents[0].capabilities;
 library.initializeCapabilities(store);const abilities=library.agentAbilities(store,store.data.agents[0]);assert.equal(abilities.skills.length,1);
 const frozen=library.freezeCapabilities(store,store.data.agents[0]);writeFileSync(path,'Changed outside Tormie.');
 assert.match(readFileSync(frozen.skillPaths[0],'utf8'),/Keep a useful source/);
 const publicState=JSON.stringify(library.publicLibrary(store));assert.ok(!publicState.includes(path));assert.ok(!publicState.includes('sourcePath'));
 library.initializeCapabilities(store);assert.equal(library.agentAbilities(store,store.data.agents[0]).skills.length,1);
});

test('separate workspaces never share a library and a no-op save preserves profile evidence',t=>{
 const a=fixture(t),b=fixture(t);library.createSkill(a,{name:'Only A',instructions:'Synthetic A'});
 assert.ok(!library.publicLibrary(b).skills.some(x=>x.name==='Only A'));
 const agent=a.data.agents[0];const previous=agent.revision;
 library.setAgentCapabilities(a,'a',{expectedRevision:previous,...structuredClone(agent.capabilities)});assert.equal(agent.revision,previous);
 assert.throws(()=>library.createSkill(a,{name:'Blank',instructions:'  '}),/instructions/i);
});


test('catalog ordering does not invalidate a frozen conversation, but required grants and service changes do',t=>{
 const store=fixture(t),agent=store.data.agents[0];
 const c=library.createConnection(store,{name:'Reading',url:'https://example.com/mcp',location:'remote',authType:'none'});
 const tools=[{name:'hint',schemaHash:'one'},{name:'draft',schemaHash:'two'}];
 library.replaceConnectionDiscovery(store,c.id,{tools});
 const skill=library.createSkill(store,{name:'Reading',instructions:'Use a hint.',requires:[c.id]});
 library.setAgentCapabilities(store,'a',{expectedRevision:1,skills:[{id:skill.id,version:1,enabled:true}],connections:[{id:c.id,tools:['hint'],autoApprovedTools:[]}]});
 const profile=library.freezeCapabilities(store,agent),generation=c.generation;
 library.replaceConnectionDiscovery(store,c.id,{tools:[...tools].reverse()});assert.equal(c.generation,generation);
 assert.doesNotThrow(()=>library.validateFrozenCapabilities(store,profile,agent));
 library.updateSkill(store,skill.id,{expectedVersion:1,name:'Reading',instructions:'No longer needs the connection.',requires:[]});
 agent.capabilities.connections=[];assert.throws(()=>library.validateFrozenCapabilities(store,profile,agent),/required connection/i);
 agent.capabilities.connections=[{id:c.id,tools:['hint'],autoApprovedTools:[]}];
 library.disconnectConnection(store,c.id);assert.throws(()=>library.validateFrozenCapabilities(store,profile,agent),/connection changed/i);
 assert.throws(()=>library.validateFrozenCapabilities(store,{skillPaths:['/legacy/SKILL.md']},agent),/predates versioned Skills/i);
});

test('card scope is explicit, defaults to selected and collection saves always require a review',t=>{
 const store=fixture(t);
 store.data.capabilityLibrary.connections.push({id:'tormie-cards',kind:'cards',status:'connected',generation:1,tools:[{name:'tormie_notes_search'},{name:'tormie_collection_save'}]});
 const grant=(extra={})=>({expectedRevision:store.data.agents[0].revision,skills:[],connections:[{id:'tormie-cards',tools:['tormie_notes_search','tormie_collection_save'],autoApprovedTools:['tormie_notes_search'],...extra}]});
 library.setAgentCapabilities(store,'a',grant());assert.equal(store.data.agents[0].capabilities.connections[0].scope,'selected');
 library.setAgentCapabilities(store,'a',grant({scope:'library',allowCollectionSave:true}));
 const frozen=library.freezeCapabilities(store,store.data.agents[0]);assert.equal(frozen.capabilitySnapshot.connections[0].scope,'library');assert.equal(frozen.capabilitySnapshot.connections[0].allowCollectionSave,true);
 assert.throws(()=>library.setAgentCapabilities(store,'a',grant({scope:'all-accounts'})),/scope/i);
 assert.throws(()=>library.setAgentCapabilities(store,'a',grant({autoApprovedTools:['tormie_collection_save']})),/review|collection/i);
});

test('Codex and Claude accept selected exact service tools while native file access remains Pi-only',t=>{
 const store=fixture(t),agent=store.data.agents[0];agent.kind='codex';
 store.data.capabilityLibrary.connections.push({id:'tormie-cards',kind:'cards',status:'connected',generation:1,tools:[{name:'tormie_notes_read'},{name:'tormie_collection_save'},{name:'other_tool'}]});
 const set=connections=>library.setAgentCapabilities(store,'a',{expectedRevision:agent.revision,skills:[],connections});
 assert.doesNotThrow(()=>set([{id:'tormie-cards',tools:['tormie_notes_read'],autoApprovedTools:['tormie_notes_read']}]));
 assert.throws(()=>set([{id:'workspace-files',tools:['read'],autoApprovedTools:[]}]),/card|tools|Codex/i);
 assert.doesNotThrow(()=>set([{id:'tormie-cards',tools:['other_tool'],autoApprovedTools:[]}]));
 assert.throws(()=>set([{id:'tormie-cards',tools:['tormie_collection_save'],autoApprovedTools:['tormie_collection_save']}]),/review/i);
 agent.kind='claude';assert.doesNotThrow(()=>set([{id:'tormie-cards',tools:['tormie_notes_read'],autoApprovedTools:[]}]));
 assert.throws(()=>set([{id:'workspace-files',tools:['read'],autoApprovedTools:[]}]),/Pi|file|tools/i);
 assert.doesNotThrow(()=>set([]));
});

test('an independent local setter pins exact schemas and rejects stale reviewed hashes',t=>{
 const store=fixture(t),agent=store.data.agents[0],row=library.createConnection(store,{name:'Synthetic local service',url:'http://127.0.0.1:3999/mcp',location:'local',authType:'none'});library.replaceConnectionDiscovery(store,row.id,{tools:[{name:'lookup',schemaHash:'current',inputSchema:{type:'object'}}]});agent.localCapabilityCeilings=[];
 library.setAgentCapabilities(store,agent.id,{expectedRevision:agent.revision,skills:[],connections:[{id:row.id,tools:['lookup'],autoApprovedTools:['lookup']}]});
 assert.deepEqual(agent.capabilities.connections[0].schemaHashes,{lookup:'current'});assert.deepEqual(agent.localCapabilityCeilings[0].schemaHashes,{lookup:'current'});
 assert.throws(()=>library.setAgentCapabilities(store,agent.id,{expectedRevision:agent.revision,skills:[],connections:[{id:row.id,tools:['lookup'],autoApprovedTools:['lookup'],schemaHashes:{lookup:'old'}}]}),/schema|changed|review/i);
});
