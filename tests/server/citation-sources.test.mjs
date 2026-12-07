import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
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
 const input={note_grounding:true,sources:[ref(1)],context_sources:[ref(2),ref(5)],citation_context_sources:[ref(2)],tool_state:{requests:[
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

test('real retained cloud and remote history keep candidate dependencies separate from inspected citation proof',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-retained-citations-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 for(const tool of ['tormie_notes_search','tormie_notes_read']){
  const user=app.store.createUser(tool+'@synthetic.invalid','synthetic-password').id;
  grantSyntheticProcessing(app,user);
  const record=app.store.createRecord(user,{text:'Synthetic retained source for '+tool},'source');
  const sources=app.store.validateSources(user,[{record_id:record.id,version:1,quote:record.text}]);
  const conversation=app.agents.sharedConversation(user);
  const first=app.store.insertMessage(user,{conversation_id:conversation.id,text:'Find a source.'},'user');
  const reply=app.store.insertMessage(user,{conversation_id:first.conversation_id,text:'Synthetic prior reply.',sources},'assistant');
  const firstID=randomUUID(),stamp=new Date().toISOString(),sequence=Number(app.store.db.prepare('SELECT rowid AS seq FROM messages WHERE id=?').get(first.id).seq);
  const input={agent_id:'tormie',message_sequence:sequence,sources:[],context_sources:[],memory_manifest:[],card_record_sources:sources,note_grounding:true,tool_state:{requests:[receipt(tool,tool==='tormie_notes_read'?{ref:sources[0],text:record.text}:{items:[{ref:sources[0],preview:record.text}]},{connection_id:'tormie_cards'})]}};
  app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(firstID,user,first.conversation_id,JSON.stringify(input),reply.id,stamp,stamp);
  const next=app.store.insertMessage(user,{conversation_id:first.conversation_id,text:'Continue that thought.'},'user');
  const created=app.runs.insert(user,{kind:'conversation',conversation_id:first.conversation_id,message_id:next.id});
  app.store.db.prepare("UPDATE runs SET status='running',lease='citation-regression' WHERE id=?").run(created.id);
  const row=app.runs.owned(user,created.id),frozen=JSON.parse(row.input),compiled=app.runs.context(row,frozen);
  assert.equal(frozen.context_sources.some(ref=>ref.record_id===record.id),true,'the unchanged permission dependency must remain protected');
  const expected=tool==='tormie_notes_read'?sources.map(ref=>ref.record_id):[];
  assert.deepEqual(compiled.historical_citation_sources.map(ref=>ref.record_id),expected);
  assert.deepEqual(frozen.citation_context_sources.map(ref=>ref.record_id),expected);
  assert.deepEqual(projectCitationSources({sources,input:frozen}).map(ref=>ref.record_id),expected);
  const admission={...app.agents.contexts.state(user,first.conversation_id),agent_id:'tormie'};
  const history=app.remoteChat.history(user,first.conversation_id,null,admission);
  assert.deepEqual(history.find(message=>message.role==='assistant').citation_sources.map(ref=>ref.record_id),expected);
  assert.deepEqual(admission.citation_context_sources.map(ref=>ref.record_id),expected);
  assert.deepEqual(projectCitationSources({sources,input:{remote_chat:true},remotePayload:{history}}).map(ref=>ref.record_id),expected);
 }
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

test('canonical cloud receipts and rich read batches project only text actually returned',()=>{
 const sources=Array.from({length:7},(_,index)=>ref(index+1));
 const input={note_grounding:true,tool_state:{requests:[
  receipt('tormie_notes_read',{structuredContent:{data:{ref:ref(1),text:'Cloud inspected original.'}}},{connection_id:'tormie_cards'}),
  receipt('tormie_notes_read',{items:[{ref:ref(2),text:'Inspected batch member.'},{ref:ref(3),metadata:{}},{ref:ref(4),text:'Failed member.',error:'unavailable'},{ref:ref(5),coordinate:'derived_transcript',text:'Conflicting layer.'},{ref:ref(7),text:' \n'}],next_requests:[ref(6)]},{connection_id:'tormie_cards'})
 ]}};
 assert.deepEqual(projectCitationSources({sources,input}),sources.slice(0,2));
 assert.deepEqual(projectCitationSources({sources,input:{remote_chat:true},remoteCalls:[{name:'tormie_notes_read',status:'complete',result:{items:[{ref:ref(2),text:'Remote inspected batch.'}],next_requests:[ref(3)]}}]}),[sources[1]]);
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

test('HTTP citation metadata preserves source-bound conversation and sync scope gates',async t=>{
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
  const result=await request('/messages',scopes);assert.equal(result.status,403);
  assert.equal(JSON.stringify(result.body).includes(original.text),false,'a source-bound conversation cannot disclose citation bodies without records:read');
 }
 const full=await request('/messages',['messages:read','records:read']);
 assert.deepEqual(full.body.messages[0].citation_sources,sources);
 assert.deepEqual(full.body.messages[0].sources,sources);
 const narrowSync=await request('/sync?cursor=0',['messages:read']);assert.equal(narrowSync.status,403);
 const sync=await request('/sync?cursor=0',['messages:read','records:read']);assert.equal(sync.status,200);
 assert.ok(sync.body.changes.some(change=>change.entity==='message'&&change.data.citation_sources?.[0]?.quote===original.text));
});

test('HTTP exact record versions preserve immutable sources and record read boundaries', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-exact-record-http-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }) });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const root = `http://127.0.0.1:${server.address().port}/api/v1`;
  const owner = app.store.createUser('exact-record-owner@synthetic.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('exact-record-peer@synthetic.invalid', 'synthetic-password').id;
  const ownerToken = app.store.issueSession(owner).token;
  const peerToken = app.store.issueSession(peer).token;
  const readToken = app.store.issueSession(owner, { kind: 'api', scopes: ['records:read'] }).token;
  const narrowToken = app.store.issueSession(owner, { kind: 'api', scopes: ['messages:read'] }).token;
  const writeToken = app.store.issueSession(owner, { kind: 'api', scopes: ['records:write'] }).token;
  const readWriteToken = app.store.issueSession(owner, { kind: 'api', scopes: ['records:read', 'records:write'] }).token;
  const read = async (path, token) => {
    const response = await fetch(root + path, { headers: { Authorization: 'Bearer ' + token } });
    return { status: response.status, body: await response.json() };
  };
  const original = app.store.createRecord(owner, { text: 'Synthetic original words.' }, 'original');
  app.store.updateRecord(owner, original.id, { text: 'Synthetic revised words.', expected_version: 1 }, 'update');
  const expected = app.store.getRecord(owner, original.id).versions[0];
  const recordPath = '/records/' + original.id;
  const versionPath = recordPath + '/versions/1';
  const versionsPath = recordPath + '/versions';
  const restoreText = async token => {
    const response = await fetch(root + recordPath + '/text-restoration', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': 'history-restore' },
      body: JSON.stringify({ restore_text_from_version: 1, expected_version: 2 }),
    });
    return { status: response.status, body: await response.json() };
  };

  const result = await read(versionPath, ownerToken);
  assert.equal(result.status, 200);
  const versionResponse = { record: expected, current: { version: 2, coordinate: 'original_text' },
    edit_capabilities: { replace_metadata_tags: true } };
  assert.deepEqual(result.body, versionResponse);
  assert.equal((await read(recordPath, ownerToken)).body.versions.length, 2);
  assert.deepEqual(await read(versionPath, readToken), { status: 200, body: versionResponse });
  assert.equal((await read(versionPath, narrowToken)).status, 403);
  assert.equal((await read(versionPath, peerToken)).status, 404);
  assert.equal((await read(recordPath + '/versions/3', ownerToken)).status, 404);
  assert.equal((await read(recordPath + '/versions/9007199254740992', ownerToken)).status, 400);
  const index = await read(versionsPath, ownerToken);
  assert.equal(index.status, 200);
  assert.deepEqual(index.body, { record: (await read(recordPath, ownerToken)).body.record, current_version: 2, versions: [2, 1], next_before_version: null });
  assert.deepEqual((await read(versionsPath + '?before_version=2', readToken)).body, { current_version: 2, versions: [1], next_before_version: null });
  assert.equal((await read(versionsPath + '?before_version=0', ownerToken)).status, 400);
  assert.equal((await read(versionsPath + '?before_version=2&before_version=1', ownerToken)).status, 400);
  assert.equal((await read(versionsPath, narrowToken)).status, 403);
  assert.equal((await read(versionsPath, peerToken)).status, 404);
  assert.equal((await restoreText(readToken)).status, 403);
  assert.equal((await restoreText(writeToken)).status, 403);
  assert.equal((await restoreText(peerToken)).status, 404);

  const audio = app.store.createRecord(owner, {
    kind: 'audio', text: 'Synthetic transcript words.', meta: { source: 'ios', transcript: { derived: true } },
  }, 'legacy-transcript');
  const derived = await read('/records/' + audio.id + '/versions/1', ownerToken);
  assert.equal(derived.status, 200);
  assert.equal(derived.body.current.coordinate, 'derived_transcript');

  const exclusion = app.library.propose(owner, { operation: 'exclude_source', target_id: original.id, expected_revision: 2 }, 'exclude');
  app.library.confirm(owner, exclusion.id, 'confirm');
  assert.equal((await read(versionPath, readToken)).status, 404);
  assert.equal((await read(versionsPath, readToken)).status, 404);
  assert.equal((await read(versionPath, ownerToken)).status, 200);
  assert.equal((await restoreText(readWriteToken)).status, 404);
  const restored = await restoreText(ownerToken);
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body.record.meta.text_restoration, { from_version: 1, to_version: 3 });
  assert.equal(restored.body.record.text, expected.text);
  app.store.deleteRecord(owner, original.id, { expected_version: 3 }, 'trash');
  assert.equal((await restoreText(ownerToken)).status, 409);
  assert.equal((await read(versionPath, ownerToken)).status, 404);
  assert.equal((await read(versionsPath, ownerToken)).status, 404);
});

