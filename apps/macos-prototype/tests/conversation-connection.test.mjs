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
test('removing an earlier local source during a later account validation blocks the continuation',async()=>{
 const {store,account,invoke,run,runtime,token}=await fixture();
 await invoke('local-conversations',{conversation_id:'other'});
 account.signedInRequest=async()=>({result:{location:'account',messages:[{conversation_id:'shared',message_id:'id',message_hash:'hash',offset:0,truncated:false,text:'fixture'}]}});
 await invoke('account-conversations',{conversation_id:'shared'});
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 account.signedInRequest=async()=>{entered.resolve();await release.promise;return {valid:true};};
 const checking=runtime.validateContext(token,{runId:run.id});await entered.promise;
 store.data.records=store.data.records.filter(r=>r.id!=='r');release.resolve();
 await assert.rejects(checking);
});
test('one stale cloud anchor cannot hide independent local matches or erase an exact ineligible row',async()=>{
 const {store,account,bridge,run}=await fixture();
 const original=store.data.threads[0];const cloud={...original,id:'aaa',recordId:'cloud',messages:[{id:'old',role:'user',text:'LOCAL_ONLY_STALE'}]};
 store.data.threads.unshift(cloud);store.data.records.push({id:'cloud',text:original.originalText,version:1,cloud:true});
 const catalog=store.data.capabilityLibrary.connections.find(c=>c.id==='local-conversations');
 const search='tormie_conversations_search';
 store.data.agents[0].capabilities.connections.find(c=>c.id===catalog.id).tools.push(search);
 run.profile.capabilitySnapshot.connections.find(c=>c.id===catalog.id).tools.push(catalog.tools.find(t=>t.name===search));
 const call=async(name,args)=>(await bridge.call(catalog,{name,arguments:args},store,{run,epoch:1})).structuredContent.data;
 account.signedInRequest=async()=>{throw Object.assign(Error('deleted'),{status:404,code:'not_found'});};
 const page=await call(search,{query:'LOCAL_ONLY',limit:1});
 let matches=page.matches;if(page.next_cursor)matches=matches.concat((await call(search,{query:'LOCAL_ONLY',limit:1,cursor:page.next_cursor})).matches);
 assert.deepEqual(matches.map(m=>m.text),['LOCAL_ONLY_SYNTHETIC']);
 const exact={conversation_id:'aaa',message_id:'old'};
 assert.equal((await call('tormie_conversations_read',exact)).messages[0].evidence_state,'ineligible');
 account.signedInRequest=async()=>{throw Object.assign(Error('service unavailable'),{status:503});};
 await assert.rejects(()=>call('tormie_conversations_read',exact));
});
test('local exact Unicode ranges distinguish a final excerpt from whole input and refuse forged coordinates',async()=>{
 const {store,invoke}=await fixture();
 const {validateLocalReference}=await import('../local-conversation-reader.mjs');
 const m=store.data.threads[0].messages[0];m.id='unicode';m.text='🌍中end';
 const target={conversation_id:'other',message_id:m.id};
 const result=(await invoke('local-conversations',{...target,offset:2})).structuredContent.data.messages[0];
 assert.equal(result.text,'end');assert.equal(result.truncated,true);assert.equal(result.next_offset,null);
 assert.throws(()=>validateLocalReference(store,{...result,length:4}));
 await assert.rejects(()=>invoke('local-conversations',{...target,offset:6}),e=>e.code==='invalid_excerpt_range');
});
test('fresh-context answers use their own runtime generation without changing retained history',async()=>{
 const {store}=await fixture();
 const {readLocalConversationTool,validateLocalReference}=await import('../local-conversation-reader.mjs');
 const thread=store.data.threads[0];
 const legacy={id:'legacy-run',threadId:thread.id,status:'completed',text:'Retired account-history answer',toolRequests:[{status:'completed',connectionId:'account-conversations'}]};
 const fresh={id:'fresh-run',threadId:thread.id,runtimeGeneration:1,status:'completed',text:'Clean answer from a fresh context',toolRequests:[]};
 const later={id:'later-run',threadId:thread.id,runtimeGeneration:2,status:'completed',text:'Later protected answer',toolRequests:[{status:'completed',connectionId:'account-conversations'}]};
 thread.runtimeGeneration=2;thread.runtimeMessageStart=4;
 thread.messages=[
  {id:'legacy-question',role:'user',text:'Earlier question',runId:legacy.id},
  {id:'legacy-answer',role:'assistant',text:legacy.text,runId:legacy.id},
  {id:'fresh-question',role:'user',text:'Fresh question',runId:fresh.id},
  {id:'fresh-answer',role:'assistant',text:fresh.text,runId:fresh.id},
  {id:'later-question',role:'user',text:'Later question',runId:later.id},
  {id:'later-answer',role:'assistant',text:later.text,runId:later.id}
 ];
 store.data.runs.push(legacy,fresh,later);
 const preserved=structuredClone(store.data);
 const read=id=>readLocalConversationTool(store,'tormie_conversations_read',{conversation_id:thread.id,message_id:id}).messages[0];
 const answer=read('fresh-answer');
 assert.equal(answer.evidence_state,'eligible');assert.equal(answer.text,fresh.text);
 assert.doesNotThrow(()=>validateLocalReference(store,{...answer,length:Array.from(answer.text).length}));
 assert.equal(read('legacy-answer').evidence_state,'ineligible');
 assert.equal(read('later-answer').evidence_state,'ineligible');
 assert.deepEqual(store.data,preserved);
 fresh.toolRequests=[{status:'completed',connectionId:'account-conversations'}];
 assert.equal(read('fresh-answer').evidence_state,'ineligible','the target generation must still enforce its own evidence boundary');
});
test('after capability refresh an unrelated Send validates admitted receipts without requiring revoked old history',async()=>{
 const f=await fixture();await f.invoke('local-conversations',{conversation_id:'other'});
 const retained=structuredClone(f.run.toolRequests);f.agent.capabilities.connections=[];
 const next={id:'next',threadId:f.run.threadId,agentId:f.agent.id,status:'running',contextRunIds:['next'],profile:{capabilitySnapshot:{connections:[]}}};f.store.data.runs.push(next);
 await f.bridge.validateTurn(f.store,{run:next,epoch:1});assert.deepEqual(f.run.toolRequests,retained);
 next.contextRunIds.push(f.run.id);await assert.rejects(f.bridge.validateTurn(f.store,{run:next,epoch:1}));
});
