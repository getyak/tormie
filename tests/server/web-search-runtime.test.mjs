import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {WebSearchTools} from '../../server/web-search.mjs';
const reply=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
const call=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
async function until(read){for(let n=0;n<500;n++){const value=read();if(value)return value;await new Promise(r=>setTimeout(r,5));}throw Error('Synthetic web-tool runtime did not settle.');}

test('real web adapters require two reviewed actions and preserve public sources in the model continuation',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-web-runtime-')),store=new Store(directory),user=store.createUser('web-runtime@example.invalid','synthetic-password'),session=store.issueSession(user.id),requests=[];
 const fetchImpl=async(url,options)=>{
  const input=JSON.parse(options.body);
  if(String(url).includes('/v1/tools/')){
   requests.push({url:String(url),input});
   if(String(url).endsWith('/search'))return new Response(JSON.stringify({results:[{url:'https://example.com/public-source',title:'Public source',snippet:'Synthetic snippet.',summary:'Synthetic evidence.',date:'2026-11-11T00:00:00Z'}]}));
   return new Response(JSON.stringify({title:'Public source',content:'# Synthetic page\n\nPublic evidence.'}));
  }
  const turns=input.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(x.content));
  if(!turns.length)return reply(call('search_tools',{query:'web search fetch'}));
  if(turns.length===1)return reply(call('web_search',{queries:['synthetic public source']}));
  if(turns.length===2)return reply(call('web_fetch',{url:'https://example.com/public-source'}));
  assert.equal(turns.at(-1).result.kind,'web_fetch');assert.equal(turns.at(-1).result.url,'https://example.com/public-source');
  return reply({content:'Synthetic evidence. [Public source](https://example.com/public-source)'});
 };
 const config={ai:{enabled:true,base_url:'https://model.invalid',key:'synthetic-model',model:'synthetic',concurrency:1,timeout_ms:5000,input_budget:18000},web_search:{enabled:true,key:'synthetic-web',timeout_ms:5000}};
 const webTools=new WebSearchTools({config,fetchImpl}),runs=new RunService({store,config,fetchImpl,webTools,connections:{searchTools:async()=>[]}});
 t.after(async()=>{await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'PRIVATE_SYNTHETIC_CONTEXT: research a public source without including this marker.'},randomUUID()),run=runs.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});runs.start();
 for(let n=0;n<2;n++){
  const pending=await until(()=>{const current=runs.get(user.id,run.id);if(current.status==='failed')throw Error(JSON.stringify(current.error));return current.status==='awaiting_approval'&&current.tool_requests.length===n+1&&current;});
  assert.equal(requests.length,n);runs.decideTool(user.id,run.id,pending.tool_requests[n].id,true,'approve-'+n,sha(session.token));
 }
 const complete=await until(()=>{const current=runs.get(user.id,run.id);return current.status==='complete'&&current;});
 assert.equal(requests.length,2);assert.doesNotMatch(JSON.stringify(requests),/PRIVATE_SYNTHETIC_CONTEXT|ori_question|synthetic-web|synthetic-model/);
 assert.equal(complete.tool_requests[0].result.sources[0].published_at,'2026-11-11T00:00:00Z');assert.match(complete.partial_text,/https:\/\/example.com\/public-source/);
});
