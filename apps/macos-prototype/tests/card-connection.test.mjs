import test from 'node:test';
import assert from 'node:assert/strict';
import * as bridge from '../card-connection.mjs';
const defs=[{name:'tormie_notes_search',description:'Find original cards',inputSchema:{type:'object'}},{name:'tormie_collection_save',description:'Save a derived topic',inputSchema:{type:'object'}}];
function fixture(){
 const requests=[];let current=true;
 const store={data:{agents:[{id:'pi',capabilities:{connections:[{id:'tormie-cards',tools:defs.map(x=>x.name),scope:'library'}]}}]}};
 const account={status:'signed_in',store,epoch:4,current:()=>current,signedInRequest:async(path,input)=>{requests.push({path,...input});return {result:{items:[],coverage:{semantic_available:false}}};}};
 const run={id:'run-one',agentId:'pi',recordId:'card-one',recordVersion:2,profile:{capabilitySnapshot:{connections:[{id:'tormie-cards',scope:'selected',tools:defs}]}}};
 const service=new bridge.CardConnection({account,definitions:defs});
 return {service,account,store,run,requests,stop(){current=false;},input:{name:'tormie_notes_search',arguments:{query:'synthetic'},isCurrent:()=>current}};
}
test('cards are a built-in catalog without granting any Agent',()=>{
 const store={data:{agents:[],capabilityLibrary:{skills:[],connections:[]}}};
 bridge.installCardConnection(store,defs);bridge.installCardConnection(store,defs);
 assert.equal(store.data.capabilityLibrary.connections.length,1);assert.equal(store.data.capabilityLibrary.connections[0].kind,'cards');
 assert.equal(store.data.capabilityLibrary.connections[0].tools.length,2);assert.equal(store.data.agents.length,0);
 assert.equal(store.data.capabilityLibrary.skills[0].id,'card-research');
});
test('broker intersects frozen scope with live grant, supplies scope itself and keeps login out of results',async()=>{
 const f=fixture();await f.service.call({},f.input,f.store,{run:f.run,epoch:4});
 const request=f.requests[0];assert.equal(request.path,'card-tools/call');
 assert.deepEqual(request.body.scope,{kind:'selected',refs:[{record_id:'card-one',version:2}]});
 assert.equal(request.body.name,'tormie_notes_search');assert.ok(!JSON.stringify(request).includes('token'));
});
test('library scope requires both grants and arguments cannot widen it',async()=>{
 const f=fixture();f.run.profile.capabilitySnapshot.connections[0].scope='library';
 await f.service.call({}, {...f.input,arguments:{scope:{kind:'library'}}},f.store,{run:f.run,epoch:4});
 assert.equal(f.requests[0].body.scope.kind,'library');
 f.store.data.agents[0].capabilities.connections[0].scope='selected';
 await f.service.call({},f.input,f.store,{run:f.run,epoch:4});assert.equal(f.requests[1].body.scope.kind,'selected');
});
test('a research turn narrows the existing library grant to the selected note versions',async()=>{
 const f=fixture(),refs=[{record_id:'searched-note',version:3}];
 Object.assign(f.run,{direct:true,researchRefs:refs});
 f.run.profile.capabilitySnapshot.connections[0].scope='library';
 await f.service.call({},f.input,f.store,{run:f.run,epoch:4});
 assert.deepEqual(f.requests[0].body.scope,{kind:'selected',refs});
});
test('expired or switched account never dispatches and revocation after request hides results',async()=>{
 const f=fixture();f.stop();await assert.rejects(f.service.call({},f.input,f.store,{run:f.run,epoch:4}),/changed|active/i);assert.equal(f.requests.length,0);
 const g=fixture();g.account.signedInRequest=async()=>{g.stop();return{result:{secret:'synthetic'}};};
 await assert.rejects(g.service.call({},g.input,g.store,{run:g.run,epoch:4}),/changed|active/i);
});
test('collection saves require both frozen and live derivative permission and an actual reviewed call',async()=>{
 const f=fixture();const input={...f.input,name:'tormie_collection_save',arguments:{reviewed:true}};
 await assert.rejects(f.service.call({},input,f.store,{run:f.run,epoch:4}),/collection|review/i);assert.equal(f.requests.length,0);
 for(const binding of [f.run.profile.capabilitySnapshot.connections[0],f.store.data.agents[0].capabilities.connections[0]])binding.allowCollectionSave=true;
 await assert.rejects(f.service.call({},input,f.store,{run:f.run,epoch:4}),/review/i);
 await f.service.call({},input,f.store,{run:f.run,epoch:4,reviewed:true,requestId:'approved-call'});
 assert.equal(f.requests[0].body.approved,true);assert.equal(f.requests[0].receipt,'card-tool:run-one:approved-call');
});

