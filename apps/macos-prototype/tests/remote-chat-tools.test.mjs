import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

async function moduleUnderTest(){const module=await import('../remote-chat-tools.mjs').catch(()=>({}));assert.equal(typeof module.RemoteChatTools,'function','The scoped protocol adapter is implemented');return module;}
class SyntheticRPC{
 constructor(outputs){this.outputs=[...outputs];this.listeners=new Set();this.messages=[];this.initialized=true;this.closed=false;}
 on(listener){this.listeners.add(listener);return()=>this.listeners.delete(listener);}
 emit(event){for(const listener of this.listeners)listener(event);}
 async command(type,{message}={}){if(type==='abort'){this.emit({type:'message_end',message:{role:'assistant',content:[],stopReason:'aborted'}});this.emit({type:'agent_settled'});return;}if(type!=='prompt')return {};this.messages.push(message);const output=this.outputs.shift();queueMicrotask(()=>{this.emit({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:output}});this.emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text:output}],stopReason:'stop'}});this.emit({type:'agent_settled'});});return {};}
 async terminate(){this.closed=true;}
}
const tool=(name,args={})=>JSON.stringify({type:'tool_call',call_id:randomUUID(),name,arguments:args});
const final=(text='Synthetic grounded answer',no_evidence=false)=>JSON.stringify({type:'final',text,no_evidence});
const catalog={tools:[{name:'tormie_notes_read',description:'Read one exact note',inputSchema:{type:'object'}}],grounding:{needs_retrieval:true,no_evidence:true,reply_omitted_sources:0}};
async function execute(outputs,broker){const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC(outputs),adapter=new RemoteChatTools({rpc,broker}),events=[];const done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic request'});await done;await adapter.terminate();return {events,rpc};}
test('the bounded adapter performs a real broker round and revalidates before each model handoff',async()=>{
 let reads=0,checks=0;const broker={async discover(){checks++;return {...catalog,grounding:{needs_retrieval:reads===0,no_evidence:reads===0,reply_omitted_sources:0}};},async call(input){assert.equal(input.name,'tormie_notes_read');reads++;return {result:{text:'Synthetic evidence',ref:{record_id:'synthetic',version:1}}};}};
 const {events,rpc}=await execute([tool('tormie_notes_read',{record_id:'synthetic',version:1}),final()],broker);
 assert.equal(reads,1);assert.ok(checks>=3);assert.equal(rpc.messages.length,2);assert.match(rpc.messages[1],/Synthetic evidence/);
 assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'stop');assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,'Synthetic grounded answer');
 assert.equal(events.filter(event=>event.type==='message_update').some(event=>event.assistantMessageEvent.delta.includes('tool_call')),false);
});
test('revoked evidence after a tool reply prevents another model invocation or final answer',async()=>{
 let read=false;const broker={async discover(){if(read)throw Error('Synthetic revoked evidence');return catalog;},async call(){read=true;return {result:{text:'Do not release stale synthetic data'}};}};
 const {events,rpc}=await execute([tool('tormie_notes_read'),final()],broker);assert.equal(rpc.messages.length,1);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');
 assert.equal(JSON.stringify(events).includes('Do not release stale synthetic data'),false);
});
test('strict whole-envelope parsing rejects surrounding prose, unknown fields and executable tool names',async()=>{
 for(const output of ['Before '+tool('tormie_notes_read'),JSON.stringify({type:'tool_call',call_id:'x',name:'tormie_notes_read',arguments:{},approved:true}),tool('shell',{command:'cat secret'})]){
  let calls=0;const {events}=await execute([output],{discover:async()=>catalog,call:async()=>{calls++;}});assert.equal(calls,0);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');
 }
});
test('ordinary replies pass through and explicit research still requires retrieval',async()=>{
 const {events}=await execute([final('A general answer',true)],{discover:async()=>({...catalog,tools:[],grounding:{needs_retrieval:false,no_evidence:true,reply_omitted_sources:0}})});
 assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,'A general answer');
 const refused=await execute(Array(6).fill(final()),{discover:async()=>({...catalog,grounding:{...catalog.grounding,policy:'research'}})});assert.equal(refused.rpc.messages.length,4);assert.equal(refused.events.find(event=>event.type==='message_end').message.stopReason,'error');
});
test('verified setup metadata preserves a pending review reply without claiming note or execution evidence',async()=>{
 for(const noEvidence of [false,true]){
  let calls=0;
  const broker={async discover(){return {tools:[{name:'tormie_connection_propose'}],grounding:{needs_retrieval:false,no_evidence:true,external_results:0,checked_sources:0,setup_metadata:calls}};},async call(input){assert.equal(input.name,'tormie_connection_propose');calls++;return {status:'complete',result:{request:{id:'synthetic-review',status:'awaiting_review'}}};}};
  const text='The connection request is ready for your review.';
  const {events,rpc}=await execute([tool('tormie_connection_propose',{preset_id:'notion'}),final(text,noEvidence)],broker);
  assert.equal(calls,1);assert.equal(rpc.messages.length,2);assert.match(rpc.messages[1],/awaiting_review/);
  assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,text);
 }
});
test('account/source replacement after a broker call stops local admission and never exposes credentials in model messages',async()=>{
 const {createRemoteChatBroker}=await moduleUnderTest(),store={data:{agentHostID:'synthetic-host',owner:{id:'synthetic-owner'}}};let epoch=1;const requests=[];
 const account={status:'signed_in',epoch,origin:'https://synthetic.invalid',session:{token:'SYNTHETIC_PRIVATE_TOKEN',user:{id:'synthetic-owner'}},store,current:(value,s)=>value===epoch&&s===store,async signedInRequest(path,{body}){requests.push({path,body});epoch++;return catalog;}};
 const broker=createRemoteChatBroker({account,store,epoch:1,task:{id:'synthetic-task',lease_id:'synthetic-lease',host_id:'synthetic-host'}});
 await assert.rejects(broker.discover(),/changed/);assert.equal(JSON.stringify(requests).includes('SYNTHETIC_PRIVATE_TOKEN'),false);
});
test('an attempted native tool fails the protocol turn without a user cancellation or data release',async()=>{
 const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC([]);rpc.command=async type=>{if(type==='prompt')queueMicrotask(()=>rpc.emit({type:'tool_execution_start',toolName:'write',args:{path:'synthetic-forbidden'}}));return {};};
 const adapter=new RemoteChatTools({rpc,broker:{discover:async()=>catalog}}),events=[],done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic request'});await done;assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');await adapter.terminate();
});
test('translation survives empty evidence and excess sources have a visible receipt',async()=>{
 const empty=await execute([final('Good morning',false)],{discover:async()=>({...catalog,tools:[],grounding:{needs_retrieval:true,no_evidence:true}})});
 assert.equal(empty.rpc.messages.length,1);
 assert.equal(empty.events.find(event=>event.type==='message_end').message.content[0].text,'Good morning');
 const bounded=await execute([final()],{discover:async()=>({...catalog,grounding:{needs_retrieval:false,no_evidence:false,reply_omitted_sources:1}})});assert.match(bounded.events.find(event=>event.type==='message_end').message.content[0].text,/1 additional inspected sources/);
});

