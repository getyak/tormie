import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { Store } from '../../server/store.mjs';
import { projectCitationSources } from '../../server/citation-sources.mjs';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

const ref = (number, extra = {}) => ({ record_id: `11111111-1111-4111-8111-${String(number).padStart(12,'0')}`, version: 2, coordinate: 'original_text', source_hash: 'a'.repeat(64), ...extra });
const receipt = (tool, result, extra = {}) => ({ connection_id:'tormie-cards',tool,status:'complete',result,...extra });

test('citation projection admits explicit snapshots and actual reads/context evidence without new bodies',()=>{
 const sources=Array.from({length:8},(_,index)=>({...ref(index+1),quote:'Saved synthetic excerpt '+(index+1)}));
 const input={note_grounding:true,sources:[ref(1)],context_sources:[ref(2)],tool_state:{requests:[
  receipt('tormie_notes_read',{ref:ref(3),text:'A separately returned body must not replace the saved excerpt.'}),
  receipt('tormie_context_build',{evidence:[{ref:ref(4),preview:'Inspected synthetic excerpt.'}],groups:[{members:[ref(5)]}]}),
  receipt('tormie_notes_search',{items:[{ref:ref(5),preview:'Candidate only.'}]}),
  receipt('tormie_notes_list',{items:[{ref:ref(6),preview:'Candidate only.'}]}),
  receipt('tormie_notes_terms',{terms:[{occurrences:[{ref:ref(7)}]}]}),
  receipt('tormie_groups_preview',{groups:[{members:[ref(8)]}]}),
  receipt('tormie_notes_read',{ref:ref(9),text:'Not in saved message sources.'})
 ]}};
 const before=structuredClone({sources,input}),actual=projectCitationSources({sources,input});
 assert.deepEqual(actual,sources.slice(0,4));assert.equal(actual[2].quote,sources[2].quote);
 assert.deepEqual({sources,input},before);
});

test('only exact version/layer/hash matches and successful first-party evidence can activate citations',()=>{
 const sources=[ref(1),ref(1,{coordinate:'derived_transcript'}),ref(2),ref(3)];
 const input={note_grounding:true,tool_state:{requests:[
  receipt('tormie_notes_read',{ref:ref(1,{coordinate:'derived_transcript'}),text:'Synthetic transcript.'}),
  receipt('tormie_notes_read',{ref:ref(1,{version:3}),text:'Wrong saved version.'}),
  receipt('tormie_notes_read',{ref:ref(2,{source_hash:'b'.repeat(64)}),text:'Wrong hash.'}),
  receipt('tormie_notes_read',{ref:ref(3),text:'Failed read.'},{status:'failed'}),
  receipt('tormie_notes_read',{ref:ref(3),text:'Other service.'},{connection_id:'another-service'}),
  receipt('tormie_notes_read',{isError:true,ref:ref(3),text:'Error envelope.'}),
  receipt('tormie_context_build',{evidence:[{ref:ref(3)}]})
 ]}};
 assert.deepEqual(projectCitationSources({sources,input}),[sources[1]]);
});

test('known grounded runs return an explicit empty allowlist; legacy unknown runs keep their fallback',()=>{
 const sources=[ref(1)],candidate=receipt('tormie_notes_search',{items:[{ref:ref(1),preview:'Candidate only.'}]});
 assert.deepEqual(projectCitationSources({sources,input:{note_grounding:true,tool_state:{requests:[candidate]}}}),[]);
 assert.deepEqual(projectCitationSources({sources,input:{remote_chat:true}}),[]);
 for(const input of [undefined,{}, {note_grounding:false,sources:[]}])assert.equal(projectCitationSources({sources,input}),undefined);
 assert.deepEqual(projectCitationSources({sources,input:{sources:[ref(1)]}}),sources);
});

test('remote projection admits owned supplied/history excerpts and read/context calls while excluding candidates',()=>{
 const sources=Array.from({length:7},(_,index)=>ref(index+1));
 const remotePayload={sources:[ref(1)],history:[{role:'user',sources:[ref(2)]}]};
 const remoteCalls=[
  {name:'tormie_notes_read',status:'complete',result:JSON.stringify({ref:ref(3),text:'Synthetic read.'})},
  {name:'tormie_context_build',status:'complete',result:JSON.stringify({evidence:[{ref:ref(4),preview:'Synthetic exact context.'}]})},
  {name:'tormie_notes_search',status:'complete',result:JSON.stringify({items:[{ref:ref(5),preview:'Only a candidate.'}]})},
  {name:'tormie_notes_read',status:'failed',result:JSON.stringify({ref:ref(6),text:'Failed read.'})},
  {name:'tormie_notes_read',status:'complete',result:'invalid JSON'},
  {name:'tormie_notes_read',status:'complete',result:JSON.stringify({ref:ref(8),text:'Not saved in this message.'})}
 ];
 assert.deepEqual(projectCitationSources({sources,input:{remote_chat:true},remotePayload,remoteCalls}),sources.slice(0,4));
});

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-citation-sources-')),store=new Store(directory);
 const user=store.createUser('citations@synthetic.invalid','synthetic-password').id;
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const records=Array.from({length:4},(_,index)=>store.createRecord(user,{text:'Synthetic saved note '+index},'note-'+index));
 const sources=store.validateSources(user,records.map(record=>({record_id:record.id,version:1,quote:record.text})));
 const message=store.insertMessage(user,{text:'Synthetic sourced reply.',sources},'assistant');
 const saved=()=>store.message(store.db.prepare('SELECT * FROM messages WHERE id=?').get(message.id));
 const run=(input,owner=user)=>{const id=randomUUID(),stamp=new Date().toISOString();store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(id,owner,message.conversation_id,JSON.stringify(input),message.id,stamp,stamp);return id;};
 return {store,user,records,sources,message,saved,run};
}

