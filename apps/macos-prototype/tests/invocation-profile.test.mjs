import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshInvocationProfile,reusableInvocationProfile} from '../invocation-profile.mjs';
import {connectionManagementConnection} from '../connection-management.mjs';

for(const legacy of [false,true])test(`next Send upgrades an existing ${legacy?'legacy':'account-manifest'} conversation with verified connection setup`,()=>{
 const selection=legacy?{capabilitySnapshot:{connections:[],skills:[]}}:{accountManifest:{agent_id:'same-agent',mode:'custom',revision:1}};
 const previous={kind:'pi',instructions:'Pinned voice',...selection,capabilities:{connections:[],skills:[]}};
 const thread={profile:previous,agentRevision:1,sessionId:'old-session',messages:[],replyDraft:{text:'Keep'}};
 const agent={...structuredClone(previous),revision:1,accountAgentID:'same-agent',connectionManagement:true};
 let invalidations=0;const freeze=value=>({...value,capabilitySnapshot:structuredClone(value.capabilities)});
 assert.equal(refreshInvocationProfile(thread,agent,{freeze,invalidate:()=>invalidations++}),true);
 assert.equal(connectionManagementConnection(thread.profile).tools.length,4);
 assert.equal(thread.profile.instructions,'Pinned voice');assert.equal(thread.replyDraft.text,'Keep');assert.equal(thread.sessionId,null);assert.equal(invalidations,1);
 assert.equal(refreshInvocationProfile(thread,agent,{freeze:legacy?freeze:()=>assert.fail('unchanged account authority must not refreeze'),invalidate:()=>invalidations++}),false);assert.equal(invalidations,1);
 agent.connectionManagement=false;
 assert.equal(refreshInvocationProfile(thread,agent,{freeze,invalidate:()=>invalidations++}),true);
 assert.equal(connectionManagementConnection(thread.profile),null);assert.equal(invalidations,2);
});

test('connection setup refresh cannot grant tools for disabled or non-boolean authority',()=>{
 for(const connectionManagement of [undefined,false,'true']){
  const profile={accountManifest:{mode:'custom',revision:1},capabilities:{connections:[]}};
  const thread={profile,messages:[]};
  refreshInvocationProfile(thread,{...profile,connectionManagement},{freeze:value=>value});
  assert.equal(connectionManagementConnection(thread.profile),null);
 }
 const profile={connectionManagement:true,accountManifest:{mode:'custom',revision:1},capabilities:{connections:[]}};
 const thread={profile,messages:[]};
 assert.equal(refreshInvocationProfile(thread,{...profile,accountManifest:{mode:'none',revision:2}},{freeze:value=>value}),true);
 assert.equal(thread.profile.connectionManagement,false);assert.equal(connectionManagementConnection(thread.profile),null);
});

test('next-send capability refresh preserves the same conversation, source and draft',()=>{
 const thread={id:'same',recordId:'original',recordVersion:3,agentRevision:1,runtimeGeneration:2,sessionFile:'old',replyDraft:{text:'Keep this draft',generation:2},profile:{instructions:'Pinned personal voice',model:'pinned-model',accountManifest:{revision:1}},messages:[{role:'user',text:'Synthetic earlier question'},{role:'assistant',text:'Synthetic previous answer'}]};
 const agent={revision:3,instructions:'Unrelated new personal voice',accountManifest:{revision:2},capabilities:{connections:[],skills:[]}};let invalidated=0;
 assert.equal(refreshInvocationProfile(thread,agent,{freeze:value=>value,invalidate:()=>invalidated++}),true);
 assert.equal(thread.id,'same');assert.equal(thread.recordVersion,3);assert.equal(thread.runtimeGeneration,2);assert.equal(thread.replyDraft.text,'Keep this draft');assert.equal(thread.profile.instructions,'Pinned personal voice');assert.equal(thread.profile.model,'pinned-model');assert.equal(thread.profile.accountManifest.revision,2);assert.equal(thread.sessionFile,null);assert.equal(invalidated,1);assert.equal(thread.capabilityHistory.length,2);
 assert.equal(refreshInvocationProfile(thread,agent,{freeze:()=>{throw Error('should not refreeze');}}),false);
});

test('legacy local grants refresh in place, including file tools, and fence revoked evidence',()=>{
 const old={skills:[],connections:[{id:'workspace-files',tools:['read','write']}]};
 const thread={id:'same',agentRevision:1,profile:{kind:'pi',model:'pinned',instructions:'Pinned voice',tools:['read','write'],capabilities:old,capabilitySnapshot:old},sessionId:'old-session',replyDraft:{text:'Keep'},messages:[{role:'user',text:'Earlier'},{role:'assistant',runId:'old',text:'Old tool evidence'}]};
 const agent={kind:'pi',revision:2,model:'pinned',instructions:'Pinned voice',capabilities:{skills:[],connections:[{id:'workspace-files',tools:['read']},{id:'tormie-cards',scope:'library',tools:['tormie_notes_stats']}]}};
 assert.equal(reusableInvocationProfile(thread,agent),true);let invalidations=0;
 const freeze=value=>({...value,capabilitySnapshot:structuredClone(value.capabilities)});
 assert.equal(refreshInvocationProfile(thread,agent,{freeze,invalidate:()=>invalidations++,runs:[{id:'old',profile:thread.profile,toolRequests:[{}]}]}),true);
 assert.deepEqual(thread.profile.tools,['read']);assert.equal(thread.profile.model,'pinned');assert.equal(thread.replyDraft.text,'Keep');assert.equal(thread.messages.length,2);assert.deepEqual(thread.capabilityHistory,[{role:'user',text:'Earlier'}]);assert.equal(thread.sessionId,null);assert.equal(invalidations,1);
 assert.equal(refreshInvocationProfile(thread,agent,{freeze,invalidate:()=>invalidations++}),false);assert.equal(invalidations,1);
 assert.equal(reusableInvocationProfile(thread,{...agent,revision:3,instructions:'Changed voice'}),false);
 assert.equal(reusableInvocationProfile(thread,{...agent,revision:3,name:'Renamed Agent'}),false);
});

test('a queued CLI turn receives only earlier history, excluding itself and later queued words',async()=>{
 const {admissibleInvocationMessages}=await import('../invocation-profile.mjs');
 const thread={messages:[{role:'user',runId:'a',text:'First'},{role:'assistant',runId:'a',text:'First answer'},{role:'user',runId:'b',text:'Current'},{role:'assistant',runId:'b',text:''},{role:'user',runId:'c',text:'Future'}]};
 assert.deepEqual(admissibleInvocationMessages(thread,{}, {beforeRunId:'b'}).map(m=>m.text),['First','First answer']);
});


test('a cancelled queued message stays visible but never enters later CLI replay',async()=>{
 const {admissibleInvocationMessages}=await import('../invocation-profile.mjs');
 const messages=[{role:'user',runId:'a',text:'Earlier'},{role:'assistant',runId:'a',text:'Answer'},{role:'user',runId:'b',text:'Cancelled secret instruction'},{role:'assistant',runId:'b',text:''},{role:'user',runId:'c',text:'Current'}];
 const runs=[{id:'b',status:'cancelled',cancelledBeforeDispatch:true}];
 assert.deepEqual(admissibleInvocationMessages({messages},{},{runs,beforeRunId:'c'}).map(m=>m.text),['Earlier','Answer']);
 assert.equal(messages.length,5,'visible human history is preserved');
});
