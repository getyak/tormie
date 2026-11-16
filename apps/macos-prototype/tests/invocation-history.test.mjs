import test from 'node:test';
import assert from 'node:assert/strict';
import {admissibleInvocationMessages,refreshInvocationProfile} from '../invocation-profile.mjs';

test('revoking connection setup fences its evidence and derived prose without changing visible messages',()=>{
 const old={connectionManagement:true,accountManifest:{revision:1}},current={...old,connectionManagement:false};
 const messages=[{role:'user',text:'Connect a service'},{role:'assistant',text:'Setup metadata',runId:'setup'},{role:'assistant',text:'Derived setup answer',runId:'later'}];
 const runs=[{id:'setup',profile:old,toolRequests:[{}]},{id:'later',profile:old}];
 assert.deepEqual(admissibleInvocationMessages({messages},current,{runs}).map(message=>message.text),['Connect a service']);
 assert.equal(messages.length,3);
});

test('capability refresh never restores messages before Fresh context',()=>{
 const thread={profile:{accountManifest:{revision:1}},runtimeMessageStart:2,messages:[{role:'user',text:'Discarded private question'},{role:'assistant',text:'Discarded answer'},{role:'user',text:'Current question'}]};
 refreshInvocationProfile(thread,{revision:2,accountManifest:{revision:2},capabilities:{}},{freeze:x=>x});
 assert.deepEqual(thread.capabilityHistory,[{role:'user',text:'Current question'}]);
});
test('revoked tool or Skill evidence and its later assistant derivatives are withheld from replay',()=>{
 const old={accountManifest:{revision:1,skills:[{id:'skill',hash:'old'}]}},current={accountManifest:{revision:2,skills:[]}};
 const messages=[{role:'user',text:'Keep question',runId:'a'},{role:'assistant',text:'External evidence',runId:'a'},{role:'user',text:'Follow up',runId:'b'},{role:'assistant',text:'Derived answer',runId:'b'}];
 for(const receipt of [{toolRequests:[{status:'completed'}]},{skillReads:[{id:'skill',hash:'old'}]},{activity:[{toolName:'read'}]},{activity:[{label:'Reading context',detail:'synthetic.txt'}]}]){
  const runs=[{id:'a',profile:old,...receipt},{id:'b',profile:old}];
  assert.deepEqual(admissibleInvocationMessages({messages},current,{runs}).map(x=>x.text),['Keep question','Follow up']);
  assert.equal(messages.length,4,'visible history remains intact');
 }
});
test('unchanged authority retains bounded same-context history',()=>{
 const profile={accountManifest:{revision:1}},messages=[{role:'assistant',text:'Checked answer',runId:'a'}];
 assert.deepEqual(admissibleInvocationMessages({messages},profile,{runs:[{id:'a',profile,toolRequests:[{}]}]}),messages);
});
test('receipt validation follows only replayed assistant evidence and the current run after a refresh',async()=>{
 const {admittedEvidenceRuns}=await import('../invocation-profile.mjs');
 const runs=[{id:'old',threadId:'thread',runtimeGeneration:0},{id:'ordinary',threadId:'thread',runtimeGeneration:0},{id:'new',threadId:'thread',runtimeGeneration:0,contextRunIds:['ordinary','new']}];
 assert.deepEqual(admittedEvidenceRuns({data:{runs}},runs[2]).map(run=>run.id),['ordinary','new']);
});
test('a clean post-revocation run restores its own safe reply on the next Send',()=>{
 const old={accountManifest:{revision:1}},current={accountManifest:{revision:2}};
 const messages=[{role:'assistant',text:'Revoked external evidence',runId:'old'},{role:'user',text:'Pick a color',runId:'fresh'},{role:'assistant',text:'Blue',runId:'fresh'}];
 const runs=[{id:'old',profile:old,toolRequests:[{}]},{id:'fresh',profile:current,contextRunIds:['fresh']}];
 assert.deepEqual(admissibleInvocationMessages({messages},current,{runs}).map(x=>x.text),['Pick a color','Blue']);
 runs[1].contextRunIds.push('old');assert.deepEqual(admissibleInvocationMessages({messages},current,{runs}).map(x=>x.text),['Pick a color']);
});