test('saved service messages expose only the inspected citation subset without changing legacy sources',t=>{
 const f=fixture(t),before=structuredClone(f.message.sources);
 f.run({note_grounding:true,sources:[f.sources[0]],tool_state:{requests:[
  receipt('tormie_notes_read',{ref:f.sources[1],text:f.sources[1].quote}),
  receipt('tormie_notes_search',{items:[{ref:f.sources[2],preview:f.sources[2].quote}]}),
  receipt('tormie_groups_preview',{groups:[{members:[f.sources[3]]}]})
 ]}});
 const message=f.saved();assert.deepEqual(message.sources,before);assert.deepEqual(message.citation_sources,before.slice(0,2));
 assert.deepEqual(f.store.listMessages(f.user,{conversation_id:message.conversation_id}).messages[0].citation_sources,before.slice(0,2));
});

test('candidate-only saved runs cannot revive links, while legacy replies remain unchanged',t=>{
 const f=fixture(t);
 assert.equal(Object.hasOwn(f.saved(),'citation_sources'),false);
 f.run({note_grounding:false,sources:[]});assert.equal(Object.hasOwn(f.saved(),'citation_sources'),false);
 f.run({note_grounding:true,tool_state:{requests:[receipt('tormie_notes_search',{items:f.sources.map(ref=>({ref,preview:ref.quote}))})]}});
 assert.deepEqual(f.saved().citation_sources,[]);assert.deepEqual(f.saved().sources,f.message.sources);
});

test('remote citation metadata uses the completed run’s owned payload and successful exact reads',t=>{
 const f=fixture(t),runID=f.run({remote_chat:true,sources:[f.sources[0]]});
 f.store.db.exec('CREATE TABLE remote_chat_tasks(id TEXT,user_id TEXT,run_id TEXT,payload TEXT); CREATE TABLE remote_agent_tool_calls(user_id TEXT,task_id TEXT,name TEXT,status TEXT,result TEXT);');
 const taskID=randomUUID(),otherTask=randomUUID(),otherUser=randomUUID();
 const addTask=(id,user,run,payload)=>f.store.db.prepare('INSERT INTO remote_chat_tasks VALUES(?,?,?,?)').run(id,user,run,JSON.stringify(payload));
 const addCall=(user,task,name,status,result)=>f.store.db.prepare('INSERT INTO remote_agent_tool_calls VALUES(?,?,?,?,?)').run(user,task,name,status,JSON.stringify(result));
 addTask(taskID,f.user,runID,{sources:[f.sources[0]],history:[{sources:[f.sources[1]]}]});
 addTask(otherTask,f.user,randomUUID(),{sources:[f.sources[3]]});
 addTask(randomUUID(),otherUser,runID,{sources:[f.sources[3]]});
 addCall(f.user,taskID,'tormie_notes_read','complete',{ref:f.sources[2],text:f.sources[2].quote});
 addCall(f.user,taskID,'tormie_notes_search','complete',{items:[{ref:f.sources[3],preview:f.sources[3].quote}]});
 addCall(f.user,otherTask,'tormie_notes_read','complete',{ref:f.sources[3],text:f.sources[3].quote});
 addCall(otherUser,taskID,'tormie_notes_read','complete',{ref:f.sources[3],text:f.sources[3].quote});
 assert.deepEqual(f.saved().citation_sources,f.sources.slice(0,3));
 assert.deepEqual(f.saved().sources,f.message.sources);
});

test('a run owned by another account cannot add citation metadata to a saved reply',t=>{
 const f=fixture(t);f.run({note_grounding:true,sources:f.sources},randomUUID());
 assert.equal(Object.hasOwn(f.saved(),'citation_sources'),false);
});

test('HTTP citation metadata requires source-read scope and sync preserves its existing scope gate',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-citation-provenance-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('http-citations@synthetic.invalid','synthetic-password').id;
 const original=app.store.createRecord(user,{text:'SYNTHETIC_EXACT_CITATION_QUOTE'},'original');
 const sources=app.store.validateSources(user,[{record_id:original.id,version:1,quote:original.text}]);
 const message=app.store.insertMessage(user,{text:'Synthetic sourced reply.',sources},'assistant');
 const stamp=new Date().toISOString(),input={note_grounding:true,sources};
 app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(randomUUID(),user,message.conversation_id,JSON.stringify(input),message.id,stamp,stamp);
 app.store.event(user,'message',message.id,app.store.message(app.store.db.prepare('SELECT * FROM messages WHERE id=?').get(message.id)));
 const request=async(path,scopes)=>{const token=app.store.issueSession(user,{kind:'api',scopes}).token;const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{headers:{Authorization:'Bearer '+token}});return {status:response.status,body:await response.json()};};
 for(const scopes of [['messages:read'],['messages:read','space:read']]){
  const result=await request('/messages',scopes);assert.equal(result.status,200);
  assert.deepEqual(result.body.messages[0].citation_sources,[]);
  assert.equal(result.body.messages[0].citation_sources_redacted,true);
 }
 const full=await request('/messages',['messages:read','records:read']);
 assert.deepEqual(full.body.messages[0].citation_sources,sources);
 assert.deepEqual(full.body.messages[0].sources,sources);
 const narrowSync=await request('/sync?cursor=0',['messages:read']);assert.equal(narrowSync.status,403);
 const sync=await request('/sync?cursor=0',['messages:read','records:read']);assert.equal(sync.status,200);
 assert.ok(sync.body.changes.some(change=>change.entity==='message'&&change.data.citation_sources?.[0]?.quote===original.text));
});
