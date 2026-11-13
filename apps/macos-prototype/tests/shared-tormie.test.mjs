import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SharedTormie } from '../shared-tormie.mjs';
import { LocalStore } from '../local-store.mjs';
import { sourceCitationInstructions } from '../pi-environment.mjs';

const currentRequest=text=>text.split('The person’s current request (separate from source snapshots and host guidance):\n').at(-1);

function fixture() {
 const store={data:{agents:[{id:'pi',kind:'pi',capabilities:{skills:[],connections:[]}}],records:[],runs:[],threads:[]},save(){}};
 const calls=[];let epoch=1;const conversation=randomUUID(),remoteID=randomUUID();
 const account={epoch:1,status:'signed_in',configurationLoading:false,configuration:{capabilities:{shared_agent_conversation:true,conversation_context_management:true}},store,current:(value,owner)=>value===epoch&&owner===store,async signedInRequest(path,input={}){
  calls.push({path,...structuredClone(input)});
  if(path==='agents/tormie/space')return {space:{version:4,profile:{name:'Tormie',tagline:'A familiar thinking companion.'},skills:[{id:'s',name:'Read gently',enabled:true,instructions:'not projected'}],memory:[],links:[],soul:'private setting'},runtime:{configured:true,provider:'fixture',model:'synthetic'}};
  if(path==='agents/tormie')return {agent:{id:'tormie',name:'Tormie'}};
  if(path==='agents/tormie/conversation')return {conversation:{id:conversation}};
  if(path==='conversations')return {conversation:{id:conversation}};
  if(path.startsWith('conversations/card-context?'))return {latest_space_version:4,context:null,conversation:null};
  if(path==='conversations/'+conversation+'/context')return {context:{revision:2}};
  if(path==='messages')return {conversation:{id:conversation},message:{id:input.body.id,conversation_id:conversation,sources:input.body.sources},run:{id:remoteID,agent_id:'tormie',conversation_id:conversation,status:'pending',space_version:4}};
  if(path==='runs/'+remoteID+'/cancel')return {run:{id:remoteID,agent_id:'tormie',conversation_id:conversation,status:'cancelled',partial_text:''}};
  if(path==='runs/'+remoteID)return {run:{id:remoteID,agent_id:'tormie',conversation_id:conversation,status:'complete',partial_text:'A synthetic reply.',space_version:4}};
  throw new Error('Unexpected fixture route '+path);
 }};
 const bridge=new SharedTormie({account,publish(){},pollMs:1,timeoutMs:3000});
 return {bridge,store,account,calls,conversation,remoteID,leave(){epoch++;account.epoch=epoch;account.status='signed_out';}};
}
function runFixture(f) {
 const record={id:randomUUID(),version:2,text:'Synthetic original. Keep it exact.',cloud:true,syncState:'synced'};f.store.data.records.push(record);
 const thread={id:randomUUID(),recordId:record.id,recordVersion:2,originalText:record.text,messages:[]};f.store.data.threads.push(thread);
 const run={id:randomUUID(),recordId:record.id,recordVersion:2,threadId:thread.id,profile:{id:'tormie',kind:'tormie'},status:'queued',activity:[],artifacts:[],text:'',followup:null,intent:'human',requestText:'Help me think about this note.'};
 thread.messages.push({role:'assistant',runId:run.id,text:''});f.store.data.runs.push(run);return {run,thread,record};
}
test('account discovery adds one built-in contact without importing private settings or changing Pi',async()=>{
 const f=fixture(),before=structuredClone(f.store.data.agents[0]);await f.bridge.refresh(f.store,1);await f.bridge.refresh(f.store,1,{force:true});
 assert.equal(f.store.data.agents.length,2);assert.deepEqual(f.store.data.agents.find(x=>x.id==='pi'),before);
 const agent=f.store.data.agents.find(x=>x.kind==='tormie');assert.equal(agent.id,'tormie');assert.equal(agent.accountSetup.version,4);assert.equal(agent.accountSetup.skills[0].name,'Read gently');
 assert.ok(!JSON.stringify(agent).includes('private setting'));assert.ok(!JSON.stringify(agent).includes('not projected'));
 assert.equal(f.calls.filter(x=>x.path==='messages').length,0);
});
test('an explicit cloud request keeps exact source/version and stable payload while follow-ups reuse its account conversation',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);await f.bridge.execute(run,f.store,1);
 const message=f.calls.find(x=>x.path==='messages');assert.equal(currentRequest(message.body.text),'Help me think about this note.');assert.ok(message.body.text.includes(sourceCitationInstructions));assert.deepEqual(message.body.sources,[{record_id:record.id,version:2,quote:record.text,purpose:'reference'}]);assert.equal(message.body.agent_id,'tormie');assert.equal(message.receipt,'mac-tormie-message-'+run.id);
 assert.equal(run.status,'completed');assert.equal(run.text,'A synthetic reply.');assert.equal(run.accountSpaceVersion,4);assert.equal(thread.messages[0].text,run.text);assert.equal(record.text,'Synthetic original. Keep it exact.');
 const second={...run,id:randomUUID(),status:'queued',remoteRunId:null,remoteRequest:null,followup:'A smaller first step?',activity:[],text:''};thread.messages.push({role:'assistant',runId:second.id,text:''});await f.bridge.execute(second,f.store,1);
 assert.equal(f.calls.filter(x=>x.path==='agents/tormie/conversation').length,0);assert.equal(f.calls.filter(x=>x.path==='messages').at(-1).body.conversation_id,f.conversation);
});
test('a late discovery cannot add a contact to a departed account',async()=>{
 const f=fixture();let finish;f.account.signedInRequest=()=>new Promise(resolve=>{finish=resolve;});const pending=f.bridge.refresh(f.store,1);f.leave();finish({agent:{id:'tormie'}});await pending;assert.equal(f.store.data.agents.length,1);
});

