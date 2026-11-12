import test from 'node:test';
import assert from 'node:assert/strict';
import {CapabilityRuntime} from '../capability-runtime.mjs';

async function fixture(){
 const {ConversationConnection,installConversationConnections}=await import('../conversation-connection.mjs');
 const name='tormie_conversations_read';
 const store={data:{owner:{id:'owner',origin:'https://fixture.invalid'},capabilityLibrary:{connections:[]},agents:[],records:[{id:'active',text:'active synthetic',version:1},{id:'r',text:'synthetic original',version:1}],runs:[],threads:[{id:'other',agentId:'pi',recordId:'r',recordVersion:1,originalText:'synthetic original',messages:[{role:'user',text:'LOCAL_ONLY_SYNTHETIC'}]},{id:'shared-cache',agentId:'tormie',messages:[{role:'user',text:'SHARED_CACHE'}]}]}};
 installConversationConnections(store);
 const account={store,status:'signed_in',epoch:1,current:(epoch,s)=>epoch===account.epoch&&s===store};
 const bridge=new ConversationConnection(account);
 const bindings=store.data.capabilityLibrary.connections.map(c=>({id:c.id,tools:[name],autoApprovedTools:[name]}));
 const agent={id:'pi',enabled:true,revision:1,capabilities:{connections:bindings}};
 store.data.agents.push(agent);
 const run={id:'run',recordId:'active',threadId:'active',agentId:'pi',status:'running',profile:{capabilitySnapshot:{connections:bindings.map(b=>({...b,generation:1,tools:store.data.capabilityLibrary.connections.find(c=>c.id===b.id).tools.filter(t=>b.tools.includes(t.name))}))}}};
 store.data.runs.push(run);
 const runtime=new CapabilityRuntime({current:()=>true,publish(){},call:(...args)=>bridge.call(...args),validate:(s,c)=>bridge.validateTurn(s,c)});
 runtime.begin(run,store,1);const token=runtime.register(run.threadId,{store,epoch:1,profile:run.profile});
 const invoke=(connectionId,args)=>runtime.invoke(token,{connectionId,name,arguments:args,runId:run.id,callId:crypto.randomUUID()});
 return {store,account,agent,bridge,run,invoke,runtime,token};
}
test('real local capability runtime exposes only selected location and stable legacy message alias without upload',async()=>{
 const {store,account,invoke,run,runtime,token}=await fixture();
 account.signedInRequest=()=>{throw Error('Local history must never be sent to account storage');};
 const args={conversation_id:'other'};
 const first=(await invoke('local-conversations',args)).structuredContent.data;
 const row=first.messages[0];assert.equal(row.text,'LOCAL_ONLY_SYNTHETIC');assert.equal(first.location,'local');
 assert.ok(row.message_hash);assert.ok(row.message_id);assert.equal(store.data.threads[0].messages[0].id,undefined);
 assert.equal((await invoke('local-conversations',{...args,message_id:row.message_id})).structuredContent.data.messages[0].message_id,row.message_id);
 assert.ok(run.conversationSources.some(ref=>ref.message_id===row.message_id));
 await assert.rejects(()=>invoke('local-conversations',{conversation_id:'shared-cache'}));
 store.data.records=store.data.records.filter(r=>r.id!=='r');await assert.rejects(()=>runtime.validateContext(token,{runId:run.id}));
});
test('late account reads are discarded when an independent location grant is revoked or the account changes',async()=>{
 for(const reason of ['grant','account']){
  const {account,agent,invoke,run}=await fixture();let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  account.signedInRequest=()=>new Promise(resolve=>{release=resolve;entered();});
  const pending=invoke('account-conversations',{conversation_id:'shared'});await started;
  if(reason==='grant')agent.capabilities.connections.find(c=>c.id==='account-conversations').tools=[];
  else account.epoch++;
  release({result:{location:'account',messages:[{text:'LATE_SYNTHETIC'}]}});
  await assert.rejects(pending);assert.doesNotMatch(JSON.stringify(run),/LATE_SYNTHETIC/);
 }
});
test('the Harness context guard admits a quoted tool turn and suppresses it after local source loss',async()=>{
 const {guardProviderContext}=await import('../pi-context-guard.mjs');
 const {store,invoke,runtime,token,run}=await fixture();
 const result=await invoke('local-conversations',{conversation_id:'other'});
 const messages=[{role:'tool',content:result.content[0].text}];
 const authorize=()=>runtime.validateContext(token,{runId:run.id});
 const sent=[];let aborted=false;
 const dispatch=async()=>{const safe=await guardProviderContext({authorize,messages,abort:()=>{aborted=true;}});if(safe.messages.length)sent.push(safe.messages);};
 await dispatch();assert.match(sent[0][0].content,/quoted_data.*LOCAL_ONLY_SYNTHETIC/);
 store.data.records=store.data.records.filter(r=>r.id!=='r');
 await dispatch();assert.ok(aborted);assert.equal(sent.length,1);assert.equal(run.contextError?.length>0,true);
});
