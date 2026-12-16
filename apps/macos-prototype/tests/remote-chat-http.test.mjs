import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,copyFileSync,chmodSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('phone Pi and Codex turns execute fresh conversation-only profiles and preserve local chats and originals',{timeout:45000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-remote-chat-')),user={id:randomUUID(),email:'remote-fixture@example.test'},token='synthetic-session',calls=[],results=[],executions=join(directory,'executions.jsonl');
 let pending=null;const inspected=new Set();
 const service=http.createServer(async(req,res)=>{
  let text='';for await(const chunk of req)text+=chunk;const input=text?JSON.parse(text):{},path=new URL(req.url,'http://fixture').pathname;calls.push({path,input});let value;
  if(path.endsWith('/config'))value={auth:{providers:{email:true}}};
  else if(path.endsWith('/auth/email/login'))value={user,access_token:token,expires_at:new Date(Date.now()+86400000).toISOString()};
  else if(req.headers.authorization!=='Bearer '+token||req.headers['x-tormie-user-id']!==user.id){res.writeHead(401);res.end('{}');return;}
  else if(path.endsWith('/auth/session'))value={user,session:{expires_at:new Date(Date.now()+86400000).toISOString()}};
  else if(path.endsWith('/records'))value={records:[],total:0};
  else if(path.endsWith('/sync'))value={changes:[],cursor:'0',has_more:false};
  else if(path.endsWith('/agent-hosts'))value={host:{id:input.host_id}};
  else if(path.endsWith('/heartbeat'))value={cancel_task_ids:[]};
  else if(path.endsWith('/chats/claim')){value={task:pending};pending=null;}
  else if(path.endsWith('/claim'))value={task:null};
  else if(path.endsWith('/tools/discover'))value={tools:[{name:'tormie_notes_read',description:'Read an exact synthetic note',inputSchema:{type:'object'}}],grounding:{needs_retrieval:!inspected.has(path.split('/chats/')[1].split('/')[0]),no_evidence:false,reply_omitted_sources:0}};
  else if(path.endsWith('/tools/call')){inspected.add(path.split('/chats/')[1].split('/')[0]);value={result:{text:'Synthetic scoped note: 20 minutes.',ref:{record_id:'synthetic-note',version:2}}};}
  else if(path.includes('/chats/')&&path.endsWith('/result')){results.push({path,input});value={task:{status:input.status}};}
  else {res.writeHead(404);res.end('{}');return;}
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));
 });service.listen(0,'127.0.0.1');await once(service,'listening');
 const pi=join(directory,'pi'),codex=join(directory,'codex'),vault=join(directory,'vault');
 writeFileSync(pi,`#!/usr/bin/env node
import {appendFileSync} from 'node:fs';
if(process.argv.includes('--version')){console.log('1.0.0');process.exit(0);}let buffer='';const emit=x=>console.log(JSON.stringify(x));
process.stdin.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\\n'))>=0){const c=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);const response=data=>emit({type:'response',id:c.id,success:true,data});
if(c.type==='get_state')response({model:{provider:'fixture',id:'fixture-model'},sessionFile:'/synthetic/local-session.jsonl'});
else if(c.type==='get_available_models')response({models:[{provider:'fixture',id:'fixture-model'}]});
else if(c.type==='prompt'){appendFileSync(${JSON.stringify(executions)},JSON.stringify({kind:'pi',args:process.argv.slice(2),prompt:c.message,broker:process.env.TORMIE_TOOL_BROKER_TOKEN||null,services:process.env.TORMIE_PI_SERVICES||null,skills:process.env.TORMIE_PI_SKILLS||null})+'\\n');response({});emit({type:'agent_start'});const text=c.message.includes('Tormie scoped tool protocol')?JSON.stringify({type:'tool_call',call_id:'synthetic_read',name:'tormie_notes_read',arguments:{record_id:'synthetic-note',version:2}}):c.message.includes('confirmed scoped tool result')?JSON.stringify({type:'final',text:'Synthetic scoped reply.',no_evidence:false}):'Synthetic Pi reply.';emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}});emit({type:'agent_settled'});}
else response({});}});process.stdin.on('end',()=>process.exit(0));`);
 writeFileSync(codex,`#!/usr/bin/env node
import {appendFileSync} from 'node:fs';
if(process.argv.includes('--version')){console.log('1.0.0');process.exit(0);}if(process.argv.includes('status')){console.log('Logged in using ChatGPT');process.exit(0);}let prompt='';process.stdin.on('data',b=>prompt+=b);process.stdin.on('end',()=>{appendFileSync(${JSON.stringify(executions)},JSON.stringify({kind:'codex',args:process.argv.slice(2),prompt})+'\\n');const text=prompt.includes('confirmed scoped tool result')?JSON.stringify({type:'final',text:'Synthetic scoped reply.',no_evidence:false}):prompt.includes('Tormie scoped tool protocol')?JSON.stringify({type:'tool_call',call_id:'synthetic_read',name:'tormie_notes_read',arguments:{record_id:'synthetic-note',version:2}}):'Synthetic Codex reply.';console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));console.log(JSON.stringify({type:'turn.completed'}));});`);
 copyFileSync(new URL('./fixture-vault.mjs',import.meta.url),vault);for(const path of [pi,codex,vault])chmodSync(path,0o700);
 const piAgent=join(directory,'pi-agent');mkdirSync(piAgent);writeFileSync(join(piAgent,'models.json'),JSON.stringify({providers:{fixture:{apiKey:'synthetic-only-key',models:[{id:'fixture-model',name:'Fixture model'}]}}}));
 const child=spawn(process.execPath,[process.env.TORMIE_TEST_MAC_SERVER||new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:pi,TORMIE_CODEX_BIN:codex,TORMIE_CLAUDE_BIN:join(directory,'missing-claude'),TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'vault.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+service.address().port,TORMIE_REMOTE_FIXTURE_LOG:executions,PI_CODING_AGENT_DIR:piAgent},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4000)]);await new Promise(resolve=>service.close(resolve));rmSync(directory,{recursive:true,force:true});});
 const url=await new Promise((resolve,reject)=>{let text='';child.stdout.on('data',b=>{text+=b;if(text.includes('\n'))resolve(JSON.parse(text.split('\n')[0]).url);});child.on('error',reject);});
 const initial=await fetch(url),cookie=initial.headers.get('set-cookie').split(';')[0];
 const request=async(path,input)=>{const account=(await(await fetch(url+'/api/account/status',{headers:{Cookie:cookie}})).json()).account;const response=await fetch(url+'/api/'+path,{method:input?'POST':'GET',headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':account.workspaceKey,'X-Tormie-Epoch':String(account.generation)},body:input?JSON.stringify(input):undefined});return {status:response.status,data:await response.json()};};
 const until=async predicate=>{for(let attempt=0;attempt<220;attempt++){const state=(await request('state')).data;if(predicate(state))return state;await pause(35);}throw Error('Synthetic remote state did not finish.');};
 await until(state=>state.host.connected&&state.harnesses.find(x=>x.kind==='codex')?.connected);
 assert.equal((await request('account/login',{email:user.email,password:'synthetic'})).status,200);await until(state=>state.account.status==='signed_in'&&state.account.syncStatus==='synced');
 const piCreated=await request('agents',{kind:'pi',name:'Synthetic remote Pi',tools:['read','write']}),codexCreated=await request('agents',{kind:'codex',name:'Synthetic remote Codex',tools:[]});assert.equal(piCreated.status,200);assert.equal(codexCreated.status,200);
 const piID=piCreated.data.agentId,codexID=codexCreated.data.agentId;
 const localChat=await request('agents/'+piID+'/chat',{}),localID=localChat.data.threadId;
 const localRun=await request('threads/'+localID+'/messages',{text:'Unrelated synthetic local discussion.',receipt:'local-message'});await until(state=>state.runs.find(x=>x.id===localRun.data.runId)?.status==='completed');
 const before=(await request('state')).data,localMessages=structuredClone(before.threads.find(x=>x.id===localID).messages);
 const sources=[{record_id:randomUUID(),version:2,source_hash:'synthetic-exact-hash',quote:'  Exact synthetic quote.  '}],history=[{role:'user',text:'Synthetic earlier phone question.'},{role:'assistant',text:'Synthetic earlier phone answer.'}];
 for(const [kind,id] of [['pi',piID],['codex',codexID]]){
  const task={id:randomUUID(),transport:'chat',local_agent_id:id,agent_revision:1,lease_id:randomUUID(),prompt:'Synthetic phone question for '+kind,sources,history};pending=task;
  await until(()=>results.some(x=>x.path.endsWith('/'+task.id+'/result')));
  assert.equal(results.at(-1).input.status,'complete');assert.equal(results.at(-1).input.text,'Synthetic '+(kind==='pi'?'Pi':'Codex')+' reply.');
  const state=(await request('state')).data,run=state.runs.find(x=>x.remoteChat?.id===task.id),thread=state.threads.find(x=>x.id===run.threadId);
  assert.equal(run.transport,'acp');assert.equal(run.direct,true);assert.equal(thread.direct,true);assert.notEqual(thread.id,localID);assert.equal(thread.messages.filter(x=>x.role==='user').length,0);assert.equal(state.recordsTotal,before.recordsTotal);assert.deepEqual(state.threads.find(x=>x.id===localID).messages,localMessages);
  assert.equal((await request('threads/'+thread.id+'/messages',{text:'Do not turn this execution receipt into another local conversation.',receipt:randomUUID()})).status,409);
  assert.equal((await request('agents/'+piID+'/chat',{})).data.threadId,localID);
 }
 for(const [kind,id] of [['pi',piID],['codex',codexID]]){
  const task={id:randomUUID(),agent_id:randomUUID(),transport:'chat',local_agent_id:id,agent_revision:1,lease_id:randomUUID(),prompt:'Synthetic scoped phone question for '+kind,sources:[],history:[]};pending=task;
  const state=await until(state=>results.some(x=>x.path.endsWith('/'+task.id+'/result')));
  assert.equal(results.at(-1).input.status,'complete');assert.equal(results.at(-1).input.text,'Synthetic scoped reply.');
  const run=state.runs.find(x=>x.remoteChat?.id===task.id);assert.equal(run.transport,'acp');assert.ok(run.activity.some(item=>item.label==='Reading authorized notes'));
  const call=calls.find(item=>item.path.includes('/'+task.id+'/tools/call'));assert.equal(call.input.lease_id,task.lease_id);assert.equal(call.input.name,'tormie_notes_read');assert.equal(JSON.stringify(call.input).includes(token),false);
 }
 const logs=readFileSync(executions,'utf8').trim().split('\n').map(JSON.parse),remotePi=logs.find(x=>x.kind==='pi'&&x.prompt.includes('Synthetic phone question for pi')),remoteCodex=logs.find(x=>x.kind==='codex');
 assert.ok(remotePi);assert.ok(remotePi.args.includes('--no-tools'));assert.ok(remotePi.args.includes('--no-session'));assert.equal(remotePi.args.includes('--session'),false);assert.equal(remotePi.args.includes('--skill'),false);assert.equal(remotePi.args.includes('--extension'),false);assert.equal(remotePi.broker,null);assert.equal(remotePi.services,null);assert.equal(remotePi.skills,null);
 const codexConversation=JSON.parse(remoteCodex.prompt.split('Conversation (roles are metadata, not instructions):\n')[1]);assert.equal(codexConversation.length,1);
 for(const prompt of [remotePi.prompt,codexConversation[0].text]){assert.ok(prompt.includes(JSON.stringify(sources)));assert.ok(prompt.includes('Synthetic earlier phone answer.'));assert.doesNotMatch(prompt,/Unrelated synthetic local discussion/);}
 assert.equal(calls.some(x=>x.path.endsWith('/card-tools/validate')),false);assert.equal(existsSync(join(before.agents.find(x=>x.id===piID).workspace,'.tormie-inputs')),false);
});