test('Tormie receives the frozen preferred reply language while exact references and authored requests stay unchanged',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);
 run.replyLanguage='zh-Hans';f.store.data.preferences={replyLanguage:'en'};
 await f.bridge.execute(run,f.store,1);const request=f.calls.find(x=>x.path==='messages').body;
 assert.match(request.text,/Simplified Chinese/);assert.match(request.text,/Help me think about this note/);
 assert.equal(run.requestText,'Help me think about this note.');assert.equal(request.sources[0].quote,record.text);assert.equal(request.sources[0].version,2);assert.equal(thread.originalText,record.text);
});
test('an unacknowledged cloud message is not silently retried and cancellation targets only the admitted run',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const request=f.account.signedInRequest.bind(f.account);f.account.signedInRequest=async(path,input)=>{if(path==='messages'){f.calls.push({path,...input});throw new Error('lost acknowledgement');}return request(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1),/not confirmed|uncertain/i);assert.equal(f.calls.filter(x=>x.path==='messages').length,1);assert.ok(run.remoteRequest.id);assert.equal(run.remoteRunId,undefined);
 f.account.signedInRequest=request;run.remoteRunId=f.remoteID;run.remoteConversationId=f.conversation;await f.bridge.cancel(run,f.store,1);assert.equal(run.status,'cancelled');assert.equal(f.calls.at(-1).path,'runs/'+f.remoteID+'/cancel');
});

test('a new capture proceeds when synchronization replaces its pending cache object',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,record}=runFixture(f);record.syncState='pending';let waits=0;
 f.bridge.wait=async()=>{waits++;if(waits===1)f.store.data.records=[{...record,syncState:'synced'}];else if(!f.calls.some(x=>x.path==='messages'))throw new Error('Still waiting on the replaced pending record');};
 await f.bridge.execute(run,f.store,1);assert.equal(run.status,'completed');assert.equal(f.calls.filter(x=>x.path==='messages').length,1);assert.equal(record.syncState,'pending');
});

test('Stop during admission accepts an already-completed authoritative cancellation receipt',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);let resolveAdmission,posted;
 const reached=new Promise(resolve=>{posted=resolve;});
 f.account.signedInRequest=async(path,input,epoch)=>{if(path==='messages'){const response=await original(path,input,epoch);posted();return new Promise(resolve=>{resolveAdmission=()=>resolve(response);});}if(path.endsWith('/cancel'))return {run:{id:f.remoteID,agent_id:'tormie',conversation_id:f.conversation,status:'complete',partial_text:'Finished just before Stop.',space_version:4,memory_sources:[]}};return original(path,input,epoch);};
 const running=f.bridge.execute(run,f.store,1);await reached;await f.bridge.cancel(run,f.store,1);resolveAdmission();await running;
 assert.equal(run.status,'completed');assert.equal(run.text,'Finished just before Stop.');assert.ok(run.finishedAt);assert.equal(thread.messages[0].text,run.text);
});
test('account Memory evidence remains distinct from the user-selected card source',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);const ref={record_id:randomUUID(),version:3,quote:'An explicitly saved synthetic Memory source.',source_hash:'synthetic-hash'};
 f.account.signedInRequest=async(path,input,epoch)=>{const result=await original(path,input,epoch);if(path==='runs/'+f.remoteID)result.run.memory_sources=[ref];return result;};
 await f.bridge.execute(run,f.store,1);assert.deepEqual(run.memorySources,[ref]);assert.equal(run.remoteRequest.sources.length,1);assert.notEqual(run.remoteRequest.sources[0].record_id,ref.record_id);
});

