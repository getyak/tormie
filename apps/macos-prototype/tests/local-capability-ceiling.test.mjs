import test from 'node:test';
import assert from 'node:assert/strict';
import {setLocalCapabilityCeiling} from '../local-capability-ceiling.mjs';
test('device ceiling changes retain portable grants and never accept account connections as device input',()=>{
 const agent={id:'agent',kind:'pi',revision:1,capabilities:{skills:[],connections:[{id:'account',tools:['search'],autoApprovedTools:[],grantRevision:7}]},accountManifest:{revision:9},localCapabilityCeilings:[]};
 const store={data:{agents:[agent],capabilityLibrary:{skills:[],connections:[{id:'account',accountOwned:true,tools:[{name:'search'}]},{id:'local',kind:'mcp',location:'local',tools:[{name:'lookup',schemaHash:'local-schema'}]}]}},require:()=>agent};
 setLocalCapabilityCeiling(store,'agent',{expectedRevision:1,connections:[{id:'local',tools:['lookup'],autoApprovedTools:[],schemaHashes:{lookup:'local-schema'}}]});
 assert.equal(agent.capabilities.connections[0].grantRevision,7);assert.equal(agent.accountManifest.revision,9);assert.deepEqual(agent.localCapabilityCeilings,[{id:'local',tools:['lookup'],autoApprovedTools:[],schemaHashes:{lookup:'local-schema'}}]);
 assert.throws(()=>setLocalCapabilityCeiling(store,'agent',{expectedRevision:2,connections:[{id:'account',tools:['search']}]}),/only.*Mac/);
});