test('HTTP related notes admits an explicit owned version and returns bounded read-only source excerpts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-related-http-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await app.close(); rmSync(directory, { recursive: true, force: true });
  });
  const user = app.store.createUser('related-http@synthetic.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('related-peer@synthetic.invalid', 'synthetic-password').id;
  const token = app.store.issueSession(user).token;
  const peerToken = app.store.issueSession(peer).token;
  const apiToken = app.store.issueSession(user, { kind: 'api', scopes: ['records:read'] }).token;
  const add = (user, text, key) => app.store.createRecord(user, { text }, key);
  const seed = add(user, 'Agent金额审批旧方案：先审批再支付，避免账单风险。', 'seed');
  const related = add(user, 'MVP只在转账或支付前要求人工审批，金额计算不用审批。', 'related');
  const excluded = add(user, '不应显示的合成金额审批和支付。', 'excluded');
  add(peer, '另外一个账号的金额审批。', 'peer');
  app.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user, excluded.id, new Date().toISOString());
  app.store.updateRecord(user, seed.id, { expected_version: 1, text: '新版本只讨论室内盆栽。' }, 'edit-seed');
  const status = app.store.db.prepare('SELECT count(*) n FROM changes').get().n;
  const request = async (suffix, authorization = token) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + suffix,
      { headers: { Authorization: 'Bearer ' + authorization } });
    return { status: response.status, body: await response.json() };
  };
  const path = '/records/' + seed.id + '/related';
  const explicit = path + '?version=1&coordinate=original_text';
  assert.equal((await request('/config')).body.capabilities.related_note_sources, true);
  const result = await request(explicit);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.items.map(item => [item.ref.record_id, item.ref.version, item.preview]), [[related.id, 1, related.text]]);
  assert.match(result.body.items[0].ref.source_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.body.items[0].matched_terms.sort(), ['审批', '支付', '金额'].sort());
  assert.equal((await request(explicit, peerToken)).status, 404);
  assert.equal((await request(explicit, apiToken)).status, 403);
  assert.equal((await request(path + '?version=1&version=2')).status, 400);
  assert.equal((await request(path + '?version=1&coordinate=other')).status, 400);
  assert.equal((await request(path + '?version=99')).status, 409);
  assert.equal((await request('/records/' + excluded.id + '/related?version=1')).status, 404);
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM changes').get().n, status);
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM runs').get().n, 0);
});