test('account card grants remain separate and a tool approval is forwarded with its exact remote identity',async()=>{
 const f=fixture();const request=f.account.signedInRequest.bind(f.account);
 f.account.signedInRequest=async(path,input,epoch)=>{
  if(path==='agents/tormie/card-tools')return {grant:{enabled:true,generation:2,tools:['tormie_notes_search'],scope:{kind:'selected',refs:[]},allow_collection_save:false}};
  if(path.includes('/tools/')){f.calls.push({path,...input});return {run:{id:f.remoteID,agent_id:'tormie',conversation_id:f.conversation,status:'pending'}};}
  return request(path,input,epoch);
 };
 await f.bridge.refresh(f.store,1);const agent=f.store.data.agents.find(x=>x.id==='tormie');assert.equal(agent.accountCardGrant.generation,2);assert.equal(agent.capabilities.connections[0].scope,'selected');
 const {run}=runFixture(f);await f.bridge.execute(run,f.store,1);assert.equal(f.calls.find(x=>x.path==='messages').chatTools,true);
 const toolRequest={id:randomUUID(),tool:'tormie_collection_save',service:'Tormie cards',status:'awaiting_approval',arguments:{title:'Synthetic'}};
 f.bridge.applyReply({partial_text:'',tool_requests:[toolRequest]},run,f.store);assert.equal(run.toolRequests[0].name,'tormie_collection_save');
 run.status='awaiting_approval';await f.bridge.decide(run,f.store,1,toolRequest.id,true);
 assert.equal(f.calls.at(-1).path,'runs/'+f.remoteID+'/tools/'+toolRequest.id+'/decision');assert.deepEqual(f.calls.at(-1).body,{approved:true});
 const confirmation={type:'email_send',review_digest:'d'.repeat(64)},send={...toolRequest,id:randomUUID(),tool:'gmail_send_message',review_digest:confirmation.review_digest,review:{type:'email',from:'sender@example.test'}};
 f.bridge.applyReply({partial_text:'',tool_requests:[send]},run,f.store);run.status='awaiting_approval';
 assert.equal(run.toolRequests[0].reviewDigest,confirmation.review_digest);
 await f.bridge.decide(run,f.store,1,send.id,true,confirmation);assert.deepEqual(f.calls.at(-1).body,{approved:true,confirmation});
});


test('direct Tormie messages use their own account conversation with no fabricated source note',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);f.store.data.records=[];thread.direct=true;thread.recordId=null;thread.recordVersion=null;delete thread.originalText;run.direct=true;run.recordId=null;run.recordVersion=null;run.followup='A direct synthetic question.';
 await f.bridge.execute(run,f.store,1);
 assert.equal(run.status,'completed');assert.deepEqual(f.calls.find(x=>x.path==='messages').body.sources,[]);assert.equal(currentRequest(f.calls.find(x=>x.path==='messages').body.text),'A direct synthetic question.');assert.ok(f.calls.find(x=>x.path==='messages').body.text.includes(sourceCitationInstructions));assert.equal(f.calls.filter(x=>x.path==='conversations').length,1);assert.equal(f.calls.filter(x=>x.path==='agents/tormie/conversation').length,0);assert.equal(f.store.data.records.length,0);
});

test('new cloud insight requests carry the citation format and only a known exact source coordinate',async()=>{
 for(const coordinate of ['original_text','derived_transcript',undefined]){
  const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);
  thread.sourceLayer=coordinate;run.followup='  Compare this note with the cards you inspected.\nKeep the disagreement visible.  ';run.replyLanguage='zh-Hans';
  const grants=structuredClone(f.store.data.agents.map(agent=>agent.capabilities));
  await f.bridge.execute(run,f.store,1);const request=f.calls.find(call=>call.path==='messages');
  assert.equal(request.body.text.split(sourceCitationInstructions).length,2,'one shared formatting contract per new payload');
  assert.equal(currentRequest(request.body.text),run.followup);assert.match(request.body.text,/Simplified Chinese/);
  assert.match(request.body.text,/#tormie-source\/UUID\/VERSION\/COORDINATE/);
  assert.equal(request.body.sources[0].record_id,record.id);assert.equal(request.body.sources[0].version,thread.recordVersion);assert.equal(request.body.sources[0].quote,thread.originalText);
  assert.equal(request.body.sources[0].coordinate,coordinate);assert.equal(Object.hasOwn(request.body.sources[0],'coordinate'),coordinate!==undefined);
  assert.deepEqual(f.store.data.agents.map(agent=>agent.capabilities),grants);assert.equal(f.calls.filter(call=>call.path==='messages').length,1);
 }
});

