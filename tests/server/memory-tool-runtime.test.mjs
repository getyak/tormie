import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';

function reply(name,args){
 const message=name?{content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{content:'Synthetic evidence-based answer.'};
 return new Response(JSON.stringify({choices:[{message,finish_reason:name?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
}

for(const [revoke,legacyNamespace] of [[false,true],[true,true],[false,false]]) test(!legacyNamespace
 ?'Memory is discoverable in Main without the legacy namespace entry point'
 :revoke
 ?'correcting recalled Memory before completion prevents publishing its stale answer'
 :'Memory loads on demand and records exact provenance for the returned item',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-memory-runtime-'));
 const store=new Store(directory);
 const user=store.createUser('memory-runtime@example.invalid','synthetic-password').id;
 const session=store.issueSession(user);
 const anchor=store.createRecord(user,{text:'SYNTHETIC_MEMORY_SOURCE'},'memory-source');
 const memory={id:randomUUID(),title:'Travel preference',text:'SYNTHETIC_MATCHING_PREFERENCE',enabled:true,sources:[{record_id:anchor.id,version:1,quote:anchor.text}]};
 const other={id:randomUUID(),title:'Unrelated preference',text:'SYNTHETIC_UNRELATED_MEMORY',enabled:true,sources:[]};
 const inputs=[];
 const fetchImpl=async(_url,options)=>{
  const input=JSON.parse(options.body);
  inputs.push(input);
  if(inputs.length===1){
   assert.equal(input.tools.some(t=>t.function.name==='load_tool_namespace'),legacyNamespace);
   return reply(legacyNamespace?'load_tool_namespace':'search_tools',{namespace:'memory'});
  }
  if(inputs.length===2)return reply('tormie_memory_search',{query:'Travel',limit:1});
  if(revoke){
   const space=runs.agents.readSpace(user);
   runs.agents.writeSpace(user,{...space,expected_version:space.version,memory:[{...memory,text:'Updated preference.'},other]},'correct-memory');
  }
  return reply();
 };
 const config={ai:{enabled:true,key:'synthetic',base_url:'https://model.invalid',model:'synthetic',tool_namespaces:legacyNamespace,input_budget:18000,timeout_ms:5000}};
 const runs=new RunService({store,config,fetchImpl,connections:{searchTools:async()=>[]}});
 t.after(async()=>{await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 runs.agents.writeSpace(user,{expected_version:0,profile:{name:'Tormie'},memory:[memory,other]},'save-memory');
 runs.agents.sharedConversation(user);
 const message=store.createMessage(user,{text:'Recall my travel preference.'},'memory-message');
 const run=runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true,space_sources_authorized:true,tools_authorized:true,tool_session_hash:sha(session.token)});
 runs.start();
 let final;
 for(let i=0;i<200;i++){
  final=runs.get(user,run.id);
  if(['complete','failed'].includes(final.status))break;
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 assert.equal(final.status,revoke?'failed':'complete',JSON.stringify(final.error));
 assert.equal(inputs.length,3);
 assert.doesNotMatch(JSON.stringify(inputs.slice(0,2)),/SYNTHETIC_MATCHING_PREFERENCE|SYNTHETIC_UNRELATED_MEMORY/);
 assert.match(JSON.stringify(inputs[2]),/SYNTHETIC_MATCHING_PREFERENCE/);
 assert.doesNotMatch(JSON.stringify(inputs[2]),/SYNTHETIC_UNRELATED_MEMORY/);
 assert.deepEqual(final.memory_manifest.map(item=>item.item_id),[memory.id]);
 if(revoke){assert.equal(final.error.code,'source_unavailable');assert.equal(final.message_id,null);}
 else {
  assert.equal(final.grounding.state,'verified_sources');
  assert.equal(final.partial_text,'Synthetic evidence-based answer.');
 }
});
