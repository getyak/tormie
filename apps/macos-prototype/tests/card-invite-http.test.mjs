import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { LocalStore } from '../local-store.mjs';
import { freezeCapabilities } from '../capability-library.mjs';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fixture(t) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-card-invite-')),data=join(directory,'data'),cli=join(directory,'synthetic-codex');
 writeFileSync(cli,`#!/usr/bin/env node
if(process.argv.includes('--version')){console.log('1.2.3');process.exit(0);}
if(process.argv.includes('status')){console.log('Logged in using synthetic fixture');process.exit(0);}
process.stdin.resume();process.stdin.on('end',()=>{console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Synthetic local reply.'}}));console.log(JSON.stringify({type:'turn.completed'}));});
`);chmodSync(cli,0o700);
 const local=new LocalStore(data),agent={id:randomUUID(),kind:'codex',name:'Synthetic reader',revision:1,enabled:true,routing:'manual',tags:[],workspace:directory,tools:[],skillPaths:[],instructions:'',capabilities:{skills:[],connections:[]}};
 const record={id:randomUUID(),version:1,text:'Synthetic original caption.',sourceLayer:'original_text',versions:[]},feedbackRecord={id:randomUUID(),version:1,text:'Synthetic feedback original.',versions:[]},legacyRecord={id:randomUUID(),version:1,text:'Synthetic older original.',versions:[]};
 local.data.agents.push(agent);local.data.records.push(record,feedbackRecord,legacyRecord);
 const thread={id:randomUUID(),recordId:record.id,recordVersion:1,sourceLayer:'derived_transcript',originalText:'Synthetic earlier spoken transcript.',agentId:agent.id,agentRevision:1,profile:freezeCapabilities(local,agent),messages:[],sessionFile:null};
 const legacyThread={...structuredClone(thread),id:randomUUID(),recordId:legacyRecord.id,originalText:legacyRecord.text};delete legacyThread.sourceLayer;
 local.data.threads.push(thread,legacyThread);local.save();
 const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(data),TORMIE_SERVICE_URL:'http://127.0.0.1:9',TORMIE_PI_BIN:join(directory,'missing-pi'),TORMIE_CODEX_BIN:cli,TORMIE_CLAUDE_BIN:join(directory,'missing-claude')},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');if(child.exitCode===null)await Promise.race([once(child,'exit'),pause(4000)]);rmSync(directory,{recursive:true,force:true});});
 const origin=await new Promise((resolve,reject)=>{let output='';child.stdout.on('data',chunk=>{output+=chunk;for(const line of output.split('\n'))try{const value=JSON.parse(line);if(value.ready)resolve(value.url);}catch{}});child.once('error',reject);child.once('exit',code=>reject(new Error('Synthetic server exited '+code)));});
 const page=await fetch(origin),cookie=page.headers.get('set-cookie').split(';')[0];
 async function request(path,body,method=body?'POST':'GET'){const response=await fetch(origin+'/api/'+path,{method,headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':'demo','X-Tormie-Epoch':'1'},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()};}
 async function settled(runID){for(let i=0;i<120;i++){const {data:state}=await request('state');const run=state.runs.find(item=>item.id===runID);if(run?.status==='completed')return state;if(run&&['failed','interrupted'].includes(run.status))throw new Error(run.error);await pause(25);}throw new Error('Synthetic run did not settle.');}
 for(let i=0;i<120;i++){const {data:state}=await request('state');if(state.harnesses?.some(item=>item.kind==='codex'&&item.connected))return {request,settled,agent,record,feedbackRecord,thread,legacyRecord,legacyThread};await pause(25);}
 throw new Error('Synthetic CLI did not become ready.');
}

test('HTTP first question keeps original text separate from an earlier same-version derived transcript',{timeout:15000},async t=>{
 const f=await fixture(t),{request,record,agent,thread}=f;
 const input={agentId:agent.id,expectedVersion:1,text:'Synthetic question about the original.',receipt:'first-original-question'};
 const sent=await request('records/'+record.id+'/invite',input);assert.equal(sent.status,200,JSON.stringify(sent.data));
 assert.notEqual(sent.data.threadId,thread.id);
 const state=await f.settled(sent.data.runId),fresh=state.threads.find(item=>item.id===sent.data.threadId),earlier=state.threads.find(item=>item.id===thread.id);
 assert.equal(fresh.sourceLayer,'original_text');assert.equal(fresh.originalText,record.text);
 assert.equal(earlier.sourceLayer,'derived_transcript');assert.equal(earlier.originalText,'Synthetic earlier spoken transcript.');assert.deepEqual(earlier.messages,[]);
 assert.equal(state.records.find(item=>item.id===record.id).text,record.text);
 const retry=await request('records/'+record.id+'/invite',input);assert.equal(retry.status,200);assert.equal(retry.data.runId,sent.data.runId);
 const legacy=await request('records/'+f.legacyRecord.id+'/invite',{...input,receipt:'legacy-original-layer'});
 assert.equal(legacy.status,200);assert.equal(legacy.data.threadId,f.legacyThread.id);await f.settled(legacy.data.runId);
});

test('HTTP first-question receipt replays exact words and rejects changed or removed words',{timeout:15000},async t=>{
 const f=await fixture(t),path='records/'+f.feedbackRecord.id+'/invite',input={agentId:f.agent.id,expectedVersion:1,text:'Synthetic first human request.',receipt:'stable-human-first-question'};
 const first=await f.request(path,input);assert.equal(first.status,200,JSON.stringify(first.data));await f.settled(first.data.runId);
 const same=await f.request(path,input);assert.equal(same.status,200);assert.equal(same.data.runId,first.data.runId);
 assert.equal((await f.request(path,{...input,text:'Synthetic changed human request.'})).status,409);
 const withoutText={...input};delete withoutText.text;assert.equal((await f.request(path,withoutText)).status,409);
 const {data:state}=await f.request('state'),thread=state.threads.find(item=>item.id===first.data.threadId);
 assert.equal(state.runs.length,1);assert.deepEqual(thread.messages.filter(item=>item.role==='user').map(item=>item.text),['Synthetic first human request.']);
});

test('HTTP no-text feedback retains its successful retry and cannot change into a human request',{timeout:15000},async t=>{
 const f=await fixture(t),path='records/'+f.feedbackRecord.id+'/invite',input={agentId:f.agent.id,expectedVersion:1,receipt:'stable-brief-feedback'};
 const first=await f.request(path,input);assert.equal(first.status,200,JSON.stringify(first.data));await f.settled(first.data.runId);
 const same=await f.request(path,input);assert.equal(same.status,200);assert.equal(same.data.runId,first.data.runId);
 assert.equal((await f.request(path,{...input,text:'Synthetic new human question.'})).status,409);
 const {data:state}=await f.request('state');assert.equal(state.runs.length,1);assert.equal(state.threads.find(item=>item.id===first.data.threadId).messages.filter(item=>item.role==='user').length,0);
});

test('editing a local card stays quiet and its next turn keeps the same thread and the old citation',async t=>{
 const f=await fixture(t),path='records/'+f.feedbackRecord.id;
 const first=await f.request(path+'/invite',{agentId:f.agent.id,expectedVersion:1,text:'First question',receipt:'first'});
 await f.settled(first.data.runId);
 const edit=await f.request(path,{expectedVersion:1,text:'Synthetic revision'},'PATCH');
 assert.equal(edit.status,200);
 assert.equal(edit.data.runs.length,1);
 const next=await f.request('threads/'+first.data.threadId+'/messages',{text:'Second question',record_version:2,receipt:'second'});
 assert.equal(next.status,200,JSON.stringify(next.data.error));
 assert.equal(next.data.threadId,first.data.threadId);
 const state=await f.settled(next.data.runId);
 const thread=state.threads.find(t=>t.id===first.data.threadId);
 assert.equal(thread.originalText,'Synthetic revision');
 assert.equal(thread.priorAnchors[1].originalText,f.feedbackRecord.text);
 assert.deepEqual(state.runs.map(r=>r.recordVersion),[1,2]);
 const {collectInsightSources}=await import('../../web/insight-sources.mjs');
 const quotes=state.runs.map(run=>collectInsightSources({thread,run,runs:state.runs})[0].quote);
 assert.deepEqual(quotes,[f.feedbackRecord.text,'Synthetic revision']);
});