test('a frozen cloud payload remains byte-for-byte unchanged and never gains a formatting migration resend',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);
 thread.remoteConversationId=f.conversation;thread.sourceLayer='derived_transcript';
 const frozen={id:randomUUID(),agent_id:'tormie',conversation_id:f.conversation,text:'A pre-existing frozen synthetic request.',sources:[{record_id:record.id,version:2,quote:record.text,purpose:'reference'}],request_ai:true};
 const bytes=JSON.stringify(frozen);run.remoteRequest=Object.freeze(frozen);run.replyLanguage='zh-Hans';
 await f.bridge.execute(run,f.store,1);
 assert.equal(JSON.stringify(run.remoteRequest),bytes);assert.equal(JSON.stringify(f.calls.find(call=>call.path==='messages').body),bytes);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,1);assert.equal(run.status,'completed');
});

test('card grant refresh preserves independent account service grants and review snapshots',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const agent=f.store.data.agents.find(x=>x.id==='tormie');agent.capabilities.connections.push({id:'account-gmail',tools:['gmail_search'],autoApprovedTools:[]});
 f.account.signedInRequest=async()=>({grant:{generation:1,enabled:false,tools:[],scope:{kind:'selected'}}});await f.bridge.refreshCardGrant(f.store,1,agent);assert.equal(agent.capabilities.connections.some(x=>x.id==='account-gmail'),true);
 const run={threadId:'none'},review={type:'email',bcc:['synthetic@example.com'],body:'Exact synthetic'};f.bridge.applyReply({tool_requests:[{id:'c',review}]},run,f.store);assert.deepEqual(run.toolRequests[0].review,review);
});
test('account service grants advertise tool UI even when Tormie has no card grant',async()=>{const f=fixture();await f.bridge.refresh(f.store,1);f.store.data.capabilityLibrary={connections:[{id:'gmail',accountOwned:true,status:'connected'}]};const agent=f.store.data.agents.find(x=>x.id==='tormie');agent.cardToolsAvailable=false;agent.capabilities.connections.push({id:'gmail',tools:['gmail_search'],autoApprovedTools:[]});const {run}=runFixture(f);await f.bridge.execute(run,f.store,1);assert.equal(f.calls.find(x=>x.path==='messages').chatTools,true);});
test('shared Tormie can select account history independently and cannot select a Mac-local history connection',async()=>{
 const f=fixture();const original=f.account.signedInRequest.bind(f.account);
 let policy={generation:0,enabled:false,tools:[],auto_approved_tools:[]};
 f.account.signedInRequest=async(path,input={},epoch)=>{
  if(path==='agents/tormie/conversation-tools'){
   if(input.method==='PATCH')policy={...input.body,generation:policy.generation+1};
   return {grant:policy};
  }
  return original(path,input,epoch);
 };
 await f.bridge.refresh(f.store,1);const agent=f.store.data.agents.find(a=>a.id==='tormie');
 assert.ok(agent.historyToolsAvailable);assert.equal(agent.cardToolsAvailable,false);
 const tool='tormie_conversations_read';
 await f.bridge.saveCardGrant(f.store,1,{expectedRevision:agent.revision,connections:[{id:'account-conversations',tools:[tool],autoApprovedTools:[tool]}]});
 assert.ok(policy.enabled);assert.deepEqual(policy.tools,[tool]);
 const {run}=runFixture(f);await f.bridge.execute(run,f.store,1);
 assert.ok(f.calls.find(c=>c.path==='messages').chatTools);
 await assert.rejects(()=>f.bridge.saveCardGrant(f.store,1,{expectedRevision:agent.revision,connections:[{id:'local-conversations',tools:[tool]}]}));
});

test('brief feedback stays on its run; first human Send freezes an owned card guard and adopts its CID',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);
 const {run,thread,record}=runFixture(f);record.synthetic=true;
 const base=f.account.signedInRequest.bind(f.account),hidden=randomUUID();
 f.account.signedInRequest=async(path,input={},epoch)=>{
  if(path==='records/'+record.id+'/feedback'){
   f.calls.push({path,...structuredClone(input)});
   return {run:{id:randomUUID(),agent_id:'tormie',conversation_id:hidden,status:'complete',partial_text:'A brief reply.'}};
  }
  return base(path,input,epoch);
 };
 run.intent='feedback';await f.bridge.execute(run,f.store,1);
 assert.equal(thread.remoteConversationId,undefined);assert.equal(run.remoteConversationId,hidden);
 const feedback=f.calls.find(c=>c.path.endsWith('/feedback'));
 assert.deepEqual(feedback.body,{expected_version:2});assert.equal(feedback.receipt,'mac-tormie-feedback-'+run.id);
 assert.equal(f.calls.filter(c=>c.path==='messages'||c.path==='conversations'||c.path==='records').length,0);
 const human={...runFixture(f).run,threadId:thread.id,recordId:record.id,intent:'human'};
 await f.bridge.execute(human,f.store,1);
 const sent=f.calls.find(c=>c.path==='messages');
 assert.deepEqual(sent.body.card_context,{record_id:record.id,version:2,space_version:4,match_initial_sources:true});
 assert.equal(sent.body.conversation_id,undefined);assert.equal(thread.remoteConversationId,f.conversation);
 assert.equal(run.remoteConversationId,hidden);
});
test('frozen legacy receipt keeps its primary CID and body without passive re-resolution',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);
 thread.remoteConversationId=run.remoteConversationId=f.conversation;
 const body={id:randomUUID(),conversation_id:f.conversation,text:'Old default body',request_ai:true};
 run.remoteRequest=structuredClone(body);await f.bridge.execute(run,f.store,1);
 assert.deepEqual(f.calls.find(c=>c.path==='messages').body,body);
 assert.equal(f.calls.filter(c=>c.path.startsWith('conversations/card-context')).length,0);
});

