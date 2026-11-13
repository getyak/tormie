import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshInvocationProfile} from '../invocation-profile.mjs';

test('next-send capability refresh preserves the same conversation, source and draft',()=>{
 const thread={id:'same',recordId:'original',recordVersion:3,agentRevision:1,runtimeGeneration:2,sessionFile:'old',replyDraft:{text:'Keep this draft',generation:2},profile:{instructions:'Pinned personal voice',model:'pinned-model',accountManifest:{revision:1}},messages:[{role:'user',text:'Synthetic earlier question'},{role:'assistant',text:'Synthetic previous answer'}]};
 const agent={revision:3,instructions:'Unrelated new personal voice',accountManifest:{revision:2},capabilities:{connections:[],skills:[]}};let invalidated=0;
 assert.equal(refreshInvocationProfile(thread,agent,{freeze:value=>value,invalidate:()=>invalidated++}),true);
 assert.equal(thread.id,'same');assert.equal(thread.recordVersion,3);assert.equal(thread.runtimeGeneration,2);assert.equal(thread.replyDraft.text,'Keep this draft');assert.equal(thread.profile.instructions,'Pinned personal voice');assert.equal(thread.profile.model,'pinned-model');assert.equal(thread.profile.accountManifest.revision,2);assert.equal(thread.sessionFile,null);assert.equal(invalidated,1);assert.equal(thread.capabilityHistory.length,2);
 assert.equal(refreshInvocationProfile(thread,agent,{freeze:()=>{throw Error('should not refreeze');}}),false);
});
