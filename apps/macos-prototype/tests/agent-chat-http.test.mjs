import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('each installed CLI connects independently of Pi and has an idempotent direct chat without a note',{timeout:30000},async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-direct-'));const scripts={};
 for(const kind of ['codex','claude']){const file=scripts[kind]=join(root,kind);writeFileSync(file,`#!/usr/bin/env node\nconst a=process.argv.slice(2);if(a.includes('--version')){console.log('1.2.3');process.exit(0);}if(a.includes('status')){console.log(${JSON.stringify(kind==='claude'?'{"loggedIn":true}':'Logged in using ChatGPT')});process.exit(0);}let p='';process.stdin.on('data',b=>p+=b);process.stdin.on('end',()=>{const text='${kind}: '+(p.includes('Remember this')?'Remembered':'Hello');for(const e of (${JSON.stringify(kind)}==='codex'?[{type:'item.completed',item:{type:'agent_message',text}},{type:'turn.completed'}]:[{type:'result',subtype:'success',result:text,is_error:false}]))console.log(JSON.stringify(e));});`);chmodSync(file,0o700);}
 const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(root,'data')),TORMIE_PI_BIN:join(root,'missing-pi'),TORMIE_CODEX_BIN:scripts.codex,TORMIE_CLAUDE_BIN:scripts.claude},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4000)]);rmSync(root,{recursive:true,force:true});});
 const url=await new Promise((resolve,reject)=>{let out='';child.stdout.on('data',b=>{out+=b;if(out.includes('\n'))resolve(JSON.parse(out.split('\n')[0]).url);});child.on('error',reject);});const response=await fetch(url),cookie=response.headers.get('set-cookie').split(';')[0];
 const request=async(path,body,method=body?'POST':'GET')=>{const res=await fetch(url+'/api/'+path,{method,headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':'demo','X-Tormie-Epoch':'1'},body:body?JSON.stringify(body):undefined});return {status:res.status,data:await res.json()};};
 let state;for(let i=0;i<100;i++){state=(await request('state')).data;if(!state.host.checking)break;await pause(30);}
 assert.equal(state.host.connected,false);const originalCount=state.recordsTotal;
 const skill=(await request('library/skills',{name:'Synthetic method',instructions:'Review only the selected source.'})).data.library.skills[0];
 for(const kind of ['codex','claude']){
  assert.equal(state.harnesses.find(x=>x.kind===kind).connected,true);
  const created=await request('agents',{kind,name:kind,tools:[]});assert.equal(created.status,200,JSON.stringify(created.data));
  const id=created.data.agentId,opened=await request('agents/'+id+'/chat',{});assert.equal(opened.status,200);assert.equal(opened.data.state.runs.length,state.runs.length);const threadId=opened.data.threadId;
  assert.equal((await request('agents/'+id+'/chat',{})).data.threadId,threadId);
  const input={text:'Remember this',receipt:'send-'+kind};const sent=await request('threads/'+threadId+'/messages',input);assert.equal(sent.status,200,JSON.stringify(sent.data));
  assert.equal((await request('threads/'+threadId+'/messages',input)).data.runId,sent.data.runId);
  for(let i=0;i<100;i++){state=(await request('state')).data;if(state.runs.find(x=>x.id===sent.data.runId)?.status==='completed')break;await pause(30);}
  assert.equal(state.runs.find(x=>x.id===sent.data.runId).status,'completed');assert.equal(state.recordsTotal,originalCount);
  assert.equal(state.threads.find(x=>x.id===threadId).recordId,null);assert.equal(state.threads.find(x=>x.id===threadId).messages.filter(x=>x.role==='user').length,1);
  assert.equal((await request('threads/'+threadId+'/messages',{...input,text:'Changed'})).status,409);
  const agent=state.agents.find(x=>x.id===id);
  const library=(await request('agents/'+id+'/capabilities',{expectedRevision:agent.revision,skills:[{id:skill.id,version:1,enabled:true}],connections:agent.capabilities.connections},'PATCH'));
  assert.equal(library.status,200,JSON.stringify(library.data));
  assert.equal((await request('agents/'+id+'/chat',{})).data.threadId,threadId,'a capability edit keeps the existing conversation');
 }
 assert.notEqual(state.threads[0].id,state.threads[1].id);
});