function legacyService(f, capabilities = { shared_agent_conversation: true }) {
 f.account.configuration={capabilities};
 const base=f.account.signedInRequest.bind(f.account),created=new Map();
 f.account.signedInRequest=async(path,input={},epoch)=>{
  if(path==='conversations'){
   f.calls.push({path,...structuredClone(input)});
   if(!created.has(input.receipt))created.set(input.receipt,randomUUID());
   return {conversation:{id:created.get(input.receipt)}};
  }
  if(path.startsWith('conversations/card-context?')||/^conversations\/[^/]+\/context$/.test(path)){
   f.calls.push({path,...structuredClone(input)});throw Object.assign(new Error('Synthetic unavailable context route'),{status:404});
  }
  if(path==='messages'){
   f.calls.push({path,...structuredClone(input)});const cid=input.body.conversation_id;
   return {message:{id:input.body.id,conversation_id:cid},run:{id:randomUUID(),agent_id:'tormie',conversation_id:cid,status:'complete',partial_text:'Synthetic isolated legacy reply.',space_version:4}};
  }
  return base(path,input,epoch);
 };
 return {created};
}

test('confirmed legacy service creates a dedicated card conversation only on human Send and retains it after upgrade',async()=>{
 for(const caps of [{shared_agent_conversation:true},{shared_agent_conversation:true,conversation_context_management:false}]){
  const f=fixture();const {created}=legacyService(f,caps);await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);
  thread.sourceLayer='derived_transcript';thread.remoteConversationId=f.conversation;
  assert.equal(created.size,0);assert.equal(f.calls.filter(call=>call.path==='messages').length,0);
  await f.bridge.execute(run,f.store,1);
  const creation=f.calls.find(call=>call.path==='conversations'),sent=f.calls.find(call=>call.path==='messages');
  assert.equal(created.size,1);assert.equal(creation.method,'POST');assert.ok(creation.receipt);
  assert.equal(run.status,'completed');assert.notEqual(sent.body.conversation_id,f.conversation);
  assert.equal(sent.body.conversation_id,thread.remoteConversationId);assert.equal(currentRequest(sent.body.text),run.requestText);
  assert.deepEqual(sent.body.sources,[{record_id:record.id,version:2,coordinate:'derived_transcript',quote:record.text,purpose:'reference'}]);
  assert.equal(sent.body.card_context,undefined);assert.equal(sent.body.context_revision,undefined);
  assert.equal(thread.legacyCardConversation.mode,'legacy_card');
  assert.equal(thread.legacyCardConversation.conversation_id,sent.body.conversation_id);
  const marker=structuredClone(thread.legacyCardConversation),firstBody=JSON.stringify(run.remoteRequest);
  // Disk serialization and a later capability upgrade cannot silently change
  // the mode of the already-created legacy discussion.
  Object.assign(thread,JSON.parse(JSON.stringify(thread)));
  f.account.configuration.capabilities.conversation_context_management=true;
  const next={...run,id:randomUUID(),status:'queued',activity:[],text:'',remoteRequest:null,remoteRunId:null,followup:'Synthetic next human thought.'};
  await f.bridge.execute(next,f.store,1);
  assert.equal(f.calls.filter(call=>call.path==='conversations').length,1);
  assert.equal(f.calls.filter(call=>call.path==='messages').at(-1).body.conversation_id,sent.body.conversation_id);
  assert.deepEqual(thread.legacyCardConversation,marker);assert.equal(JSON.stringify(run.remoteRequest),firstBody);
  assert.equal(f.calls.some(call=>call.path.includes('/context')||call.path==='agents/tormie/conversation'||call.path==='conversation'),false);
 }
});

