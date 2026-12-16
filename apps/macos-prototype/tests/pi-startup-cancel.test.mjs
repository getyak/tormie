import {localArchive} from './helpers/local-archive.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,copyFileSync,chmodSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('Stop during slow Pi initialization terminates only its process before any model prompt', {timeout:60000}, async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-pi-startup-')),fake=join(directory,'pi');
 copyFileSync(new URL('./fake-pi.mjs',import.meta.url),fake);chmodSync(fake,0o700);
 const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:localArchive(join(directory,'data')),TORMIE_PI_BIN:fake,TORMIE_FAKE_PI_INIT_DELAY_MS:'30000'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4500)]);rmSync(directory,{recursive:true,force:true});});
 const url=await new Promise((resolve,reject)=>{let buffer='';child.stdout.on('data',bytes=>{buffer+=bytes;for(const line of buffer.split('\n'))try{const value=JSON.parse(line);if(value.ready)resolve(value.url);}catch{}});child.once('error',reject);});
 const root=await fetch(url),cookie=root.headers.get('set-cookie').split(';')[0];
 const request=async(path,body)=>{const response=await fetch(url+'/api/'+path,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':'demo','X-Tormie-Epoch':'1'},body:body?JSON.stringify(body):undefined});assert.equal(response.status,200);return response.json();};
 async function until(predicate,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){const state=await request('state');if(predicate(state))return state;await pause(50);}assert.fail('The expected synthetic state did not appear.');}
 await until(state=>state.host.connected);
 const created=await request('agents',{name:'Startup fixture',tools:['read','write']});
 const agent=created.state.agents.find(item=>item.id===created.agentId),record=created.state.records[0];
 const invited=await request('records/'+record.id+'/invite',{agentId:agent.id,expectedVersion:record.version,receipt:'slow-start'});
 const marker=join(agent.workspace,'.fixture-initializing.json');
 await until(state=>state.runs.find(run=>run.id===invited.runId)?.status==='starting'&&existsSync(marker));
 const {pid}=JSON.parse(readFileSync(marker,'utf8'));
 const stopping=await request('runs/'+invited.runId+'/cancel',{});
 assert.equal(stopping.runs.find(run=>run.id===invited.runId).status,'cancelled');
 await pause(100);
 const final=await request('state'),run=final.runs.find(run=>run.id===invited.runId);
 assert.equal(run.status,'cancelled');assert.ok(!run.error);assert.deepEqual(run.artifacts,[]);
 assert.equal(existsSync(join(agent.workspace,'.fixture-prompts.log')),false);
 assert.throws(()=>process.kill(pid,0),error=>error.code==='ESRCH');
 assert.equal(child.exitCode,null,'The helper remains available after stopping its owned Pi process.');
});
