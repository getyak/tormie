import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,copyFileSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const response=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
const call=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});

test('Mac Tormie delegates to real helper Pi transport, releases its queue, and receives the confirmed result',{timeout:35000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-delegation-'));let source,providerError;
 const fetchImpl=async(_url,options)=>{
  const body=JSON.parse(options.body);try{const turns=body.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(x.content));
  const outcome=turns.find(x=>x.tool==='tormie_agent_delegate');
  if(outcome){assert.equal(outcome.result.delegation.status,'complete');return response({content:'Confirmed local Agent outcome: '+outcome.result.delegation.result.text});}
  const directoryResult=turns.find(x=>x.tool==='tormie_agents_list');
  if(directoryResult){const target=directoryResult.result.agents.find(x=>x.location==='mac');assert.ok(target);return response(call('tormie_agent_delegate',{target_id:target.id,prompt:'Produce a synthetic quiet reading plan and confirm its outcome.',sources:[{record_id:source.id,version:1,quote:source.text}]}));}
  if(turns.length)return response(call('tormie_agents_list',{}));
  return response(call('search_tools',{query:'agents delegate',limit:4}));}catch(error){providerError=error.stack;throw error;}
 };
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service'),DEEPSEEK_API_KEY:'synthetic-key',DEEPSEEK_BASE_URL:'https://synthetic-provider.invalid',TORMIE_AI_CONCURRENCY:'1',TORMIE_AI_TIMEOUT_MS:'10000'}),fetchImpl});
 const user=app.store.createUser('mac-delegation@example.invalid','synthetic-password');source=app.store.createRecord(user.id,{text:'Synthetic selected reading record. Preserve these exact words.',meta:{source:'macos-acceptance'}},'synthetic-source');
 grantSyntheticProcessing(app,user);
 const remote=createServer(app.handle);await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 const fixtures=resolve('apps/macos-prototype/tests'),pi=join(directory,'pi'),vault=join(directory,'vault'),workspace=join(directory,'work');mkdirSync(workspace);
 copyFileSync(join(fixtures,'fake-pi.mjs'),pi);copyFileSync(join(fixtures,'fixture-vault.mjs'),vault);chmodSync(pi,0o700);chmodSync(vault,0o700);
 const child=spawn(process.execPath,[resolve('apps/macos-prototype/server.mjs')],{env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:join(directory,'mac'),TORMIE_PI_BIN:pi,TORMIE_KEYCHAIN_HELPER:vault,TORMIE_FIXTURE_VAULT:join(directory,'synthetic-session.json'),TORMIE_SERVICE_URL:'http://127.0.0.1:'+remote.address().port},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{child.kill('SIGTERM');await Promise.race([once(child,'exit'),pause(4000)]);await new Promise(r=>remote.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const url=await new Promise((resolveURL,reject)=>{let text='';child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('\n'))resolveURL(JSON.parse(text.split('\n')[0]).url);});child.once('error',reject);});
 const initial=await fetch(url),cookie=initial.headers.get('set-cookie').split(';')[0];
 async function state(){const bootstrap=await (await fetch(url+'/api/account/status',{headers:{Cookie:cookie}})).json();const a=bootstrap.account;const r=await fetch(url+'/api/state',{headers:{Cookie:cookie,'x-tormie-workspace':a.workspaceKey,'x-tormie-epoch':String(a.generation)}});return r.json();}
 async function request(path,input){const current=(await state()).account;const r=await fetch(url+'/api/'+path,{method:'POST',headers:{Cookie:cookie,Origin:url,'content-type':'application/json','x-tormie-prototype':'1','x-tormie-workspace':current.workspaceKey,'x-tormie-epoch':String(current.generation)},body:JSON.stringify(input)});const value=await r.json();assert.equal(r.status,200,JSON.stringify(value));return value;}
 async function until(read){for(let n=0;n<500;n++){const v=await read();if(v)return v;await pause(30);}throw Error('Synthetic Mac delegation did not settle.');}
 await request('account/login',{email:user.email,password:'synthetic-password'});
 await until(async()=>{const s=await state();return s.host.connected&&s.agents.some(x=>x.id==='tormie')&&s.records.some(x=>x.id===source.id);});
 await request('agents',{name:'Synthetic local reader',workspace,quietPlanning:false,tools:['read','write']});
 await until(()=>app.agentTools.listAgents(user.id).some(x=>x.location==='mac'&&x.status==='online'));
 const admission=await request('records/'+source.id+'/invite',{agentId:'tormie',expectedVersion:1,text:'Ask the local reader for a synthetic reading plan.'});
 const pending=await until(async()=>{const s=await state(),r=s.runs.find(x=>x.id===admission.runId);if(r?.status==='failed')throw Error(r.error+' '+providerError+' '+JSON.stringify(app.store.db.prepare('SELECT status,error FROM runs').all()));return r?.status==='awaiting_approval'&&r;});
 const tool=pending.toolRequests.find(x=>x.name==='tormie_agent_delegate');assert.ok(tool);
 await request('runs/'+pending.id+'/tools/'+tool.id+'/decision',{approved:true});
 const complete=await until(async()=>{const s=await state(),r=s.runs.find(x=>x.id===pending.id);if(r?.status==='failed')throw Error(r.error+' '+providerError+' '+JSON.stringify(app.store.db.prepare('SELECT status,error FROM runs').all()));return r?.status==='completed'&&{s,r};});
 assert.match(complete.r.text,/Confirmed local Agent outcome:/);assert.ok(complete.s.runs.some(x=>x.delegation&&x.status==='completed'));
 assert.equal(app.store.getRecord(user.id,source.id).record.text,source.text);assert.equal(app.store.getRecord(user.id,source.id).record.version,1);
 assert.equal(app.store.db.prepare("SELECT count(*) n FROM messages WHERE user_id=? AND role='user'").get(user.id).n,1);
 assert.equal(app.store.db.prepare('SELECT count(*) n FROM agent_delegations WHERE user_id=? AND resumed=1').get(user.id).n,1);
 const prompts=readFileSync(join(workspace,'.fixture-full-prompts.log'),'utf8');assert.match(prompts,/owner-approved Agent delegated/);assert.doesNotMatch(prompts,/tms_|synthetic-key/);
});