test('legacy card creation is frozen across a lost acknowledgement and an unacknowledged message replays its original body',async()=>{
 const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);
 const base=f.account.signedInRequest.bind(f.account);let loseCreate=true,loseMessage=true;
 f.account.signedInRequest=async(path,input={},epoch)=>{
  const response=await base(path,input,epoch);
  if(path==='conversations'&&loseCreate){loseCreate=false;throw new Error('Synthetic lost create acknowledgement');}
  if(path==='messages'&&loseMessage){loseMessage=false;throw new Error('Synthetic lost message acknowledgement');}
  return response;
 };
 await assert.rejects(f.bridge.execute(run,f.store,1),/lost create acknowledgement/);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,0);
 const creation=structuredClone(f.calls.find(call=>call.path==='conversations'));
 assert.equal(thread.legacyCardConversation.mode,'legacy_card');assert.equal(thread.legacyCardConversation.conversation_id,null);
 await assert.rejects(f.bridge.execute(run,f.store,1),/not confirmed/);
 assert.deepEqual(f.calls.filter(call=>call.path==='conversations'),[creation,creation]);
 const body=JSON.stringify(run.remoteRequest),cid=thread.remoteConversationId;
 f.account.configuration=null;f.account.configurationLoading=true;
 await f.bridge.execute(run,f.store,1);
 assert.equal(run.status,'completed');assert.equal(thread.remoteConversationId,cid);
 assert.equal(f.calls.filter(call=>call.path==='conversations').length,2);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,2);
 for(const call of f.calls.filter(call=>call.path==='messages'))assert.equal(JSON.stringify(call.body),body);
});

test('unconfirmed capabilities and missing modern routes never authorize legacy card creation',async()=>{
 for(const [configuration,loading] of [[null,false],[{},false],[{capabilities:{}},false],[{capabilities:{shared_agent_conversation:true}},true],[{capabilities:{shared_agent_conversation:false,conversation_context_management:false}},false],[{capabilities:{shared_agent_conversation:true,conversation_context_management:true}},false]]){
  const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);f.account.configuration=configuration;f.account.configurationLoading=loading;
  const {run,thread}=runFixture(f);await assert.rejects(f.bridge.execute(run,f.store,1),/unavailable context route/);
  assert.equal(f.calls.filter(call=>call.path==='conversations'||call.path==='messages').length,0);
  assert.equal(thread.legacyCardConversation,undefined);assert.equal(run.remoteRequest,undefined);
 }
});

test('legacy card binding rejects a changed source or a copied thread before another request',async()=>{
 for(const change of ['recordId','recordVersion','sourceLayer','originalText','id']){
  const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);await f.bridge.execute(run,f.store,1);
  if(change==='recordVersion')thread.recordVersion++;
  else thread[change]=change==='recordId'||change==='id'?randomUUID():'Changed synthetic source';
  const before=f.calls.length,next={...run,id:randomUUID(),threadId:thread.id,status:'queued',activity:[],text:'',remoteRequest:null,remoteRunId:null,followup:'Do not send changed context.'};
  await assert.rejects(f.bridge.execute(next,f.store,1),/source|discussion|thread/i);
  assert.equal(f.calls.length,before);
 }
});

test('confirmed legacy feedback keeps the original feedback endpoint without creating a card conversation',async()=>{
 const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread,record}=runFixture(f);run.intent='feedback';
 const base=f.account.signedInRequest.bind(f.account),hidden=randomUUID();
 f.account.signedInRequest=async(path,input={},epoch)=>{
  if(path==='records/'+record.id+'/feedback'){f.calls.push({path,...structuredClone(input)});return {run:{id:randomUUID(),agent_id:'tormie',conversation_id:hidden,status:'complete',partial_text:'Synthetic saved feedback.'}};}
  return base(path,input,epoch);
 };
 await f.bridge.execute(run,f.store,1);
 assert.equal(run.status,'completed');assert.equal(run.remoteConversationId,hidden);assert.equal(thread.remoteConversationId,undefined);
 assert.equal(thread.legacyCardConversation,undefined);assert.equal(f.calls.filter(call=>call.path==='conversations'||call.path==='messages').length,0);
 assert.deepEqual(f.calls.find(call=>call.path.endsWith('/feedback')).body,{expected_version:2});
});

test('legacy card creation cannot combine a changed source with an earlier target after awaiting the service',async()=>{
 const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);
 const base=f.account.signedInRequest.bind(f.account),entered=Promise.withResolvers(),release=Promise.withResolvers();
 f.account.signedInRequest=async(path,input={},epoch)=>{const result=await base(path,input,epoch);if(path==='conversations'){entered.resolve();await release.promise;}return result;};
 const running=f.bridge.execute(run,f.store,1);await entered.promise;
 thread.originalText='Synthetic source changed while waiting';release.resolve();
 await assert.rejects(running,/source|thread/i);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,0);assert.equal(run.remoteRequest,undefined);
});