test('every Pi model turn revalidates exact evidence from earlier tool calls in that thread',async()=>{
 const f=fixture();f.store.data.runs=[{threadId:'thread',toolRequests:[{connectionId:'tormie-cards',status:'completed',arguments:{candidates:[{record_id:'omitted',version:2}]},result:{structuredContent:{data:{items:[{ref:{record_id:'related',version:3,source_hash:'hash'}}]}}}}]}];f.run.threadId='thread';
 f.account.signedInRequest=async(path,input)=>{f.requests.push({path,...input});return{valid:true};};
 await f.service.validateTurn(f.store,{run:f.run,epoch:4});
 assert.equal(f.requests[0].path,'card-tools/validate');assert.ok(f.requests[0].body.refs.some(x=>x.record_id==='omitted'));assert.ok(f.requests[0].body.refs.some(x=>x.record_id==='related'&&x.version===3));
 f.account.signedInRequest=async()=>{throw new Error('Original deleted');};
 await assert.rejects(f.service.validateTurn(f.store,{run:f.run,epoch:4}),/deleted/);
});
test('a failed provider context check aborts and supplies no stale transcript',async()=>{
 const {guardProviderContext}=await import('../pi-context-guard.mjs');let aborted=false;
 const result=await guardProviderContext({authorize:async()=>{throw new Error('Revoked');},abort:()=>{aborted=true;},messages:[{role:'tool',content:'synthetic old evidence'}]});
 assert.equal(aborted,true);assert.deepEqual(result.messages,[]);
});

test('an invalid failed call cannot poison later source revalidation',async()=>{
 const f=fixture();f.store.data.agents[0].capabilities.connections[0].tools.push('tormie_notes_read');f.run.threadId='thread';f.store.data.runs=[{threadId:'thread',toolRequests:[{connectionId:'tormie-cards',name:'tormie_notes_read',status:'blocked',arguments:{record_id:'model-guessed-invalid-id',version:1}}]}];
 f.account.signedInRequest=async(path,input)=>{assert.ok(!input.body.refs.some(x=>x.record_id==='model-guessed-invalid-id'));return{valid:true};};
 await f.service.validateTurn(f.store,{run:f.run,epoch:4});
});

test('a new card waits for its synced replacement before model dispatch',async()=>{
 const f=fixture();f.store.data.records=[{id:f.run.recordId,syncState:'pending'}];let waits=0;
 await f.service.waitForSource(f.store,{run:f.run,epoch:4,wait:async()=>{waits++;f.store.data.records=[{id:f.run.recordId,syncState:'synced'}];}});
 assert.equal(waits,1);
});

test('authorized library stats on older services return only count metadata; selected scope cannot fall back',async()=>{
 const f=fixture(),name='tormie_notes_stats';f.service.names.add(name);f.store.data.agents[0].capabilities.connections[0].tools.push(name);const binding=f.run.profile.capabilitySnapshot.connections[0];binding.tools.push({name});binding.scope='library';
 f.account.signedInRequest=async(path)=>{f.requests.push(path);if(path==='card-tools/call')throw Object.assign(Error('unsupported'),{status:400,code:'invalid_card_tool'});return {total:5028,records:[{text:'SYNTHETIC_PRIVATE_BODY'}],next_cursor:'next'};};
 const result=await f.service.call({}, {...f.input,name,arguments:{}},f.store,{run:f.run,epoch:4});assert.equal(result.structuredContent.data.count,5028);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_BODY/);assert.deepEqual(f.requests,['card-tools/call','records?limit=1']);
 binding.scope='selected';f.requests.length=0;await assert.rejects(f.service.call({}, {...f.input,name,arguments:{}},f.store,{run:f.run,epoch:4}));assert.deepEqual(f.requests,['card-tools/call']);
});
test('revoking stats while the unsupported response is pending prevents the metadata request',async()=>{
 const f=fixture(),name='tormie_notes_stats';f.service.names.add(name);const grant=f.store.data.agents[0].capabilities.connections[0];grant.tools.push(name);Object.assign(f.run.profile.capabilitySnapshot.connections[0],{scope:'library',tools:[{name}]});
 f.account.signedInRequest=async(path)=>{f.requests.push(path);grant.scope='selected';throw Object.assign(Error('unsupported'),{status:400,code:'invalid_card_tool'});};
 await assert.rejects(f.service.call({}, {...f.input,name,arguments:{}},f.store,{run:f.run,epoch:4}),/changed/);assert.deepEqual(f.requests,['card-tools/call']);
});