test('the bounded protocol retains inline source links inside final text without enabling native tools',async()=>{
 const citation='[Nov 12, 1](#tormie-source/176f044b-0604-471e-85da-231ab429ea8a/3/derived_transcript)';
 const {rpc,events}=await execute([final('Synthetic observation. '+citation)],{discover:async()=>({...catalog,grounding:{needs_retrieval:false,no_evidence:false}})});
 const prompt=rpc.messages[0];
 assert.ok(prompt.includes('[short label](#tormie-source/UUID/VERSION/COORDINATE)'));
 assert.match(prompt,/final.*text|text.*final/s);
 assert.match(prompt,/Native file, shell, web and vendor MCP tools are disabled/);
 assert.doesNotMatch(prompt,/Maximum six model rounds/);
 assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,'Synthetic observation. '+citation);
});

test('remote approval waits release capacity and reacquire before dispatching the exact action',async()=>{
 const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC([tool('synthetic_external',{text:'Synthetic reviewed action'}),final('Synthetic external result',true)]),order=[];
 let dispatched=false;
 const broker={async discover(){return {tools:[{name:'synthetic_external'}],grounding:{needs_retrieval:false,no_evidence:true,external_results:dispatched?1:0}};},async call(input){if(!order.length)return {status:'awaiting_approval',approval_id:'review',deadline_at:Date.now()+10000};if(input.defer_dispatch){order.push('poll');return {status:'approved',approval_id:'review',deadline_at:Date.now()+10000};}assert.deepEqual(order,['release','poll','reacquire']);order.push('dispatch');dispatched=true;return {status:'complete',result:{text:'Synthetic confirmed result'}};}};
 const adapter=new RemoteChatTools({rpc,broker,approvalPollMs:1,onApprovalWait:async()=>order.push('release'),onApprovalResume:async()=>order.push('reacquire')}),events=[];
 const done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic action'});await done;await adapter.terminate();
 assert.deepEqual(order,['release','poll','reacquire','dispatch']);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'stop');
});
test('remote invocation deadline includes approval waiting without dispatch or another model round',async()=>{
 const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC([tool('synthetic_external'),final()]);let calls=0,released=0,resumed=0;
 const broker={async discover(){return {tools:[{name:'synthetic_external'}],grounding:{needs_retrieval:false,no_evidence:true}};},async call(){calls++;return {status:'awaiting_approval',approval_id:'review',deadline_at:Date.now()+90000};}};
 const adapter=new RemoteChatTools({rpc,broker,timeoutMs:20,approvalPollMs:5,onApprovalWait:()=>{released++;},onApprovalResume:()=>{resumed++;}}),events=[];
 const done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic expiry'});await done;await adapter.terminate();
 assert.equal(released,1);assert.equal(resumed,0);assert.ok(calls>=1);assert.equal(rpc.messages.length,1);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');
});