test('separate local card threads never share a legacy account conversation',async()=>{
 const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);
 const first=runFixture(f),second=runFixture(f);await f.bridge.execute(first.run,f.store,1);await f.bridge.execute(second.run,f.store,1);
 const messages=f.calls.filter(call=>call.path==='messages'),creations=f.calls.filter(call=>call.path==='conversations');
 assert.equal(messages.length,2);assert.equal(creations.length,2);assert.notEqual(creations[0].receipt,creations[1].receipt);
 assert.notEqual(messages[0].body.conversation_id,messages[1].body.conversation_id);
 assert.equal(messages[0].body.sources[0].record_id,first.record.id);assert.equal(messages[1].body.sources[0].record_id,second.record.id);
});

test('account departure during legacy conversation creation prevents admission and late CID adoption',async()=>{
 const f=fixture();legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);
 const base=f.account.signedInRequest.bind(f.account),entered=Promise.withResolvers(),release=Promise.withResolvers();
 f.account.signedInRequest=async(path,input={},epoch)=>{const result=await base(path,input,epoch);if(path==='conversations'){entered.resolve();await release.promise;}return result;};
 const running=f.bridge.execute(run,f.store,1);await entered.promise;f.leave();release.resolve();
 await assert.rejects(running,/account changed/i);
 assert.equal(thread.legacyCardConversation.conversation_id,null);assert.equal(thread.remoteConversationId,undefined);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,0);assert.equal(run.remoteRequest,undefined);
});

test('a pending legacy creation survives LocalStore restart with its original receipt and mode',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-legacy-card-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const f=fixture(),disk=new LocalStore(directory,{seed:false});disk.data=f.store.data;f.store=disk;f.account.store=disk;
 f.account.current=(epoch,owner)=>epoch===1&&owner===f.store;f.bridge.publish=store=>store.save();
 legacyService(f);await f.bridge.refresh(f.store,1);const {run,thread}=runFixture(f);
 const base=f.account.signedInRequest.bind(f.account);let lose=true;
 f.account.signedInRequest=async(path,input={},epoch)=>{
  if(path==='conversations'){
   const retained=JSON.parse(readFileSync(disk.path,'utf8')).threads.find(item=>item.id===thread.id).legacyCardConversation;
   assert.equal(retained.receipt,input.receipt);assert.deepEqual(retained.request,input.body);
  }
  const result=await base(path,input,epoch);if(path==='conversations'&&lose){lose=false;throw new Error('Synthetic lost durable creation');}return result;
 };
 await assert.rejects(f.bridge.execute(run,f.store,1),/lost durable creation/);
 const firstCreation=structuredClone(f.calls.find(call=>call.path==='conversations'));
 f.store=new LocalStore(directory,{seed:false});f.account.store=f.store;
 f.account.configuration.capabilities.conversation_context_management=true;
 const resumed=f.store.data.runs.find(item=>item.id===run.id);assert.equal(resumed.status,'interrupted');
 const bridge=new SharedTormie({account:f.account,publish:store=>store.save(),pollMs:1,timeoutMs:3000});
 await bridge.execute(resumed,f.store,1);
 assert.equal(resumed.status,'completed');
 assert.deepEqual(f.calls.filter(call=>call.path==='conversations'),[firstCreation,firstCreation]);
 assert.equal(f.calls.filter(call=>call.path==='messages').length,1);
 assert.equal(f.store.data.threads.find(item=>item.id===thread.id).legacyCardConversation.mode,'legacy_card');
});

test('a confirmed AI-permission denial is a concrete failure, with original request and safe recovery retained',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);
 const original=f.account.signedInRequest.bind(f.account);
 f.account.signedInRequest=async(path,input)=>{if(path==='messages'){f.calls.push({path,...structuredClone(input)});throw Object.assign(new Error('PRIVATE_RESPONSE must not be shown'),{status:403,code:'ai_consent_required',responseReceived:true});}return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1),error=>{assert.match(error.message,/AI processing is off/);assert.ok(!error.message.includes('PRIVATE_RESPONSE'));return true;});
 assert.equal(run.status,'failed');assert.deepEqual(run.requestError,{kind:'rejected',status:403,code:'ai_consent_required',recovery:'privacy'});
 assert.ok(run.remoteRequest.id);assert.equal(run.remoteRunId,undefined);assert.equal(f.calls.filter(c=>c.path==='messages').length,1);
});

test('a lost connection keeps a specific safe cause without converting uncertain admission to rejection',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);
 f.account.signedInRequest=async(path,input)=>{if(path==='messages'){f.calls.push({path,...structuredClone(input)});throw Object.assign(new Error('PRIVATE_HOST'),{code:'ECONNRESET'});}return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1),error=>{assert.match(error.message,/connection|Connection/);assert.ok(!error.message.includes('PRIVATE_HOST'));return true;});
 assert.equal(run.status,'interrupted');assert.equal(run.requestError.kind,'uncertain');assert.equal(run.requestError.code,'connection_lost');assert.equal(run.requestError.status,null);
 assert.equal(f.calls.filter(c=>c.path==='messages').length,1);
});

