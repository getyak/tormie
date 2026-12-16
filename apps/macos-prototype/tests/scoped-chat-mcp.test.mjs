import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnection} from 'node:net';
import {existsSync} from 'node:fs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {RemoteChatTools} from '../remote-chat-tools.mjs';
import {SocketTransport} from '../mcp-socket.mjs';

const note='tormie_notes_read',save='tormie_collection_save';
const tools=[note,save,'tormie_notes_list',...Array.from({length:19},(_,i)=>'tormie_synthetic_'+i)].map(name=>({
 name,description:'Synthetic schema '+'.'.repeat(1500),inputSchema:{type:'object'},schema_hash:'v1'
}));

async function fixture(t,{kind='codex',overrides={},options={}}={}){
 const calls=[],events=[],failures=[],prompts=[],listeners=new Set();
 const catalog={protocol:'tormie_tool_round_v1',tools:structuredClone(tools),grounding:{policy:'optional'}};
 const broker={
  async discover(){return structuredClone(catalog);},
  async validateLease(){return {valid:true};},
  async call(input){calls.push(input);return {result:{text:'x'.repeat(18000)}};},
  ...overrides
 };
 const respond=(text,stopReason='stop')=>{
  for(const listener of listeners)listener({type:'message_end',message:{role:'assistant',stopReason,content:[{type:'text',text}]}});
  for(const listener of listeners)listener({type:'agent_settled'});
 };
 const rpc={
  on(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  async command(type,data){
   if(type==='prompt')prompts.push(data.message);
   if(type==='abort')respond('','aborted');
  },
  async terminate(){}
 };
 const scoped=new RemoteChatTools({rpc,broker,onFailure:code=>failures.push(code),...options});
 const {socketPath}=await scoped.prepare(kind);
 const client=new Client({name:'synthetic',version:'1'});
 t.after(async()=>{await client.close();await scoped.terminate();assert.equal(existsSync(socketPath),false);});
 await client.connect(new SocketTransport(createConnection(socketPath)));
 const list=await client.listTools();
 assert.equal(list.tools.length,22);
 assert.ok(!JSON.stringify(list).includes('schema_hash'));
 const done=new Promise(resolve=>scoped.on(event=>{events.push(event);if(event.type==='message_end')resolve(event.message);}));
 await scoped.command('prompt',{message:'Synthetic summary request'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(prompts.length,1);
 const call=(name=note,args={})=>client.callTool({name,arguments:args});
 return {scoped,calls,prompts,events,failures,catalog,respond,call,done,client};
}

for(const kind of ['pi','codex'])test(kind+' delivers 22 schemas once and handles over 159k of tool results in one turn',async t=>{
 const f=await fixture(t,{kind});
 for(let page=0;page<12;page++){
  const reply=await f.call(note,{page});
  assert.ok(!reply.isError);
  assert.equal(JSON.parse(reply.content[0].text).result.text.length,18000);
 }
 assert.equal(new Set(f.calls.map(c=>c.call_id)).size,12);
 assert.equal(f.prompts.length,1);
 assert.doesNotMatch(f.prompts[0],/Synthetic schema|tool_call|xxxxx/);
 assert.equal(f.events.filter(e=>e.type==='tool_execution_end').length,12);
 f.respond('Verified summary');
 assert.equal((await f.done).content[0].text,'Verified summary');
});

test('unadvertised tools, changed grants and late results cannot cross the task boundary',async t=>{
 const f=await fixture(t);
 assert.equal((await f.call('tormie_unknown')).isError,true);
 f.catalog.tools[0].schema_hash='v2';
 assert.equal((await f.call()).isError,true);
 f.respond('late reply');
 assert.equal(f.calls.length,0);
 assert.equal((await f.done).stopReason,'error');
 assert.equal(f.failures[0],'lease_invalid');
 assert.equal(f.events.some(e=>e.type==='message_update'),false);
});

test('required evidence and post-read revocation suppress unverified text',async t=>{
 const f=await fixture(t);
 f.catalog.grounding={policy:'research',needs_retrieval:true};
 f.respond('Unsupported claim');
 assert.equal((await f.done).stopReason,'error');
 assert.equal(f.failures[0],'evidence_missing');
 const revoked=await fixture(t,{overrides:{validateLease:async()=>({valid:false})}});
 await assert.rejects(revoked.client.ping());
 const result=await revoked.call();
 assert.equal(result.isError,true);
 assert.doesNotMatch(JSON.stringify(result),/xxxxx/);
 assert.equal((await revoked.done).stopReason,'error');
});

test('a reviewed action suspends and resumes with one call id and one dispatch',async t=>{
 const stages=[],ids=[];
 const f=await fixture(t,{overrides:{async call(input){
  ids.push(input.call_id);
  if(ids.length===1)return {status:'awaiting_approval',deadline_at:Date.now()+10000};
  if(input.defer_dispatch)return {status:'approved'};
  stages.push('dispatch');return {status:'complete',result:{ok:true}};
 }},options:{approvalPollMs:1,onApprovalWait:()=>stages.push('wait'),onApprovalResume:()=>stages.push('resume')}});
 assert.equal((await f.call(save)).isError,false);
 assert.deepEqual(stages,['wait','resume','dispatch']);
 assert.equal(new Set(ids).size,1);
 f.respond('Confirmed');
 assert.equal((await f.done).stopReason,'stop');
});

test('cancel suppresses an in-flight result and prevents dispatch of the queued call',async t=>{
 let count=0;
 const started=Promise.withResolvers(),hold=Promise.withResolvers();
 const f=await fixture(t,{overrides:{async call(){count++;started.resolve();return hold.promise;}}});
 const pending=Promise.all([f.call(),f.call()]);
 await started.promise;
 await f.scoped.command('abort');
 hold.resolve({result:{text:'late private result'}});
 assert.equal((await f.done).stopReason,'aborted');
 assert.doesNotMatch(JSON.stringify(await pending),/late private result/);
 assert.equal(count,1);
});

test('oversized reads give actionable feedback without replay or provider diagnostics',async t=>{
 const f=await fixture(t,{overrides:{async call(){throw Object.assign(Error('synthetic private value'),{status:413});}}});
 const result=await f.call();
 assert.match(result.content[0].text,/smaller page/);
 assert.doesNotMatch(JSON.stringify(result),/private value/);
 f.respond('Read was too large.');
 assert.equal((await f.done).stopReason,'stop');
});

test('page handles restore the exact cursor, preserve filters and never grant citations',async t=>{
 const requests=[],opaque='opaque'.repeat(100);
 const f=await fixture(t,{overrides:{async call({arguments:args}){
  requests.push(args);
  if(args.cursor==='bad')throw Object.assign(Error('Bad cursor'),{code:'invalid_card_cursor',status:409});
  return {result:{items:[],next_cursor:args.cursor?null:opaque},evidence_refs:[{record_id:'preview'}]};
 }}});
 const list=async args=>JSON.parse((await f.call('tormie_notes_list',args)).content[0].text);
 const page=await list({limit:2});
 assert.match(page.citation_policy,/Candidates only/);
 assert.equal(page.evidence_refs,undefined);
 assert.ok(!JSON.stringify(page).includes(opaque));
 const retry=await list({cursor:'bad'});
 assert.match(retry.result.message,/Restart/);
 await list({cursor:page.result.next_cursor,limit:2});
 assert.deepEqual(requests.at(-1),{cursor:opaque,limit:2});
 f.respond('Verified');
 assert.equal((await f.done).stopReason,'stop');
});

test('legacy executors repeat tool definitions only on a catalog change',async()=>{
 const prompts=[],catalog={tools:[tools[0]],grounding:{policy:'optional'}};
 const scoped=new RemoteChatTools({broker:{
  discover:async()=>catalog,
  call:async()=>({result:{ok:true}})
 }});
 scoped.model=async message=>{
  prompts.push(message);
  if(prompts.length===2)catalog.tools=[{...tools[0],description:'New definition'}];
  if(prompts.length===3)return JSON.stringify({type:'final',text:'done'});
  return JSON.stringify({type:'tool_call',call_id:'read_'+prompts.length,name:note,arguments:{}});
 };
 const done=new Promise(resolve=>scoped.on(e=>{if(e.type==='message_end')resolve(e.message);}));
 await scoped.command('prompt',{message:'Synthetic legacy request'});
 assert.equal((await done).stopReason,'stop');
 assert.match(prompts[0],/Synthetic schema/);
 assert.doesNotMatch(prompts[1],/Synthetic schema/);
 assert.match(prompts[1],/tools_unchanged/);
 assert.match(prompts[2],/New definition/);
 await scoped.terminate();
});
