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
test('missing evidence is visible and final delivery cannot bypass required retrieval',async()=>{
 const {events}=await execute([final('A general answer',true)],{discover:async()=>({...catalog,tools:[],grounding:{needs_retrieval:false,no_evidence:true,reply_omitted_sources:0}})});
 assert.match(events.find(event=>event.type==='message_end').message.content[0].text,/No supporting notes/);
 const refused=await execute(Array(6).fill(final()),{discover:async()=>catalog});assert.equal(refused.rpc.messages.length,6);assert.equal(refused.events.find(event=>event.type==='message_end').message.stopReason,'error');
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
test('an unsupported personal final is replaced by explicit absence, and excess sources have a visible receipt',async()=>{
 const empty=await execute([final('Invented personal-history conclusion',false)],{discover:async()=>({...catalog,tools:[],grounding:{needs_retrieval:false,no_evidence:true}})});assert.equal(JSON.stringify(empty.events).includes('Invented personal-history conclusion'),false);assert.match(empty.events.find(event=>event.type==='message_end').message.content[0].text,/cannot draw a conclusion/);
 const bounded=await execute([final()],{discover:async()=>({...catalog,grounding:{needs_retrieval:false,no_evidence:false,reply_omitted_sources:1}})});assert.match(bounded.events.find(event=>event.type==='message_end').message.content[0].text,/1 additional inspected sources/);
});

test('the bounded protocol retains inline source links inside final text without enabling native tools',async()=>{
 const citation='[Nov 12, 1](#tormie-source/176f044b-0604-471e-85da-231ab429ea8a/3/derived_transcript)';
 const {rpc,events}=await execute([final('Synthetic observation. '+citation)],{discover:async()=>({...catalog,grounding:{needs_retrieval:false,no_evidence:false}})});
 const prompt=rpc.messages[0];
 assert.ok(prompt.includes('[short label](#tormie-source/UUID/VERSION/COORDINATE)'));
 assert.match(prompt,/final.*text|text.*final/s);
 assert.match(prompt,/Native file, shell, web, Skills and MCP tools are disabled/);
 assert.match(prompt,/Maximum six model rounds/);
 assert.equal(events.find(event=>event.type==='message_end').message.content[0].text,'Synthetic observation. '+citation);
});