test('explicitly retrying a rejected request keeps its exact body and receipt and clears obsolete diagnostics on acceptance',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);
 f.account.signedInRequest=async(path,input)=>{if(path==='messages'){f.calls.push({path,...structuredClone(input)});throw Object.assign(new Error('synthetic denied'),{status:403,code:'ai_consent_required',responseReceived:true});}return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1));const frozen=JSON.stringify(run.remoteRequest),receipt=f.calls.find(c=>c.path==='messages').receipt;
 assert.equal(f.calls.filter(c=>c.path==='messages').length,1);
 f.account.signedInRequest=original;run.status='queued';await f.bridge.execute(run,f.store,1);
 const retry=f.calls.filter(c=>c.path==='messages').at(-1);assert.equal(JSON.stringify(retry.body),frozen);assert.equal(retry.receipt,receipt);
 assert.equal(run.status,'completed');assert.equal(run.requestError,undefined);
});

test('a later permission rejection cannot erase an earlier uncertain admission',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);let attempts=0;
 f.account.signedInRequest=async(path,input)=>{if(path==='messages'){f.calls.push({path,...structuredClone(input)});attempts++;if(attempts===1)throw Object.assign(new Error('lost acknowledgement'),{code:'ECONNRESET'});throw Object.assign(new Error('permission off'),{status:403,code:'ai_consent_required',responseReceived:true});}return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1));run.status='queued';await assert.rejects(f.bridge.execute(run,f.store,1));
 assert.equal(run.status,'interrupted');assert.equal(run.requestError.kind,'uncertain');assert.equal(run.requestError.attemptKind,'rejected');assert.equal(run.requestError.code,'ai_consent_required');assert.equal(run.admissionUncertain,true);
});

test('checking an admitted request reads its original run instead of resending after a polling failure',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);let failedPoll=false;
 f.account.signedInRequest=async(path,input)=>{if(path==='runs/'+f.remoteID&&!failedPoll){failedPoll=true;throw Object.assign(new Error('lost status'),{code:'ECONNRESET'});}return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1));assert.equal(run.remoteRunId,f.remoteID);
 f.account.signedInRequest=async(path,input)=>{if(path==='messages')throw Object.assign(new Error('permission off'),{status:403,code:'ai_consent_required',responseReceived:true});return original(path,input);};
 run.status='queued';await f.bridge.execute(run,f.store,1);
 assert.equal(run.status,'completed');assert.equal(f.calls.filter(c=>c.path==='messages').length,1);assert.equal(run.requestError,undefined);
});

test('recovering a legacy uncertain request with AI permission off only reads privacy and never posts again',async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f);const original=f.account.signedInRequest.bind(f.account);const user=randomUUID();
 f.account.session={user:{id:user}};f.account.configuration.capabilities.privacy_consent=true;
 run.remoteRequest={id:randomUUID(),conversation_id:f.conversation,text:'Synthetic original request',sources:[],request_ai:true};run.admissionUncertain=true;
 f.account.signedInRequest=async(path,input)=>{if(path==='privacy'){f.calls.push({path,...input});return {user_id:user,ai_processing:false};}if(path==='messages')throw new Error('Original request must not be posted');return original(path,input);};
 await assert.rejects(f.bridge.execute(run,f.store,1),/AI processing is off/);
 assert.equal(run.status,'interrupted');assert.equal(run.requestError.code,'ai_consent_required');assert.equal(run.requestError.status,null);
 assert.equal(f.calls.filter(c=>c.path==='privacy').length,1);assert.equal(f.calls.filter(c=>c.path==='messages').length,0);
});

for(const change of ['stop','disable'])test(`a delayed privacy check cannot post after ${change}`,async()=>{
 const f=fixture();await f.bridge.refresh(f.store,1);const {run}=runFixture(f),user=randomUUID();const original=f.account.signedInRequest.bind(f.account);let release,entered;
 const reached=new Promise(resolve=>{entered=resolve;});f.account.session={user:{id:user}};f.account.configuration.capabilities.privacy_consent=true;
 run.remoteRequest={id:randomUUID(),conversation_id:f.conversation,text:'Synthetic pending recovery',sources:[],request_ai:true};run.admissionUncertain=true;
 f.account.signedInRequest=async(path,input)=>{if(path==='privacy'){entered();return new Promise(resolve=>{release=()=>resolve({user_id:user,ai_processing:true});});}return original(path,input);};
 const pending=f.bridge.execute(run,f.store,1);await reached;
 if(change==='stop')await f.bridge.cancel(run,f.store,1);else f.store.data.agents.find(a=>a.id==='tormie').enabled=false;
 release();await pending;assert.equal(run.status,'cancelled');assert.equal(f.calls.filter(c=>c.path==='messages').length,0);
});
