import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

for(const failure of [false,true])test(`local queued turns stay ordered and continue after ${failure?'a failed':'a completed'} reply`,{timeout:30000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-queue-')),fake=join(directory,'pi'),gate=join(directory,'release'),log=join(directory,'prompts.jsonl');
 writeFileSync(fake,`#!/usr/bin/env node
import {existsSync,appendFileSync} from 'node:fs';
if(process.argv.includes('--version')){console.log('fixture');process.exit(0);}
const emit=e=>console.log(JSON.stringify(e));let buffer='',busy=false,sequence=0;
process.stdin.on('data',bytes=>{buffer+=bytes;let i;while((i=buffer.indexOf('\\n'))>=0){const c=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);const response=data=>emit({type:'response',id:c.id,success:true,data});
if(c.type==='get_state')response({model:{provider:'fixture',id:'test'},sessionId:'fixture'});
else if(c.type==='get_available_models')response({models:[{provider:'fixture',id:'test'}]});
else if(c.type==='prompt'){if(busy){emit({type:'response',id:c.id,success:false,error:'Overlapping prompt'});continue;}busy=true;const turn=++sequence;appendFileSync(${JSON.stringify(log)},JSON.stringify({pid:process.pid,message:c.message})+'\\n');response({});emit({type:'agent_start'});const finish=()=>{if(turn!==sequence)return;if(c.message.includes('FIRST')&&!existsSync(${JSON.stringify(gate)})){setTimeout(finish,20);return;}busy=false;emit({type:'message_end',message:{role:'assistant',stopReason:c.message.includes('FIRST')&&${failure}?'error':'stop',content:[{type:'text',text:'Synthetic answer '+(c.message.includes('FIRST')?'first':'second')}]}});emit({type:'agent_end'});emit({type:'agent_settled'});};setTimeout(finish,30);}
else if(c.type==='abort'){sequence++;busy=false;response({});emit({type:'message_end',message:{role:'assistant',stopReason:'aborted',content:[]}});emit({type:'agent_settled'});}else response({});}});
process.stdin.on('end',()=>process.exit(0));`);chmodSync(fake,0o700);
 const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_CODEX_BIN:join(directory,'missing'),TORMIE_CLAUDE_BIN:join(directory,'missing')},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4500)]);rmSync(directory,{recursive:true,force:true});});
 const url=await new Promise((resolve,reject)=>{let output='';child.stdout.on('data',bytes=>{output+=bytes;for(const line of output.split('\n'))try{const item=JSON.parse(line);if(item.ready)resolve(item.url);}catch{}});child.once('error',reject);});
 const cookie=(await fetch(url)).headers.get('set-cookie').split(';')[0];
 const request=async(path,body)=>{const response=await fetch(url+'/api/'+path,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':'demo','X-Tormie-Epoch':'1'},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};};
 async function until(predicate){const deadline=Date.now()+12000;while(Date.now()<deadline){const state=(await request('state')).data;if(predicate(state))return state;await pause(30);}assert.fail('Expected queue state did not arrive.');}
 await until(state=>state.host.connected);
 const created=await request('agents',{name:'Queue fixture',tools:[]});assert.equal(created.status,200);
 const opened=await request('agents/'+created.data.agentId+'/chat',{}),thread=opened.data.threadId;
 const send=(text,receipt=text)=>request('threads/'+thread+'/messages',{text,receipt});
 const first=await send('FIRST');assert.equal(first.status,200);
 await until(state=>state.runs.find(r=>r.id===first.data.runId)?.status==='running');
 const second=await send('SECOND');assert.equal(second.status,200);assert.equal(second.data.state.runs.find(r=>r.id===second.data.runId).status,'queued');
 assert.equal((await send('SECOND')).data.runId,second.data.runId,'a retry reuses the queued message');
 assert.equal((await send('different','SECOND')).status,409);
 const removed=[];for(let i=0;i<7;i++){const next=await send('later-'+i);assert.equal(next.status,200);removed.push(next.data.runId);}
 assert.equal((await send('over capacity')).status,409);
 assert.equal(readFileSync(log,'utf8').trim().split('\n').length,1,'only the first turn reached Pi');
 for(const id of removed){const cancelled=await request('runs/'+id+'/cancel',{});assert.equal(cancelled.status,200);}
 writeFileSync(gate,'release');
 const final=await until(state=>state.runs.find(r=>r.id===second.data.runId)?.status==='completed');
 assert.equal(final.runs.find(r=>r.id===first.data.runId).status,failure?'failed':'completed');
 const dispatched=readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(dispatched.length,2);
 assert.match(dispatched[1].message,/SECOND/);assert.doesNotMatch(dispatched[0].message,/SECOND|later-/);
 if(failure)assert.notEqual(dispatched[0].pid,dispatched[1].pid,'a failed executor is retired before the next turn');
 else assert.ok(final.runs.find(r=>r.id===second.data.runId).contextRunIds.includes(first.data.runId),'the next turn includes the completed earlier answer');
 assert.equal(final.threads.find(r=>r.id===thread).messages.filter(m=>m.role==='user').length,9);
 for(const id of removed)assert.equal(final.runs.find(r=>r.id===id).status,'cancelled');
});