test('cancelling a suspended remote runtime aborts capacity waiters before any action dispatch',{timeout:5000},async()=>{
 const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC([tool('synthetic_external')]);let adapter,dispatched=0,waiterAborted=false,entered;
 const ready=new Promise(resolve=>{entered=resolve;});
 const broker={async discover(){return {tools:[{name:'synthetic_external'}],grounding:{needs_retrieval:false,no_evidence:true}};},async call(input){if(input.defer_dispatch)return {status:'approved'};if(dispatched++)throw Error('Unexpected second dispatch');return {status:'awaiting_approval',approval_id:'synthetic',deadline_at:Date.now()+90000};}};
 adapter=new RemoteChatTools({rpc,broker,approvalPollMs:1,onApprovalWait:()=>{},onApprovalResume:receipt=>new Promise((resolve,reject)=>{receipt.signal?.addEventListener('abort',()=>{waiterAborted=true;reject(Error('Cancelled capacity waiter'));},{once:true});entered();})});
 const events=[],done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic cancellation'});await ready;await adapter.command('abort');await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(Error('Cancelled suspension did not stop promptly')),100))]);await adapter.terminate();
 assert.equal(waiterAborted,true);assert.equal(dispatched,1);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'aborted');
});

test('declining a reviewed remote action reacquires capacity before the next model round',async()=>{
 const {RemoteChatTools}=await moduleUnderTest(),rpc=new SyntheticRPC([tool('synthetic_external'),final('Synthetic action was declined',true)]),order=[];
 const broker={async discover(){if(rpc.messages.length)assert.deepEqual(order,['release','reacquire']);return {tools:[{name:'synthetic_external'}],grounding:{needs_retrieval:false,no_evidence:true}};},async call(input){return input.defer_dispatch?{status:'complete',result:{denied:true,dispatched:false}}:{status:'awaiting_approval',approval_id:'synthetic',deadline_at:Date.now()+1000};}};
 const adapter=new RemoteChatTools({rpc,broker,approvalPollMs:1,onApprovalWait:()=>order.push('release'),onApprovalResume:()=>order.push('reacquire')}),done=new Promise(resolve=>adapter.on(event=>{if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Synthetic decline'});await done;await adapter.terminate();assert.deepEqual(order,['release','reacquire']);
});

const batch=calls=>JSON.stringify({type:'tool_calls',calls});
const batchRead=(id,name='tormie_notes_read',args={})=>({call_id:id,name,arguments:args});
test('an invalid or non-readonly batch performs no broker call, including its valid prefix',async()=>{
 const external={name:'synthetic_lookup_alias',original_name:'lookup',autoApprovedTools:['lookup'],requiresConfirmation:false,annotations:{readOnlyHint:true,destructiveHint:false}},host={...external,name:'host_alias',location:'host'},write={...external,name:'write_alias',original_name:'write_record',autoApprovedTools:['write_record']},gmail={...external,name:'mail_alias',original_name:'gmail_search',autoApprovedTools:['gmail_search']},ungranted={...external,name:'ungranted_alias',autoApprovedTools:[]};
 const scoped={...catalog,tools:[...catalog.tools,external,host,write,gmail,ungranted]};let supported=0;await execute([batch([batchRead('positive-control')]),final()],{discover:async()=>({...scoped,grounding:{needs_retrieval:false,no_evidence:false}}),call:async()=>{supported++;return {result:{text:'Synthetic valid batch read'}};}});assert.equal(supported,1);
 const invalid=[batch([]),batch(Array.from({length:5},(_,i)=>batchRead('x'+i))),batch([batchRead('duplicate'),batchRead('duplicate')]),batch([batchRead('valid'),batchRead('bad','unknown')]),batch([batchRead('valid'),{...batchRead('bad'),approved:true}]),...['host_alias','write_alias','mail_alias','ungranted_alias'].map(name=>batch([batchRead('valid'),batchRead('bad',name)]))];
 for(const output of invalid){let calls=0;const {events}=await execute([output],{discover:async()=>scoped,call:async()=>{calls++;return {result:{}};}});assert.equal(calls,0);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');}
});
test('four bounded readonly calls execute sequentially within one model round and retain per-entry Skill trust',async()=>{
 const entries=[batchRead('stats','tormie_notes_stats'),batchRead('note'),batchRead('skill','tormie_skill_read',{id:'synthetic',version:1,hash:'synthetic'}),batchRead('research','synthetic_lookup_alias',{query:'Synthetic research'})],order=[];let active=0,maximum=0;
 const tools=[{name:'tormie_notes_stats'},{name:'tormie_notes_read'},{name:'tormie_skill_read'},{name:'synthetic_lookup_alias',original_name:'lookup',autoApprovedTools:['lookup'],requiresConfirmation:false,annotations:{readOnlyHint:true,destructiveHint:false}}];
 const broker={async discover(){return {tools,grounding:{needs_retrieval:order.length<4,no_evidence:order.length===0}};},async call(input){active++;maximum=Math.max(maximum,active);order.push(input.call_id);await new Promise(resolve=>setTimeout(resolve,1));active--;return {status:'complete',result:{text:input.call_id==='skill'?'Synthetic subordinate Skill instructions':'Synthetic quoted '+input.call_id}};}};
 const {events,rpc}=await execute([batch(entries),final()],broker);assert.deepEqual(order,['stats','note','skill','research']);assert.equal(maximum,1);assert.equal(rpc.messages.length,2);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'stop');const start=rpc.messages[1].indexOf('{"results":'),end=rpc.messages[1].indexOf('\n\nCurrent scoped tools',start),results=JSON.parse(rpc.messages[1].slice(start,end)).results;assert.deepEqual(results.map(entry=>entry.external_data),[true,true,false,true]);assert.equal(results[2].selected_skill_instructions,true);assert.ok(!results[0].selected_skill_instructions);
});
test('revocation in a readonly batch prevents the next call and every later model handoff',async()=>{
 let calls=0;const broker={async discover(){if(calls)throw Error('Synthetic revoked batch context');return catalog;},async call(){calls++;return {result:{text:'Synthetic revoked content must stay out of the model'}};}};const {events,rpc}=await execute([batch([batchRead('first'),batchRead('second')]),final()],broker);assert.equal(calls,1);assert.equal(rpc.messages.length,1);assert.equal(events.find(event=>event.type==='message_end').message.stopReason,'error');assert.equal(JSON.stringify(events).includes('Synthetic revoked content'),false);
});

test('ACP renewals use discovery on older services and never bypass a rejected lightweight check',async()=>{
 const {createRemoteChatBroker}=await moduleUnderTest(),store={data:{agentHostID:'host'}},calls=[];
 const account={status:'signed_in',store,session:{},current:()=>true,async signedInRequest(path,{body}){
  calls.push(path.split('/').at(-1));assert.equal(body.runtime_id,'test');
  if(path.endsWith('/check'))throw Error('revoked');
  return {tools:[],lease_check:calls.length>=2};
 }};
 const broker=createRemoteChatBroker({account,store,task:{id:'task',lease_id:'lease'},runtimeId:'test'});
 await broker.discover();assert.deepEqual(await broker.validateLease(),{valid:true});
 await assert.rejects(broker.validateLease(),/revoked/);
 assert.deepEqual(calls,['discover','discover','check']);
});

test('remote reads continue past six rounds while the cursor advances',async()=>{
 let reads=0;
 const outputs=Array.from({length:15},(_,i)=>tool('tormie_notes_read',{offset:i}));
 const {events}=await execute([...outputs,final()],{
   discover:async()=>({...catalog,grounding:{needs_retrieval:false}}),
   call:async()=>({result:{cursor:++reads}})
 });
 assert.equal(reads,15);
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'stop');
});

test('scoped Space history and content can be read together, never alongside a mutation',async()=>{
 const names=['tormie_page_history','tormie_page_read','tormie_page_list'];
 const definition=name=>({name,annotations:{readOnlyHint:true,destructiveHint:false}});
 const tools=[...names.map(definition),definition('tormie_page_restore')],calls=[];
 const broker={discover:async()=>({tools,grounding:{needs_retrieval:false}}),
  call:async input=>{calls.push(input.name);return {status:'complete',result:{revision:4}};}};
 const outputs=()=>[batch(names.map((name,i)=>batchRead('r'+i,name))),final()];
 const {events}=await execute(outputs(),broker);
 assert.deepEqual(calls,names);
 assert.equal(events.find(e=>e.type==='message_end').message.stopReason,'stop');
 calls.length=0;
 await execute([batch([batchRead('a',names[0]),batchRead('b','tormie_page_restore')])],broker);
 assert.deepEqual(calls,[]);
 tools[1].annotations.readOnlyHint=false;
 await execute(outputs(),broker);
 assert.deepEqual(calls,[]);
});
