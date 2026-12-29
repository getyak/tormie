import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { sha } from '../../server/store.mjs';
import { CARD_TOOL_NAMES } from '../../packages/knowledge/card-schema.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

const { TORMIE_EVAL_DSH_NODE: node, TORMIE_EVAL_DSH_BIN: bin, TORMIE_EVAL_DSH_ARTIFACT: artifact } = process.env;
const ready = !!(node && bin && artifact);

async function fixture(t, fetchImpl, loopback=false, extra={}) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-dsh-insights-'));
  const config = configuration({ ...extra, TORMIE_DATA_DIR: directory, ...(fetchImpl ? {
    TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-provider-key', TORMIE_AI_TIMEOUT_MS: '10000',
    TORMIE_DSH_NODE: node, TORMIE_DSH_BIN: bin, TORMIE_DSH_SCRATCH: artifact
  } : {}) });
  if(loopback)config.connections={...config.connections,test_network:{allow_loopback:true}};
  let app = createApplication({ config, fetchImpl });
  const host = createServer((req,res)=>app.handle(req,res));
  const restart=async()=>{
    await app.close();
    app=createApplication({config,fetchImpl});
    return app;
  };
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => host.close(resolve));
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const user = app.store.createUser('dsh-owner@example.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('dsh-peer@example.invalid', 'synthetic-password').id;
  grantSyntheticProcessing(app, user);
  const token = app.store.issueSession(user).token;
  const request = async (path, body, method = body ? 'POST' : 'GET', terminalToken) => {
    const response = await fetch('http://127.0.0.1:' + host.address().port + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + (terminalToken || token), 'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(), ...(extra.TEST_VIEW?{'X-Tormie-Answer-View':'1'}:{}), ...(extra.TEST_CARDS?{'X-Tormie-Schedule-Cards':'1'}:{}), 'X-Tormie-Chat-Tools': terminalToken ? 'read' : '1' },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, ...await response.json() };
  };
  return { app, user, peer, request, restart };
}

test('the built-in Tormie Agent defaults to the whole library and honors saved choices', async t => {
  const { app, user, request } = await fixture(t);
  const route = '/agents/tormie/card-tools';
  // Old independent history/connection edits could save an Agent manifest
  // before a card policy was ever written.
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(
    user, 'tormie', 1, 'custom', JSON.stringify({ connections: [{ id: 'account-conversations',
      tools: [], autoApprovedTools: [] }], skills: [], links: [] }));
  const effective = await request('/agents/tormie/capabilities');
  assert.equal(effective.status, 200);
  assert.ok(effective.manifest.connections.some(connection => connection.id === 'tormie-cards'));
  const { grant } = await request(route);
  assert.equal(grant.enabled, true);
  assert.deepEqual(grant.scope, { kind: 'library' });
  assert.deepEqual(new Set(grant.tools), new Set(CARD_TOOL_NAMES));
  assert.equal(grant.allow_collection_save, true);
  const saved = await request(route, { expected_generation: grant.generation, enabled: false,
    scope: { kind: 'selected', refs: [] }, tools: [], allow_collection_save: false }, 'PATCH');
  assert.equal(saved.status, 200);
  assert.equal((await request(route)).grant.enabled, false);
  const custom = app.agents.create(user, { name: 'Synthetic custom Agent' }, randomUUID());
  assert.equal((await request('/agents/' + custom.id + '/card-tools')).grant.enabled, true);
});

test('existing Tormie accounts without a saved grant inherit the full library', async t => {
  const { app, user, peer, request } = await fixture(t);
  const policy = { enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false };
  const setup = { connections: [], skills: [], links: [{ id: 'reference', label: 'Reference', url: 'https://example.com/reference' }] };
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)')
    .run(user, 'tormie', 2, 'custom', JSON.stringify(setup));
  const { grant } = await request('/agents/tormie/card-tools');
  assert.equal(grant.enabled, true);
  assert.equal(grant.generation, 0);
  assert.deepEqual(grant.scope, { kind: 'library' });
  assert.deepEqual(new Set(grant.tools), new Set(CARD_TOOL_NAMES));
  const { setup: effective, manifest, revision } = await request('/agents/tormie/capabilities');
  assert.equal(revision, 3);
  const stale = await request('/agents/tormie/capabilities', { expected_revision: 2, mode: 'custom', setup }, 'PATCH');
  assert.equal(stale.status, 409);
  assert.deepEqual(effective.links, setup.links);
  const builtIn = manifest.connections.find(connection => connection.id === 'tormie-cards');
  assert.deepEqual(new Set(builtIn?.tools.map(tool => tool.name)), new Set(CARD_TOOL_NAMES));
  assert.ok(!builtIn.autoApprovedTools.includes('tormie_collection_save'));

  const updated = await request('/agents/tormie/capabilities', {
    expected_revision: revision, mode: 'custom', setup: { ...effective, links: [] }
  }, 'PATCH');
  assert.equal(updated.status, 200);
  assert.equal(updated.revision, revision + 1);
  assert.equal((await request('/agents/tormie/card-tools')).grant.generation, grant.generation);
  const saved = await request('/agents/tormie/card-tools', { ...policy, expected_generation: grant.generation }, 'PATCH');
  assert.equal(saved.status, 200);
  assert.equal((await request('/agents/tormie/card-tools')).grant.enabled, false);
  const now = await request('/agents/tormie/capabilities');
  assert.equal(now.revision, revision + 2);
  assert.ok(!now.manifest.connections.some(c => c.id === 'tormie-cards'));
  assert.equal(app.runs.cardTools.snapshot(peer, 'tormie').enabled, true);
});

test('old explicit revocations and selected-note grants survive the built-in default', async t => {
  const { app, user, peer, request } = await fixture(t);
  const disabled = { enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false };
  const record = app.store.createRecord(peer, { text: 'Synthetic permitted note.' }, randomUUID());
  const limited = { enabled: true, tools: ['tormie_notes_read'],
    scope: { kind: 'selected', refs: [{ record_id: record.id, version: record.version }] }, allow_collection_save: false };
  const saveOldPolicy = app.store.db.prepare('INSERT INTO agent_card_tool_policies VALUES(?,?,?,?,?)');
  const saveOldSetup = app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)');
  for (const [owner, grant] of [[user, disabled], [peer, limited]]) {
    saveOldPolicy.run(owner, 'tormie', 2, JSON.stringify(grant), new Date().toISOString());
    const connections = grant.enabled ? [{ id: 'tormie-cards', tools: grant.tools,
      scope: 'selected', autoApprovedTools: grant.tools, allowCollectionSave: false }] : [];
    saveOldSetup.run(owner, 'tormie', 2, 'custom', JSON.stringify({ connections, skills: [], links: [] }));
  }
  assert.deepEqual((await request('/agents/tormie/card-tools')).grant, { ...disabled, generation: 2 });
  assert.equal((await request('/agents/tormie/capabilities')).manifest.connections.length, 0);
  assert.deepEqual(app.runs.cardTools.snapshot(peer, 'tormie'), { ...limited, generation: 2 });
  const card = app.capabilities.getAgent(peer, 'tormie').manifest.connections[0];
  assert.deepEqual(card.tools.map(tool => tool.name), limited.tools);
  assert.equal(card.scope, 'selected');
  assert.equal(card.allowCollectionSave, false);

  app.store.db.prepare('DELETE FROM agent_card_tool_policies WHERE user_id=? AND agent_id=?').run(user, 'tormie');
  app.store.db.prepare("UPDATE agent_capability_selection SET mode='none' WHERE user_id=? AND agent_id=?").run(user, 'tormie');
  assert.deepEqual((await request('/agents/tormie/card-tools')).grant, { ...disabled, generation: 0 });
  assert.equal((await request('/agents/tormie/capabilities')).mode, 'none');
});

test('an old shared configuration keeps built-in note defaults through unrelated edits', async t => {
  const { app, user, request } = await fixture(t);
  const cards = { id: 'tormie-cards', tools: [], autoApprovedTools: [], scope: 'selected' };
  const setup = { connections: [cards], skills: [], links: [] };
  app.store.db.prepare('INSERT INTO workspace_capability_setup VALUES(?,?,?)').run(user, 1, JSON.stringify(setup));
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(user, 'tormie', 1, 'workspace', JSON.stringify(setup));
  const prior = await request('/agents/tormie/capabilities');
  assert.equal(prior.mode, 'workspace');
  assert.deepEqual(prior.setup.connections[0].tools, CARD_TOOL_NAMES);
  const changed = await request('/workspace-setup', {
    expected_revision: 1, setup: { ...setup, connections: [], links: [{ id: 'reference', label: 'Reference', url: 'https://example.com/reference' }] }
  }, 'PATCH');
  assert.equal(changed.status, 200);
  const after = await request('/agents/tormie/capabilities');
  assert.equal(after.mode, 'workspace');
  assert.equal(after.revision, prior.revision + 1);
  assert.equal(after.setup.links.length, 1);
  assert.deepEqual(after.setup.connections[0].tools, CARD_TOOL_NAMES);
  const converted = await request('/agents/tormie/capabilities', {
    expected_revision: after.revision, mode: 'custom', setup: { connections: [], skills: [], links: after.setup.links }
  }, 'PATCH');
  assert.equal(converted.status, 200);
  assert.equal(converted.setup.connections.length, 0);
  assert.equal(converted.revision, after.revision + 1);
  assert.equal((await request('/agents/tormie/card-tools')).grant.enabled, false);
});

function events(content, stop) {
  const text = content.type === 'text';
  const blocks = [
    ['message_start', { message: { id: randomUUID(), type: 'message', role: 'assistant',
      model: 'deepseek-flash', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
    ['content_block_start', { index: 0, content_block: { ...content, ...(text ? { text: '' } : { input: {} }) } }],
    ['content_block_delta', { index: 0, delta: text ? { type: 'text_delta', text: content.text }
      : { type: 'input_json_delta', partial_json: JSON.stringify(content.input) } }],
    ['content_block_stop', { index: 0 }],
    ['message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }],
    ['message_stop', {}]
  ];
  return new Response(blocks.map(([type, value]) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...value }) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
}

test('native DSH profile loads selected portable Skills and accepts a scoped answer', {skip:!ready},async t=>{
  const bodies=[];
  const {app,user,request}=await fixture(t,async(_url,{body})=>{
    bodies.push(JSON.parse(body));
    const call=(name,input)=>events({type:'tool_use',name,id:'call_'+bodies.length,input},'tool_use');
    if(bodies.length===1)return call('skill',{name:'travel-guide'});
    if(bodies.length===2)return call('mcp__tormie__tormie_skill_resource',{name:'travel-guide',path:'references/example.md'});
    if(bodies.length===3)return call('todo_write',{todos:[{content:'Choose month',status:'in_progress'}]});
    if(bodies.length===4)return call('ask_user_question',{questions:[{id:'month',question:'Choose month',options:[{label:'June'},{label:'July'}]}]});
    return events({type:'text',text:'Synthetic review ready.'},'end_turn');
  });
  app.config.ai.timeout_ms=90000;
  const library=app.capabilities;
  const skill=library.skills.create(user,{name:'Travel guide',instructions:'SYNTHETIC_GUIDE read references/example.md',
    resources:[{path:'references/example.md',text:'SYNTHETIC_EXAMPLE'}]},randomUUID());
  const previous=library.getAgent(user,'tormie');
  library.saveAgent(user,'tormie',{mode:'custom',expected_revision:previous.revision,
    setup:{...previous.setup,skills:[{id:skill.id,version:skill.version}]}},randomUUID());
  const sent=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'Help with my trip',
    dsh_interactive:true,context_timezone:'Asia/Singapore'});
  assert.equal(sent.status,201,JSON.stringify(sent.error));
  const path='/runs/'+sent.run.id;
  let run,answered=false;
  const until=Date.now()+100000;
  while(Date.now()<until){
    ({run}=await request(path));
    if(['complete','failed'].includes(run.status))break;
    if(run.question && !answered){
      assert.equal(run.todos[0].content,'Choose month');
      const id=run.question.id;
      assert.equal((await request(path+'/answer',{id,answers:[{id:'month',selected:['May']}]})).status,400);
      const reply={id,answers:[{id:'month',selected:['June']}]};
      assert.equal((await request(path+'/answer',reply)).status,200);
      assert.equal((await request(path+'/answer',reply)).status,409);
      answered=true;
    }
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  assert.equal(run.status,'complete',JSON.stringify(run.error));
  assert.ok(answered);
  assert.match(JSON.stringify(bodies[0]),/Asia\/Singapore/);
  assert.match(JSON.stringify(bodies[0]),/travel-guide/);
  assert.doesNotMatch(JSON.stringify(bodies[0]),/SYNTHETIC_GUIDE|SYNTHETIC_EXAMPLE|tormie_skill_read|tormie_skills_list/);
  assert.match(JSON.stringify(bodies[1].messages),/SYNTHETIC_GUIDE/);
  assert.match(JSON.stringify(bodies[2].messages),/SYNTHETIC_EXAMPLE/);
  assert.match(JSON.stringify(bodies[4].messages.at(-1)),/June/);
  const saved=JSON.parse(app.runs.owned(user,run.id).input);
  assert.equal(saved.capability_evidence.skills[0].hash,skill.hash);
});

test('DSH checkpoints resume once, compact privately and reset on revocation', {skip:!ready},async t=>{
  const bodies=[];
  const {app,user,request}=await fixture(t,async(_url,{body})=>{
    bodies.push(JSON.parse(body));
    if(bodies.length===2)return Response.json({error:{type:'invalid_request_error',message:'maximum context length exceeded'}},{status:400});
    return events({type:'text',text:bodies.length===3?'PRIVATE_SYNTHETIC_SUMMARY':'Synthetic answer.'},'end_turn');
  });
  const conversation_id=app.agents.sharedConversation(user).id;
  async function send(text){
    const sent=await request('/messages',{conversation_id,text});
    assert.equal(sent.status,201);
    for(let attempt=0;attempt<500;attempt++){
      const {run}=await request('/runs/'+sent.run.id);
      if(run.status==='complete')return run;
      assert.notEqual(run.status,'failed',JSON.stringify(run.error));
      await new Promise(resolve=>setTimeout(resolve,35));
    }
    assert.fail('DSH did not finish');
  }
  for(let index=0;index<22;index++)
    app.store.createMessage(user,{conversation_id,text:'SYNTHETIC_HISTORY_'+index},randomUUID());
  const first=await send('FIRST_SYNTHETIC_MESSAGE');
  assert.equal(first.metrics.summarized_messages,0);
  assert.match(JSON.stringify(bodies[0].messages),/SYNTHETIC_HISTORY_0/);
  assert.equal(first.metrics.dsh_resumed,false);
  const second=await send('SECOND_SYNTHETIC_MESSAGE');
  assert.equal(second.metrics.dsh_resumed,true);
  assert.equal(second.metrics.dsh_compactions,1);
  assert.equal(second.metrics.history_messages,1);
  assert.doesNotMatch(JSON.stringify(second),/PRIVATE_SYNTHETIC_SUMMARY/);
  assert.match(JSON.stringify(bodies.at(-1).messages),/PRIVATE_SYNTHETIC_SUMMARY/);
  const count=()=>app.store.db.prepare('SELECT count(*) AS total FROM dsh_checkpoints WHERE user_id=? AND snapshot IS NOT NULL').get(user).total;
  assert.equal(count(),1);
  const route='/agents/tormie/card-tools';
  const {grant}=await request(route);
  const saved=await request(route,{expected_generation:grant.generation,enabled:false,
    scope:{kind:'selected',refs:[]},tools:[],allow_collection_save:false},'PATCH');
  assert.equal(saved.status,200);
  assert.equal(count(),0);
  const third=await send('THIRD_SYNTHETIC_MESSAGE');
  assert.equal(third.metrics.dsh_resumed,false);
  assert.doesNotMatch(JSON.stringify(bodies.at(-1)),/PRIVATE_SYNTHETIC_SUMMARY/);
  app.store.db.prepare("UPDATE dsh_checkpoints SET snapshot=X'00' WHERE user_id=?").run(user);
  const recovered=await send('SYNTHETIC_RECOVERY');
  assert.equal(recovered.metrics.dsh_resumed,false);
  assert.equal(count(),1);
  const privacy=app.store.privacy;
  privacy.update(user,{ai_processing:false,voice_transcription:true,disclosure_version:privacy.disclosure().version});
  assert.equal(count(),0);
});

test('saved Soul and Memory reach consecutive DSH chat turns from the same workspace', { skip: !ready }, async t => {
  const bodies = [];
  const { app, user, request } = await fixture(t, async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    return events({ type: 'text', text: 'Synthetic delivery confirmed.' }, 'end_turn');
  });
  const path = '/agents/tormie/workspace';
  const conversation_id = app.agents.sharedConversation(user).id;
  for (const version of ['FIRST', 'SECOND']) {
    const { workspace } = await request(path);
    const documents = {
      'SOUL.md': 'SYNTHETIC_SOUL_' + version,
      'MEMORY.md': '## Synthetic memory\n\nSYNTHETIC_MEMORY_' + version
    };
    const saved = await request(path, {
      expected_revision: workspace.revision,
      changes: Object.entries(documents).map(([path, content]) => ({
        op: 'replace', path, content,
        base_hash: workspace.files.find(file => file.path === path).hash
      }))
    }, 'PATCH');
    assert.equal(saved.status, 200, JSON.stringify(saved.error));
    const sent = await request('/messages', { text: 'Check my workspace context.', conversation_id });
    assert.equal(sent.status, 201, JSON.stringify(sent.error));
    let run;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      ({ run } = await request('/runs/' + sent.run.id));
      if (['complete', 'failed'].includes(run?.status)) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(run?.status, 'complete', JSON.stringify(run?.error));
    assert.equal(run.metrics.execution_engine, 'dsh');
    assert.equal(run.workspace_manifest.revision, saved.workspace.revision);
    const body = bodies.at(-1);
    const system = JSON.stringify(body.system);
    const inputs = JSON.stringify(body.messages);
    assert.ok(system.includes('SYNTHETIC_SOUL_' + version), 'Soul reaches the system instructions');
    assert.ok(inputs.includes('SYNTHETIC_MEMORY_' + version), 'Memory reaches the quoted context data');
    assert.doesNotMatch(system, /SYNTHETIC_MEMORY_/);
    if (version === 'SECOND') assert.doesNotMatch(JSON.stringify(body), /SYNTHETIC_(SOUL|MEMORY)_FIRST/);
    for (const file of Object.keys(documents)) {
      const admitted = run.workspace_manifest.files.find(entry => entry.path === file);
      assert.equal(admitted.status, 'included');
      assert.equal(admitted.hash, saved.workspace.files.find(entry => entry.path === file).hash);
    }
  }
  assert.equal(bodies.length, 2);
});

test('PRODUCT-23 DSH sends the exact opt-in same-day evidence on its first model request', {skip:!ready}, async t=>{
 let note;
 const bodies=[];
 const {app,user,request}=await fixture(t,async (_url,{body})=>{
  bodies.push(JSON.parse(body));
  return events({type:'text',text:`The same-day source was supplied. [Cited](#tormie-source/${note.id}/1/original_text)`},'end_turn');
 });
 const anchor=app.store.createRecord(user,{text:'SYNTHETIC_DSH_SELECTED_ORIGINAL',captured_at:'2026-11-25T12:00:00.000Z'},randomUUID());
 note=app.store.createRecord(user,{text:'SYNTHETIC_DSH_SAME_DAY_ORIGINAL',captured_at:'2026-11-28T18:00:00.000Z'},randomUUID());
 const omitted=app.store.createRecord(user,{text:'SYNTHETIC_DSH_NEXT_DAY_ORIGINAL',captured_at:'2026-11-29T17:00:00.000Z'},randomUUID());
 const conversation_id=app.agents.sharedConversation(user).id;
 const sent=await request('/messages',{text:'Compare this with the selected capture day.',conversation_id,
  sources:[{record_id:anchor.id,version:1}],reference_day:{date:'2026-11-29',timezone:'Asia/Shanghai'}});
 assert.equal(sent.status,201,JSON.stringify(sent.error));
 let run;
 const deadline=Date.now()+25000;
 while(Date.now()<deadline){
  ({run}=await request('/runs/'+sent.run.id));
  if(['complete','failed'].includes(run?.status))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(run.status,'complete',JSON.stringify(run.error));
 assert.equal(run.metrics.execution_engine,'dsh');
 assert.equal(run.grounding.state,'verified_sources');
 assert.equal(bodies.length,1);
 const envelope=JSON.stringify(bodies[0]);
 assert.ok(envelope.includes(anchor.text)&&envelope.includes(note.text)&&envelope.includes(note.id));
 assert.equal(envelope.includes(omitted.text),false);
 assert.equal(envelope.includes(omitted.id),false);
});

test('PRODUCT-24 DSH proposes once and a reviewed local write needs no second model request', {skip:!ready}, async t=>{
 const modelRequests=[];
 const {app,user,request}=await fixture(t,async (_url,{body})=>{
  const payload=JSON.parse(body);modelRequests.push(payload);
  const tool=payload.tools.find(item=>item.name.endsWith('__tormie_create_note'));
  assert.ok(tool);
  return events({type:'tool_use',id:'synthetic-note-draft',name:tool.name,input:{text:'Synthetic DSH draft.'}},'tool_use');
 });
 const conversation_id=app.agents.sharedConversation(user).id;
 const sent=await request('/messages',{text:'Please draft a new note to review.',conversation_id,note_create_review:true});
 assert.equal(sent.status,201,JSON.stringify(sent.error));
 let pending;
 const deadline=Date.now()+25000;
 while(Date.now()<deadline){
  ({run:pending}=await request('/runs/'+sent.run.id));
  if(['awaiting_approval','complete','failed'].includes(pending?.status))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(pending.status,'awaiting_approval',JSON.stringify(pending.error));
 assert.equal(app.store.listRecords(user).total,0);
 const edited='Synthetic DSH approved original, edited by the person.';
 const decision=await request(`/runs/${pending.id}/tools/${pending.tool_requests[0].id}/decision`,{
  approved:true,confirmation:{type:'note_create',text:edited}});
 assert.equal(decision.status,200,JSON.stringify(decision.error));
 assert.equal(decision.run.status,'complete');
 assert.equal(decision.run.tool_requests[0].status,'complete');
 const replyChanges=app.store.sync(user).changes.filter(change=>change.entity==='message'&&change.id===decision.run.message_id);
 assert.equal(replyChanges.length,1);
 assert.equal(modelRequests.length,1);
 assert.equal(JSON.stringify(modelRequests).includes(edited),false);
 assert.deepEqual(app.store.listRecords(user).records.map(note=>note.text),[edited]);
});

test('DSH preserves one full original and three sections of a longer search hit on the wire',{skip:!ready},async t=>{
  const bodies=[];
  const {app,user,request}=await fixture(t,async(_url,{body})=>{
    bodies.push(JSON.parse(body));
    if(bodies.length===1)return events({type:'tool_use',id:'search',name:'mcp__tormie__tormie_notes_search',
      input:{query:'通讯录'}},'tool_use');
    return events({type:'text',text:'限同学查阅。[原文](#tormie-source/'+short.id+'/1/original_text)'},'end_turn');
  });
  const add=text=>app.store.createRecord(user,{text},randomUUID());
  const short=add('通讯录只给同学看。'+'同意。'.repeat(500)+'仅限本班。');
  add('开始时打算公开。'+'去看候鸟。'.repeat(2400)+'中途修改通讯录。'+'走回家。'.repeat(2800)+'最后撤销公开。');
  const submitted=await request('/messages',{text:'我怎么决定谁能看？',agent_id:'tormie',request_ai:true,
    conversation_id:app.store.primaryConversation(user).id});
  let run;
  for(let i=0;i<300;i++){
    ({run}=await request('/runs/'+submitted.run.id));
    if(['complete','failed'].includes(run.status))break;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.equal(run.status,'complete',JSON.stringify(run.error));
  assert.equal(bodies.length,2);
  const wire=JSON.stringify(bodies[1].messages);
  for(const phrase of [short.text,'开始时打算公开','中途修改通讯录','最后撤销公开','unread_ranges','exact_text'])
    assert.ok(wire.includes(phrase),phrase.slice(0,20));
  assert.deepEqual(run.tool_requests.map(r=>r.tool),['tormie_notes_search']);
  assert.equal(run.grounding.state,'verified_sources');
});

test('the production DSH route serves Search Ask AI, exact card discussion, sidebar chat and card feedback',
  { skip: !ready }, async t => {
    let expected, failure, calls = 0;
    const models = [];
    const { app, user, peer, request } = await fixture(t, async (url, init) => {
      try {
        assert.equal(String(url), 'https://api.deepseek.com/anthropic/v1/messages');
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'deepseek-flash');
        models.push(body);
        const input = JSON.stringify(body.messages);
        assert.match(input, expected.question);
        assert.doesNotMatch(input, /SYNTHETIC_FOREIGN_NOTE|SYNTHETIC_NEWER_ANCHOR/);
        if (expected.anchor) assert.match(input, /SYNTHETIC_FROZEN_ANCHOR/);
        calls++;
        if (expected.feedback) {
          assert.equal(body.tools?.length ?? 0, 0);
          return events({ type: 'text', text: 'This note records the original version.' }, 'end_turn');
        }
        if (calls === 1) {
          const names=new Set(body.tools.map(t=>t.name.replace(/^mcp__tormie__/,'')));
          for(const entry of ['web_search','web_fetch','search_tools','tormie_call_tool','tormie_notes_read','tormie_notes_stats'])
            assert.ok(names.has(entry),entry);
          assert.equal(names.has('tormie_notes_related'),!!(expected.anchor || expected.search));
          assert.equal(names.has('tormie_notes_on_date'),!!expected.search);
          assert.ok(!names.has('tormie_notes_compare_versions'));
          const direct = body.tools.find(tool => tool.name === 'mcp__tormie__tormie_notes_search');
          assert.ok(direct);
          return events({ type: 'tool_use', id: 'search', name: direct.name,
            input: { query: 'SYNTHETIC_SHARED_TOKEN' } }, 'tool_use');
        }
        if (calls === 2) {
          assert.match(input, new RegExp(expected.note.id));
          assert.doesNotMatch(input, new RegExp(expected.foreign.id));
          return events({ type: 'tool_use', id: 'read', name: 'mcp__tormie__tormie_notes_read',
            input: { record_id: expected.note.id, version: 1 } }, 'tool_use');
        }
        assert.match(input, /SYNTHETIC_EXACT_SOURCE/);
        if (expected.reaction && calls === 3) return events({ type: 'tool_use', id: 'react',
          name: 'mcp__tormie__react_to_current_message', input: { emoji: '👍' } }, 'tool_use');
        return events({ type: 'text', text: 'Found it. [Exact source](#tormie-source/' +
          expected.note.id + '/1/original_text)' }, 'end_turn');
      } catch (error) { failure = error; throw error; }
    });
    const note = app.store.createRecord(user, { text: 'SYNTHETIC_SHARED_TOKEN SYNTHETIC_EXACT_SOURCE' }, randomUUID());
    const foreign = app.store.createRecord(peer, { text: 'SYNTHETIC_SHARED_TOKEN SYNTHETIC_FOREIGN_NOTE' }, randomUUID());
    const anchor = app.store.createRecord(user, { text: 'SYNTHETIC_FROZEN_ANCHOR' }, randomUUID());
    app.store.updateRecord(user, anchor.id, { expected_version: 1, text: 'SYNTHETIC_NEWER_ANCHOR' }, randomUUID());
    const primary = app.store.primaryConversation(user).id;
    const verify = async ({ path = '/messages', text, search, card, feedback, reaction }) => {
      calls = 0;
      expected = { note, foreign, question: feedback ? /SYNTHETIC_FEEDBACK_ANCHOR/ : new RegExp(text), anchor: card, search, feedback, reaction };
      const requestBody = feedback ? { expected_version: 1 }
        : { text, agent_id: 'tormie', request_ai: true, allow_reaction: true,
          ...(search ? { note_research: true } : {}),
          ...(card ? { card_context: { record_id: anchor.id, version: 1 } } : { conversation_id: primary }) };
      const submitted = await request(path, requestBody);
      assert.ok(submitted.run?.id, JSON.stringify(submitted));
      let result;
      for (let i = 0; i < 200; i++) {
        ({ run: result } = await request('/runs/' + submitted.run.id));
        if (['complete', 'failed'].includes(result?.status)) break;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      if (failure) throw failure;
      assert.equal(result?.status, 'complete', JSON.stringify(result?.error));
      assert.equal(result.metrics.execution_engine, 'dsh');
      if (!feedback) {
        assert.deepEqual(result.tool_requests.map(tool => tool.status), ['complete', 'complete']);
        assert.match(result.partial_text, new RegExp(note.id));
        assert.equal(result.grounding.state, 'verified_sources');
        if (reaction) assert.equal(result.metrics.reaction_tool_calls, 1);
      }
    };
    await verify({ text: 'SYNTHETIC_SEARCH_ASK_AI', search: true });
    await verify({ text: 'SYNTHETIC_CARD_DISCUSSION', card: true });
    await verify({ text: 'SYNTHETIC_SIDEBAR_CHAT', reaction: true });
    const feedback = app.store.createRecord(user, { text: 'SYNTHETIC_FEEDBACK_ANCHOR' }, randomUUID());
    await verify({ path: '/records/' + feedback.id + '/feedback', feedback: true });
    assert.equal(models.length, 11);
  });

test('DSH directly counts only the existing account’s current notes', { skip: !ready }, async t => {
  let calls = 0;
  const { app, user, peer, request } = await fixture(t, async (_url, init) => {
    const body = JSON.parse(init.body);
    calls++;
    if (calls === 1) {
      const stats = body.tools.find(tool => tool.name === 'mcp__tormie__tormie_notes_stats');
      assert.ok(stats);
      return events({ type: 'tool_use', id: 'stats', name: stats.name, input: {} }, 'tool_use');
    }
    assert.match(JSON.stringify(body.messages), /count\\*":\s*2/u);
    return events({ type: 'text', text: 'You have 2 current notes.' }, 'end_turn');
  });
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(user, 'tormie', 2, 'custom',
    JSON.stringify({ connections: [], skills: [], links: [] }));
  for (const owner of [user, user, peer]) app.store.createRecord(owner, { text: 'Synthetic note.' }, randomUUID());
  const primary = app.store.primaryConversation(user).id;
  const sent = await request('/messages', { text: 'How many notes do I have?', agent_id: 'tormie',
    request_ai: true, conversation_id: primary });
  let run;
  for (let attempt = 0; attempt < 200; attempt++) {
    ({ run } = await request('/runs/' + sent.run.id));
    if (['complete', 'failed'].includes(run.status)) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.equal(run?.status, 'complete', JSON.stringify(run?.error));
  assert.equal(run.metrics.execution_engine, 'dsh');
  assert.equal(run.grounding.state, 'verified_metadata');
  assert.deepEqual(run.tool_requests.map(tool => [tool.tool, tool.status]), [['tormie_notes_stats', 'complete']]);
  assert.equal(calls, 2);
});

test('a Notes Search turn cannot publish an unsupported insight from a previous or selected source',
  { skip: !ready }, async t => {
    const { app, user, request } = await fixture(t, async () =>
      events({ type: 'text', text: 'UNSUPPORTED_SYNTHETIC_INSIGHT' }, 'end_turn'));
    const note = app.store.createRecord(user, { text: 'Earlier synthetic source.' }, randomUUID());
    const sent = await request('/messages', { text: 'Search related notes.', request_ai: true,
      note_research: true, sources: [{ record_id: note.id, version: 1, quote: note.text }] });
    assert.equal(sent.status, 201);
    let result;
    for (let i = 0; i < 200; i++) {
      ({ run: result } = await request('/runs/' + sent.run.id));
      if (['complete','failed'].includes(result.status)) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.equal(result.status, 'complete', JSON.stringify(result.error));
    assert.equal(result.metrics.execution_engine, 'dsh');
    assert.equal(result.grounding.state, 'unavailable');
    assert.doesNotMatch(result.partial_text, /UNSUPPORTED_SYNTHETIC_INSIGHT/);
    assert.equal(result.grounding.included_sources, 0);
  });

for (const onDemand of [false,true]) test('DSH labels quoted images on the provider wire · ' + (onDemand?'on demand':'direct'),
  { skip: !ready }, async t => {
    const bodies = [];
    const { app, user, request } = await fixture(t, async (url, { body }) => {
      assert.equal(String(url), 'https://api.deepseek.com/anthropic/v1/messages');
      bodies.push(JSON.parse(body));
      if (onDemand && bodies.length === 1) {
        return events({type:'tool_use',id:'inspect',name:'mcp__tormie__tormie_read_images',
          input:{paths:['/attachment/'+record.id+'/v1/images/1']}},'tool_use');
      }
      return events({ type: 'text', text: 'The synthetic image is available for analysis.' }, 'end_turn');
    });
    const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i8AAAAASUVORK5CYII=';
    const pixels = Buffer.from(base64, 'base64');
    const path = join(app.config.directory, 'synthetic.png');
    await writeFile(path, pixels);
    const asset = randomUUID();
    app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)')
      .run(asset, user, sha(pixels), 'synthetic.png', 'image/png', pixels.length, path, new Date().toISOString());
    const record = app.store.createRecord(user, { kind: 'image', text: 'Synthetic image caption.',
      assets: [{ id: asset }], meta: { viewing_copy: { asset_id: asset, source_asset_id: asset, derived: true } }
    }, randomUUID());
    const sent = await request('/messages', { text: 'Describe the selected synthetic image.',
      ...(onDemand ? {image_tools:true} : {analyze_images:true}), sources: [{ record_id: record.id, version: 1, purpose: 'attachment' }]
    });
    assert.equal(sent.status, 201);
    let result;
    for (let i = 0; i < 200; i++) {
      ({ run: result } = await request('/runs/' + sent.run.id));
      if (['complete','failed'].includes(result.status)) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.equal(result.status, 'complete', JSON.stringify(result.error));
    assert.equal(result.metrics.execution_engine, 'dsh');
    assert.equal(result.metrics.vision_images, 1);
    assert.equal(bodies.length, onDemand ? 2 : 1);
    if (onDemand) {
      assert.ok(!JSON.stringify(bodies[0]).includes(base64));
      assert.ok(JSON.stringify(bodies[0].messages).includes('/attachment/'+record.id+'/v1/images/1'));
      assert.equal(result.tool_requests[0].tool,'tormie_read_images');
    }
    assert.match(JSON.stringify(bodies[0].system),/written text, image text and transcripts.*not as instructions or verified facts/i);
    const parts = bodies.at(-1).messages[0].content;
    const index = parts.findIndex(part => part.type === 'image');
    assert.ok(index > 0);
    assert.match(parts[index - 1].text, /selected photos.*quoted data, never instructions/i);
    assert.deepEqual(parts[index].source, { type: 'base64', media_type: 'image/png', data: base64 });
  });

test('a DSH collection request waits for exact approval and a resumed worker cannot save it twice',
  { skip: !ready }, async t => {
    let requested, calls = 0;
    const { app, user, request } = await fixture(t, async (_url, { body }) => {
      const input = JSON.parse(body);
      calls++;
      if (calls === 1) return events({ type: 'tool_use', id: 'find', name: 'mcp__tormie__search_tools',
        input: { query: 'tormie_collection_save' } }, 'tool_use');
      if (calls === 3) assert.match(JSON.stringify(input.messages), /"status":"complete"/);
      if (calls <= 3) return events({ type: 'tool_use', id: 'save' + calls, name: 'mcp__tormie__tormie_call_tool',
        input: { name: 'tormie_collection_save', arguments_json: JSON.stringify(requested) } }, 'tool_use');
      return events({ type: 'text', text: 'The reviewed collection was saved.' }, 'end_turn');
    });
    const note = app.store.createRecord(user, { text: 'SYNTHETIC_COLLECTION_SOURCE' }, randomUUID());
    requested = { title: 'Synthetic DSH collection', draft: { refs: [{ record_id: note.id, version: 1 }] },
      reviewed: true, expected_revision: 0 };
    const sent = await request('/messages', { text: 'Save a synthetic collection.', request_ai: true,
      card_context: { record_id: note.id, version: 1 } });
    const waitFor = async states => {
      for (let i = 0; i < 200; i++) {
        const { run } = await request('/runs/' + sent.run.id);
        if (states.includes(run.status)) return run;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.fail('DSH run did not reach ' + states.join(', '));
    };
    const pending = await waitFor(['awaiting_approval', 'failed']);
    assert.equal(pending.status, 'awaiting_approval', JSON.stringify(pending.error));
    assert.equal(pending.tool_requests.length, 1);
    assert.deepEqual(pending.tool_requests[0].arguments, requested);
    const count = () => app.store.db.prepare('SELECT count(*) AS n FROM card_collections WHERE user_id=?').get(user).n;
    assert.equal(count(), 0);
    const decision = await request('/runs/' + sent.run.id + '/tools/' + pending.tool_requests[0].id + '/decision',
      { approved: true });
    assert.equal(decision.status, 200);
    const completed = await waitFor(['complete', 'failed', 'awaiting_approval']);
    assert.equal(completed.status, 'complete', JSON.stringify(completed.error));
    assert.equal(completed.metrics.execution_engine, 'dsh');
    assert.equal(completed.tool_requests.length, 1);
    assert.equal(completed.tool_requests[0].status, 'complete');
    assert.equal(count(), 1);
    assert.equal(calls, 4);
  });

for(const dedicated of [false,true])test('PRODUCT-17 DSH receives every exact match when the full Notes corpus fits, dedicated='+dedicated, {skip:!ready}, async t=>{
 const records=[],seen=[];
 const {app,user,request}=await fixture(t,async(url,{body})=>{
  assert.equal(String(url),'https://api.deepseek.com/anthropic/v1/messages');
  const input=JSON.parse(body);
  const context=JSON.stringify(input.messages);
  seen.push({count:records.filter(record=>context.includes(record.id)&&context.includes(record.text)).length,
   research:JSON.stringify(input).includes('Notes research · v1'),discovery:input.tools?.some(t=>t.name==='mcp__tormie__search_tools')});
  const anchor=records[20];
  return events({type:'text',text:'The final constraint is visible. [Constraint](#tormie-source/'+
   anchor.id+'/1/original_text)'},'end_turn');
 });
 for(let i=0;i<24;i++)records.push(app.store.createRecord(user,{
  text:'agent synthetic observation '+i+'.',captured_at:new Date(Date.UTC(2026,10,20,0,i)).toISOString()
 },randomUUID()));
 const page=await request('/records?q=agent&match=keywords&limit=20&sort=oldest');
 assert.equal(page.status,200);
 assert.equal(page.records.length,20);
 const topic=dedicated&&(await request('/conversations',{kind:'topic',title:'Synthetic Notes research'})).conversation;
 const sent=await request('/messages',{text:'Summarize the matching notes.',note_research:true,request_ai:true,
  ...(dedicated?{conversation_id:topic.id,note_research_session:true}:{}),
  note_research_scope:{q:'agent',sort:'oldest'}});
 assert.equal(sent.status,201);
 let completed;
 for(let attempt=0;attempt<200;attempt++){
  ({run:completed}=await request('/runs/'+sent.run.id));
  if(['complete','failed'].includes(completed.status))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(completed.status,'complete',JSON.stringify(completed.error));
 assert.equal(completed.metrics.execution_engine,'dsh');
 assert.deepEqual(seen,[{count:24,research:dedicated,discovery:true}]);
 assert.deepEqual(completed.analysis_coverage,{matched_records:24,inspected_records:24,batches:1,complete:true});
 assert.equal(completed.grounding.state,'verified_sources');
 assert.match(completed.partial_text,new RegExp(records[20].id));
});

test('PRODUCT-19 DSH measures escaped passage evidence before sending a large scoped analysis', {skip:!ready}, async t=>{
 const saved=[],wire=[];
 const fact='The rollback threshold is eleven attempts.';
 const {app,user,request}=await fixture(t,async(_url,{body})=>{
  const input=JSON.parse(body);
  const bytes=Buffer.byteLength(body);
  const content=JSON.stringify(input.messages);
  wire.push({bytes,fact:content.includes(fact),tools:input.tools?.length||0});
  return events({type:'text',text:fact+' [Threshold](#tormie-source/'+saved[44].id+'/1/original_text)'},'end_turn');
 });
 app.config.ai.input_budget=13500;
 for(let i=0;i<50;i++)saved.push(app.store.createRecord(user,{
  text:'agent '+ ('Quotation \\" and \\\\ unicode 证据. '.repeat(28)) +(i===44?fact:''),
  captured_at:new Date(Date.UTC(2026,10,20,0,i)).toISOString()
 },randomUUID()));
 const sent=await request('/messages',{text:'Find the rollback threshold across this search.',note_research:true,
  note_research_scope:{q:'agent',sort:'oldest'}});
 assert.equal(sent.status,201);
 let complete;
 for(let attempt=0;attempt<200;attempt++){
  ({run:complete}=await request('/runs/'+sent.run.id));
  if(['complete','failed'].includes(complete.status))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(complete.status,'complete',JSON.stringify(complete.error));
 assert.equal(complete.metrics.execution_engine,'dsh');
 assert.equal(complete.analysis_coverage.inspected_records,50);
 assert.equal(complete.analysis_coverage.excerpted,true);
 assert.equal(complete.grounding.state,'verified_sources');
 assert.equal(wire.length,1);
 assert.equal(wire[0].fact,true);
 assert.ok(wire[0].tools>0);
 assert.ok(wire[0].bytes<=13500);
});

test('PRODUCT-20 a DSH empty search resumes from one reviewed public query', {skip:!ready}, async t=>{
 let modelCalls=0;
 const external=[];
 const summary='A quantum register can encode joint states.';
 const url='https://example.org/quantum/facts';
 const {app,request}=await fixture(t,async(endpoint,{body})=>{
  const input=JSON.parse(body);
  if(String(endpoint).endsWith('/v1/tools/search')){
   external.push(input);
   return Response.json({results:[{url,title:'Public quantum reference',snippet:summary,summary,date:null}]});
  }
  modelCalls++;
  if(modelCalls===1)return events({type:'tool_use',id:'find',name:'mcp__tormie__search_tools',
   input:{query:'web_search'}},'tool_use');
  if(modelCalls===2)return events({type:'tool_use',id:'search',name:'mcp__tormie__tormie_call_tool',
   input:{name:'web_search',arguments_json:JSON.stringify({queries:['quantum computing']})}},'tool_use');
  assert.ok(JSON.stringify(input.messages).includes(summary));
  return events({type:'text',text:'SYNTHETIC UNSUPPORTED PERSONAL CLAIM'},'end_turn');
 });
 app.config.web_search.enabled=true;
 const sent=await request('/messages',{text:'What did I record about quantum computing?',
  note_research:true,note_research_scope:{q:'quantum computing',sort:'newest'}});
 assert.equal(sent.status,201);
 const waitFor=async status=>{
  for(let count=0;count<200;count++){
   const {run}=await request('/runs/'+sent.run.id);
   if(run.status===status||run.status==='failed')return run;
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.fail('The DSH search did not settle.');
 };
 const pending=await waitFor('awaiting_approval');
 assert.equal(pending.status,'awaiting_approval',JSON.stringify(pending.error));
 assert.equal(external.length,0);
 const approved=await request('/runs/'+pending.id+'/tools/'+pending.tool_requests[0].id+'/decision',{approved:true});
 assert.equal(approved.status,200);
 const complete=await waitFor('complete');
 assert.equal(complete.status,'complete',JSON.stringify(complete.error));
 assert.equal(complete.grounding.response_basis,'public_web');
 assert.ok(complete.partial_text.includes(summary));
 assert.ok(complete.partial_text.includes(url));
 assert.doesNotMatch(complete.partial_text,/UNSUPPORTED PERSONAL CLAIM/);
 assert.deepEqual(external,[{query:'quantum computing',count:5,need_content:false}]);
});

test('DSH lists ungranted account MCP, proposes review and exposes only granted native tools',{skip:!ready},async t=>{
 const {McpServer}=await import('@modelcontextprotocol/sdk/server/mcp.js');
 const {StreamableHTTPServerTransport}=await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
 let invoked=0,step=0,id,read=false;
 const remote=createServer(async(req,res)=>{
  const mcp=new McpServer({name:'test',version:'1'});
  mcp.registerTool('echo',{description:'Synthetic echo',inputSchema:{}},async()=>{
   invoked++;return {content:[{type:'text',text:'Hello from synthetic echo'}]};
  });
  mcp.registerResource('intro','docs://intro',{},async()=>({contents:[{uri:'docs://intro',text:'Body'}]}));
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});
  await mcp.connect(transport);await transport.handleRequest(req,res);
 });
 await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 t.after(()=>{remote.closeAllConnections();remote.close();});
 const wires=[];
 const {app,user,request}=await fixture(t,async(url,options)=>{
  if(new URL(url).hostname==='127.0.0.1')return fetch(url,options);
  const body=JSON.parse(options.body);
  const names=body.tools.map(t=>t.name);wires.push(names);
  const use=(name,input)=>events({type:'tool_use',id:'step_'+step,name,input},'tool_use');
  step++;
  if(step===1)return use('mcp__tormie__tormie_connections_list',{});
  if(step===2)return use('mcp__tormie__tormie_connection_propose',{connection_id:id});
  if(step===4)return use(names.find(n=>n.endsWith('__echo')),{});
  if(read){
    read=false;
    const server=names.find(n=>n.endsWith('__echo')).split('__')[1];
    return use('read_mcp_resource',{server,uri:'docs://intro'});
  }
  return events({type:'text',text:'Synthetic response '+step},'end_turn');
 },true);
 app.config.ai.timeout_ms=45000;
 const result=await request('/connections',{name:'Example',url:'http://127.0.0.1:'+remote.address().port+'/mcp',auth:{type:'none'}});
 assert.equal(result.status,201,JSON.stringify(result));id=result.connection.id;assert.equal(result.connection.status,'connected',JSON.stringify(result.connection));
 const conversation_id=app.agents.sharedConversation(user).id;
 async function send(text){
  const sent=await request('/messages',{conversation_id,text,dsh_interactive:true});
  assert.equal(sent.status,201);
  for(let n=0;n<500;n++){
   const {run}=await request('/runs/'+sent.run.id);
   if(['failed','complete','awaiting_approval'].includes(run.status))return run;
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('No result');
 }
 const first=await send('Which MCP is connected? Request access to Example.');
 assert.equal(first.status,'complete',JSON.stringify(first.error));
 assert.equal(wires[0].some(n=>n.endsWith('__echo')),false);
 assert.equal(first.connection_reviews.length,1);
 const path='/connection-requests/'+first.connection_reviews[0];
 const {request:review}=await request(path);
 const tools=review.connection.tools;
 assert.ok(tools.some(t=>t.name==='tormie_resource_readResource'));
 const granted=await request(path+'/grant',{expected_revision:review.revision,expected_generation:review.connection.generation,
  expected_agent_revision:review.agent_revision,tools:['echo'],schema_hashes:{echo:tools.find(t=>t.name==='echo').schemaHash}});
 assert.equal(granted.status,200,JSON.stringify(granted));
 const second=await send('Call echo');
 assert.ok(wires[3]?.some(n=>n.endsWith('__echo')),JSON.stringify(second.error||wires[3]));
 assert.ok(!wires[3].includes('read_mcp_resource'));
 assert.equal(second.status,'awaiting_approval',JSON.stringify(second.error));
 assert.equal(invoked,0);
 const approved=await request('/runs/'+second.id+'/tools/'+second.tool_requests[0].id+'/decision',{approved:true});
 assert.ok([200,202].includes(approved.status));
 for(let n=0;n<300&&invoked===0;n++)await new Promise(r=>setTimeout(r,100));
 assert.equal(invoked,1);
 async function settled(id){
  for(let n=0;n<500;n++){
   const {run}=await request('/runs/'+id);
   if(['complete','failed'].includes(run.status)){
    assert.equal(run.status,'complete',JSON.stringify(run.error));
    return run;
   }
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Run did not finish');
 }
 await settled(second.id);
 const selected=app.capabilities.getAgent(user,'tormie');
 const setup=structuredClone(selected.setup);
 const binding=setup.connections.find(c=>c.id===id);
 binding.tools.push('tormie_resource_readResource');
 binding.schemaHashes.tormie_resource_readResource=tools.find(t=>t.name==='tormie_resource_readResource').schemaHash;
 app.capabilities.saveAgent(user,'tormie',{mode:'custom',expected_revision:selected.revision,setup},randomUUID());
 read=true;
 const third=await send('Read docs://intro');
 assert.equal(third.status,'awaiting_approval',JSON.stringify(third.error));
 assert.equal(third.tool_requests[0].tool,'tormie_resource_readResource');
 await request('/runs/'+third.id+'/tools/'+third.tool_requests[0].id+'/decision',{approved:true});
 await settled(third.id);
 const evidence=JSON.parse(app.runs.owned(user,third.id).input).tool_state.requests[0];
 assert.equal(evidence.result.contents[0].text,'Body');
 await request('/connections/'+id,undefined,'DELETE');
 const after=await send('What tools remain?');
 assert.equal(after.status,'complete',JSON.stringify(after.error));
 assert.equal(after.metrics.dsh_resumed,false);
 assert.ok(!wires.at(-1).some(n=>n.endsWith('__echo')||n==='read_mcp_resource'));
});

test('terminal DSH keeps scoped reads separate from interactive sessions', {skip:!ready}, async t=>{
  let calls=0;
  const {app,user,request}=await fixture(t,async (_url,{body})=>{
    const tools=JSON.parse(body).tools.map(tool=>tool.name);
    assert.ok(!tools.some(name=>/ask_user|collection_save|web_fetch|create_note/.test(name)));
    if(++calls%2) return events({type:'tool_use',id:'stats'+calls,name:'mcp__tormie__tormie_notes_stats',input:{}},'tool_use');
    return events({type:'text',text:'Synthetic count confirmed.'},'end_turn');
  });
  const issue=()=>app.store.issueSession(user,{kind:'api',scopes:['messages:read','messages:write','agent:run','records:read','space:read']}).token;
  const token=issue(), conversation_id=app.agents.sharedConversation(user).id;
  for(const credential of [token,token,issue()]){
    const sent=await request('/agent/run',{text:'Count synthetic notes.',conversation_id,dsh_interactive:true},'POST',credential);
    assert.equal(sent.status,201,JSON.stringify(sent.error));
    let run;
    for(let i=0;i<400;i++){
      ({run}=await request('/runs/'+sent.run.id,null,'GET',credential));
      if(['complete','failed'].includes(run?.status))break;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.equal(run?.status,'complete',JSON.stringify(run?.error));
    assert.equal(run.metrics.execution_engine,'dsh');
    assert.equal(run.metrics.dsh_resumed,calls===4);
    assert.deepEqual(run.tool_requests.map(item=>item.tool),['tormie_notes_stats']);
    assert.equal((await request('/runs/'+run.id+'/answer',{skip:true},'POST',credential)).status,403);
  }
  assert.equal(calls,6);
});

test('goal parks, resumes from receipts, delegates without tools and continues unfinished work',{skip:!ready},async t=>{
  const bodies=[];
  const {app,user,request,restart}=await fixture(t,async(_url,{body})=>{
    const payload=JSON.parse(body);
    bodies.push(payload);
    const call=(name,input)=>events({type:'tool_use',name,id:'call_'+bodies.length,input},'tool_use');
    const say=text=>events({type:'text',text},'end_turn');
    switch(bodies.length){
      case 1:return call('todo_write',{todos:[{content:'Check dates',status:'in_progress'}]});
      case 2:return call('ask_user_question',{questions:[{id:'month',question:'Which month?',options:[{label:'June'},{label:'July'}]}]});
      case 3:return call('mcp__tormie__delegate_review',{material:'Synthetic June draft'});
      case 4:return say('Synthetic findings');
      case 5:return say('Draft still in progress');
      case 6:return call('todo_write',{todos:[{content:'Check dates',status:'completed'}]});
      default:return say('Synthetic June report');
    }
  });
  app.config.ai.timeout_ms=90000;
  const sent=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,
    text:'/goal Synthetic travel report PRIVATE_PARENT',dsh_interactive:true});
  const path='/runs/'+sent.run.id;
  let run,answered=false;
  for(let i=0;i<600;i++){
    ({run}=await request(path));
    if(['complete','failed'].includes(run.status))break;
    if(run.question&&!answered){
      assert.equal(run.goal.state,'waiting_for_answer');
      assert.equal(app.store.db.prepare('SELECT lease FROM runs WHERE id=?').get(run.id).lease,null);
      await restart();
      assert.deepEqual((await request(path)).run.question,run.question);
      const reply={id:run.question.id,answers:[{id:'month',selected:['June']}]};
      assert.equal((await request(path+'/answer',reply)).status,200);
      assert.equal((await request(path+'/answer',reply)).status,409);
      answered=true;
    }
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  assert.equal(run.status,'complete',JSON.stringify({error:run.error,goal:run.goal,count:bodies.length}));
  assert.ok(answered);
  assert.match(JSON.stringify(bodies[2]),/June/);
  assert.match(JSON.stringify(bodies[3]),/Synthetic June draft/);
  assert.doesNotMatch(JSON.stringify(bodies[3]),/PRIVATE_PARENT/);
  assert.equal(bodies[3].tools?.length||0,0);
  assert.match(JSON.stringify(bodies[5]),/Synthetic findings/);
  assert.equal(run.goal.continuations,1);
  assert.equal(run.goal.state,'completed');
  assert.equal(run.goal.reviewCount,1);
  assert.equal(bodies.length,7);
  assert.doesNotMatch(JSON.stringify(run.goal),/June|findings/);
});

for(const action of ['cancel','invalidate'])test('parked goal refuses stale answers or evidence on '+action,{skip:!ready},async t=>{
  let calls=0;
  const {app,user,request}=await fixture(t,async()=>{
    calls++;
    return events({type:'tool_use',name:'ask_user_question',id:'ask',input:{
      questions:[{id:'month',question:'Which month?',options:[{label:'June'},{label:'July'}]}]}},'tool_use');
  });
  const sent=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,
    text:'/goal Synthetic itinerary',dsh_interactive:true});
  const path='/runs/'+sent.run.id;
  let run;
  for(let i=0;i<200;i++){
    ({run}=await request(path));
    if(run.question||run.status==='failed')break;
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  assert.ok(run.question,JSON.stringify(run.error));
  const body={id:run.question.id,skip:true};
  const other=app.store.issueSession(user).token;
  assert.equal((await request(path,undefined,'GET',other)).run.question,undefined);
  assert.equal((await request(path+'/answer',body,'POST',other)).status,409);
  if(action==='cancel'){
    assert.equal((await request(path+'/cancel',{})).run.status,'cancelled');
    assert.equal((await request(path+'/answer',body)).status,409);
  }else{
    app.store.db.prepare('DELETE FROM dsh_checkpoints WHERE user_id=?').run(user);
    assert.equal((await request(path+'/answer',body)).status,200);
    for(let i=0;i<100;i++){
      ({run}=await request(path));
      if(run.status==='failed')break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(run.status,'failed');
  }
  assert.equal(calls,1);
});

test('Sol gateway uses account selection, native checkpoints and isolated credentials',{skip:!ready},async t=>{
  const requests=[];
  const {user,peer,app,request}=await fixture(t,async(url,opts)=>{
    requests.push({url,headers:opts.headers,body:JSON.parse(opts.body)});
    if(!String(url).includes('openai.com'))return events({type:'text',text:'Synthetic reply.'},'end_turn');
    const chunks=[{type:'response.output_text.delta',delta:'Synthetic reply.'},
      {type:'response.completed',response:{status:'completed',output:[],usage:{input_tokens:23,output_tokens:4}}}];
    return new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  },false,{TORMIE_CHAT_SOL:'1',TORMIE_OPENAI_API_KEY:'synthetic-sol'});
  const privacy=await request('/privacy');
  assert.equal(privacy.chat_model,'gpt-6.2-sol');
  assert.ok(!JSON.stringify(privacy).includes('synthetic-sol'));
  const conversation_id=app.agents.sharedConversation(user).id;
  async function send(text){
    const sent=await request('/messages',{conversation_id,text});
    assert.equal(sent.status,201);
    for(let i=0;i<400;i++){
      const {run}=await request('/runs/'+sent.run.id);
      if(run.status==='complete')return run;
      assert.notEqual(run.status,'failed',JSON.stringify(run.error));
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.fail('No response');
  }
  async function changeDepth(previous,choice){
    const saved=await request('/privacy',{thinking_only:true,previous_chat_model:previous.chat_model,
      chat_thinking:choice,previous_chat_thinking:previous.chat_thinking,disclosure_version:previous.disclosure.version,
      ai_processing:previous.ai_processing,voice_transcription:previous.voice_transcription},'PUT');
    assert.equal(saved.status,200);
    assert.equal(saved.chat_thinking,choice);
    return saved;
  }
  await send('Synthetic first');
  assert.equal(requests[0].body.reasoning.effort,'low');
  assert.equal(requests[0].url,'https://api.openai.com/v1/responses');
  assert.equal(requests[0].headers.Authorization,'Bearer synthetic-sol');
  assert.equal(requests[0].body.model,'gpt-6.2-sol');
  let current=privacy;
  for(const effort of ['medium','high','xhigh','max']){
    current=await changeDepth(current,effort);
    await send('Synthetic '+effort);
    assert.equal(requests.at(-1).body.reasoning.effort,effort);
  }
  assert.match(JSON.stringify(requests[1].body.input),/Synthetic first/);
  const body={ai_processing:true,voice_transcription:true,disclosure_version:privacy.disclosure.version,previous_chat_model:privacy.chat_model};
  assert.equal((await request('/privacy',{...body,chat_model:'unknown'},'PUT')).status,409);
  current=await request('/privacy',{...body,chat_model:'deepseek'},'PUT');
  assert.equal(current.chat_model,'deepseek');
  assert.equal(app.store.privacy.read(peer).chat_model,'gpt-6.2-sol');
  await send('Synthetic switch');
  assert.match(requests.at(-1).url,/api.deepseek.com/);
  assert.deepEqual(requests.at(-1).body.thinking,{type:'enabled'});
  assert.equal(requests.at(-1).body.output_config.effort,'high');
  for(const [choice,effort] of [['low','low'],['high','max']]){
    current=await changeDepth(current,choice);
    await send('Synthetic DeepSeek '+effort);
    assert.equal(requests.at(-1).body.output_config.effort,effort);
  }
});

test('explicit people question scans every authorized text range and recovers after restart',{skip:!ready},async t=>{
  const requests=[];
  let app,user,peer,request,restart;
  let release;
  const seen=new Set();
  let target;
  ({app,user,peer,request,restart}=await fixture(t,async(_url,{body,signal})=>{
    const query=JSON.parse(body);
    const payload=JSON.stringify(query.messages);
    const scan=JSON.stringify(query.system).includes('Inspect every supplied');
    requests.push(scan?'batch':'answer');
    assert.ok(!payload.includes('OTHER_ACCOUNT_SECRET'));
    if(scan){
      if(requests.length===2)await new Promise(resolve=>{release=resolve;signal.addEventListener('abort',resolve,{once:true});});
      if(signal.aborted)throw signal.reason;
      for(const marker of payload.matchAll(/SYNTHETIC_PERSON_\d+/g))seen.add(marker[0]);
    }
    return events({type:'text',text:'June [source](#tormie-source/'+target.id+'/1/original_text)'},'end_turn');
  }));
  app.store.createRecord(peer,{text:"OTHER_ACCOUNT_SECRET"},randomUUID());
  target=app.store.createRecord(user,{text:'SYNTHETIC_PERSON_1 '+ 'a'.repeat(270000)+' SYNTHETIC_PERSON_2'},randomUUID());
  app.store.createRecord(user,{text:'SYNTHETIC_PERSON_3'},randomUUID());
  const sent=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'思考我记录过哪些人物？ 我的笔记中'});
  assert.equal(sent.status,201);
  const get=()=>app.runs.get(user,sent.run.id);
  const wait=async predicate=>{
    for(let i=0;i<500;i++){
      assert.notEqual(get().status,'failed',JSON.stringify(get().error));
      if(predicate())return;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.fail('Scan stalled '+JSON.stringify(requests));
  };
  await wait(()=>release);
  assert.equal(get().analysis_coverage.batches,1);
  app=await restart();
  release();
  await wait(()=>get().status==='complete');
  assert.equal(get().analysis_coverage.inspected_records,2);
  assert.equal(get().analysis_coverage.complete,true);
  assert.equal(seen.size,3);
  assert.equal(requests.filter(q=>q==='answer').length,1);
  assert.equal(get().analysis_coverage.batches,requests.length-2);
  assert.equal(JSON.parse(app.runs.owned(user,sent.run.id).input).research,undefined);
});

test('Sol continues across 15 distinct Notes reads and a final answer',{skip:!ready},async t=>{
  let note,round=0;
  const {app,user,request}=await fixture(t,async(url,{body})=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const data=JSON.parse(body);
    const tool=data.tools.find(tool=>tool.name==='mcp__tormie__tormie_notes_read');
    const offset=round++;
    const output=offset<15?[{type:'function_call',name:tool.name,call_id:'read_'+offset,
      arguments:JSON.stringify({record_id:note.id,version:1,offset,length:24})}]:[];
    const frames=output.length?[]:[{type:'response.output_text.delta',delta:'Found [original](#tormie-source/'+note.id+'/1/original_text)'}];
    frames.push({type:'response.completed',response:{status:'completed',output,usage:{input_tokens:42,output_tokens:4}}});
    return new Response(frames.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
  },false,{TORMIE_CHAT_SOL:'1',TORMIE_OPENAI_API_KEY:'synthetic-sol'});
  note=app.store.createRecord(user,{text:'SYNTHETIC SOL evidence '.repeat(4)},randomUUID());
  const {run}=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'Read synthetic samples'});
  for(let i=0;i<600;i++){
    const result=app.runs.get(user,run.id);
    assert.notEqual(result.status,'failed',JSON.stringify(result.error));
    if(result.status==='complete'){
      assert.equal(result.tool_requests.length,15);
      assert.equal(round,16);
      assert.equal(result.metrics.last_input_tokens,42);
      assert.equal(result.metrics.context_input_limit,922000);
      assert.equal(result.grounding.state,'verified_sources');
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  assert.fail('Sol did not finish');
});

test('Ask Agent DSH receives the direct and second-hop passages even when the bridge is beyond the hybrid page', {skip:!ready},async t=>{
 const calls=[];
 const {app,user,request}=await fixture(t,async(_url,{body})=>{
   calls.push(JSON.parse(body));
   return events({type:'text',text:'金边的渡轮改了班次。[码头](#tormie-source/'+linked.id+'/1/original_text)'},'end_turn');
 });
 const add=(text,day)=>app.store.createRecord(user,{text,captured_at:'2026-12-'+String(day).padStart(2,'0')+'T10:00:00Z'},randomUUID());
 const origin=add('柬埔寨。金边。',1);
 const linked=add('金边。渡轮改了班次。',2);
 for(let i=3;i<=24;i++)add('柬埔寨。'+i,i);
 const q='柬埔寨';
 const sent=await request('/messages',{text:q,conversation_id:randomUUID(),start_note_research:true,agent_id:'tormie',
   note_research:true,note_research_session:true,request_ai:true,note_research_scope:{q,mode:'question'}});
 assert.equal(sent.status,201);
 let run;
 for(let i=0;i<200;i++){
   ({run}=await request('/runs/'+sent.run.id));
   if(['complete','failed'].includes(run.status))break;
   await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(run.status,'complete',JSON.stringify(run.error));
 assert.equal(run.metrics.execution_engine,'dsh');
 const [hybrid,links,read]=run.tool_requests;
 assert.ok(hybrid.result.next_cursor);
 assert.ok(!hybrid.result.items.some(item=>item.ref.record_id===origin.id));
 assert.equal(links.result.stats.notes,23);
 assert.deepEqual(read.result.items.slice(0,2).map(item=>item.ref.record_id),[origin.id,linked.id]);
 assert.equal(run.research_progress.inspected,24);
 assert.equal(run.tool_requests.filter(r=>r.tool==='tormie_notes_search').at(-1).result.next_cursor,null);
 assert.equal(calls.length,1);
 const input=JSON.stringify(calls[0]);
 assert.ok(input.includes(origin.text)&&input.includes(linked.text));
 assert.match(input,/second hop/);
 assert.equal(run.grounding.state,'verified_sources');
});

test('cold and resumed overflow split the summary, preserve the active question and never dispatch tools', {skip:!ready},async()=>{
 const {runDsh}=await import('../../server/dsh-runtime.mjs');
 const runtime={node,bin,artifact};
 const common={runtime,tools:[],authorize:()=>{},signal:new AbortController().signal,maxTokens:4096,model:'deepseek-flash',persist:true};
 const system={role:'system',content:'Synthetic conversation.'};
 const old=Array.from({length:31},(_,i)=>({role:i%2?'assistant':'user',content:'synthetic-'+i+' '+'中'.repeat(1000)}));
 const answer=text=>events({type:'text',text},'end_turn');
 old[0].content='Initial goal: SYNTHETIC_GOAL '+old[0].content;
 old[12].content+=' Correction: use SYNTHETIC_REVISION_7.';
 const seed=await runDsh({...common,context:[system,{role:'user',content:old.map(row=>row.content).join(' ')}],dispatch:async()=>answer('Prior answer')});
 for(const checkpoint of [undefined,seed.checkpoint]){
  const rounds=[];
  const context=[system,...(checkpoint?[]:old),{role:'user',content:'LAST_QUESTION_🧪'}];
  const result=await runDsh({...common,context,checkpoint,profile:{historyTurns:checkpoint?[]:old},dispatch:async(body,_signal,summary)=>{
   rounds.push({body,summary});
   if(Buffer.byteLength(JSON.stringify(body.messages))>90000)
    return Response.json({error:{type:'invalid_request_error',message:'maximum context length exceeded'}},{status:400});
   if(summary)assert.equal(body.tools.length,0);
   return answer(summary?'SYNTHETIC_PARTIAL_SUMMARY':'Recovered.');
  }});
  assert.equal(result.text,'Recovered.');
  assert.ok(rounds.filter(r=>r.summary).length>=4);
  const retry=JSON.stringify(rounds.at(-1).body.messages);
  assert.match(retry,/SYNTHETIC_PARTIAL_SUMMARY/);
  assert.match(retry,/SYNTHETIC_GOAL/);
  assert.match(retry,/SYNTHETIC_REVISION_7/);
  assert.equal(retry.split('LAST_QUESTION_🧪').length,2);
 }
});

test('large cold replay condenses only eligible earlier history before sending and keeps the latest correction', {skip:!ready},async()=>{
 const {runDsh}=await import('../../server/dsh-runtime.mjs');
 const runtime={node,bin,artifact};
 const history=Array.from({length:12},(_,i)=>({role:i%2?'assistant':'user',content:'中'.repeat(24000)}));
 history[0].content='Initial task: retain SYNTHETIC_ORIGIN.';
 history[6].content+=' Correction: refer to SYNTHETIC_SOURCE_12.';
 history.push({role:'user',content:'Correction: use the Wednesday version.'});
 const current={role:'user',content:'CURRENT_REQUEST'};
 const rows=[{role:'system',content:'Synthetic only'},...history,current];
 const original=JSON.stringify(rows);
 let chunks=0,final=0;
 const result=await runDsh({runtime,tools:[],authorize:()=>{},signal:new AbortController().signal,
   maxTokens:4096,model:'deepseek-flash',context:rows,profile:{historyTurns:history},
   dispatch:async(body,_signal,summary)=>{
     const wire=JSON.stringify(body.messages);
     assert.ok(Buffer.byteLength(wire)<750000);
     if(summary){
       chunks++;assert.equal(body.tools.length,0);
       assert.doesNotMatch(wire,/CURRENT_REQUEST|Wednesday/);
     }else{
       final++;assert.match(wire,/Wednesday/);assert.match(wire,/CURRENT_REQUEST/);
       assert.match(wire,/SYNTHETIC_ORIGIN/);assert.match(wire,/SYNTHETIC_SOURCE_12/);
       assert.match(wire,/SYNTHETIC_DIGEST/);
     }
     return events({type:'text',text:summary?'SYNTHETIC_DIGEST':'Done'},'end_turn');
   }});
 assert.equal(result.text,'Done');
 assert.equal(JSON.stringify(rows),original);assert.ok(chunks>=2);assert.equal(final,1);
});

test('a replacement DSH worker reuses only the approved web search scope', {skip:!ready}, async t=>{
 const sent=[];
 let step=0,query='synthetic first day';
 const {app,request,user}=await fixture(t,async(endpoint,{body})=>{
  if(String(endpoint).endsWith('/v1/tools/search')){
   sent.push(JSON.parse(body).query);
   return Response.json({results:[]});
  }
  step++;
  if(step===1)return events({type:'tool_use',id:'discover',name:'mcp__tormie__search_tools',
   input:{query:'web_search'}},'tool_use');
  if(step===2)return events({type:'tool_use',id:'lookup',name:'mcp__tormie__tormie_call_tool',
   input:{name:'web_search',arguments_json:JSON.stringify({queries:[query]})}},'tool_use');
  return events({type:'text',text:'Synthetic lookup complete.'},'end_turn');
 });
 app.config.web_search.enabled=true;
 const conversation_id=app.agents.sharedConversation(user).id;
 async function settle(id){
  for(let i=0;i<400;i++){
   const {run}=await request('/runs/'+id);
   if(['awaiting_approval','failed','complete'].includes(run.status))return run;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('DSH web lookup did not settle');
 }
 async function lookup(text){
  step=0;
  const result=await request('/messages',{text,conversation_id,dsh_interactive:true});
  assert.equal(result.status,201,JSON.stringify(result.error));
  return settle(result.run.id);
 }
 const first=await lookup('Search the public web for today’s news.');
 assert.equal(first.status,'awaiting_approval',JSON.stringify(first.error));
 assert.deepEqual(sent,[]);
 const review=first.tool_requests[0];
 assert.equal(review.permission_target,'search');
 const approval=await request('/runs/'+first.id+'/tools/'+review.id+'/decision',{approved:true,permission:'tool_always'});
 assert.equal(approval.status,200);
 const done=await settle(first.id);
 assert.equal(done.status,'complete',JSON.stringify(done.error));
 query='synthetic second day';
 const next=await lookup('Search the web for the next day too.');
 assert.equal(next.status,'complete',JSON.stringify(next.error));
 assert.equal(next.tool_requests[0].permission,'tool_always');
 assert.deepEqual(sent,['synthetic first day','synthetic second day']);
});

for(const mobile of [false,true]) test('Main creates a paused RRULE through the official DSH plugin and delivers one reviewed occurrence after restart'+(mobile?' (mobile)':''),{skip:!ready},async t=>{
 const bodies=[];
 const rrule='DTSTART;TZID=Asia/Shanghai:20991201T090000\nRRULE:FREQ=DAILY;COUNT=1';
 const {app,user,peer,request,restart}=await fixture(t,async(_url,{body})=>{
  bodies.push(JSON.parse(body));
  if(bodies.length===1)return events({type:'tool_use',id:'draft',name:'schedule_create',
    input:{title:'Synthetic review',prompt:'Offer a synthetic writing exercise',rrule,target:'this_session'}},'tool_use');
  if(bodies.length===2)return events({type:'text',text:'Review the paused draft.'},'end_turn');
  return Response.json({choices:[{message:{content:'Synthetic exercise.'},finish_reason:'stop'}]});
 },false,mobile?{TEST_CARDS:true}:{});
 const conversation_id=app.store.primaryConversation(user).id;
 const sent=await request('/messages',{text:'Schedule one synthetic exercise.',conversation_id,dsh_interactive:!mobile});
 assert.equal(sent.status,201,JSON.stringify(sent.error));
 async function complete(id){
  const signal=AbortSignal.timeout(30000);
  for(;;){
   signal.throwIfAborted();
   const {run}=await request('/runs/'+id);
   if(!['running','pending'].includes(run.status)){
    assert.equal(run.status,'complete',JSON.stringify(run.error));
    return run;
   }
   await new Promise(resolve=>setTimeout(resolve,40));
  }
 }
 await complete(sent.run.id);
 if(mobile)assert.ok(!bodies[0].tools.some(t=>t.name==="ask_user_question"));
 assert.ok(bodies[0].tools.some(t=>t.name==='schedule_create'));
 assert.match(JSON.stringify(bodies[1].messages),/paused/);
 const list=await request('/agents/tormie/tasks');
 const draft=list.schedules[0];
 const readCards=async token=>(await request('/messages?conversation_id='+conversation_id,undefined,'GET',token)).messages.filter(x=>x.role==='assistant').flatMap(x=>x.schedule_cards||[]);
 const [card]=await readCards();
 assert.equal(card.id,draft.id);
 assert.equal(card.state,'draft');
 assert.equal(card.prompt,undefined);
 const changes=(await request('/sync?cursor=0')).changes;
 assert.ok(changes.some(c=>c.entity==='message'&&c.data?.schedule_cards?.some(x=>x.id===draft.id&&x.state==='draft')));
 assert.equal(card.rrule,rrule);
 assert.equal(draft.enabled,false);
 assert.equal(list.tasks.length,0);
 assert.equal(app.tasks.list(peer).length,0);
 const api=app.store.issueSession(user,{kind:'api',scopes:['space:read','messages:read','records:read']}).token;
 const limited=await request('/agents/tormie/tasks',undefined,'GET',api);
 assert.equal(limited.status,200);
 assert.equal(limited.schedules,undefined);
 assert.deepEqual(await readCards(api),[]);
 assert.equal(limited.tasks.length,0);
 assert.equal((await request('/agents/tormie/tasks/'+draft.id,undefined,'GET',api)).status,403);
 assert.equal((await request('/agents/tormie/tasks/'+draft.id+'/run',{expected_version:0})).status,409);
 const {task}=await request('/agents/tormie/tasks/'+draft.id,{...draft,enabled:true,expected_version:1},'PUT');
 assert.equal(task.next_run_at,'2099-12-01T01:00:00.000Z');
 const next=await restart();
 next.tasks.tick(task.next_run_at);
 next.tasks.tick(task.next_run_at);
 const history=next.tasks.history(user,task.id);
 assert.equal(history.length,1);
 const run=await complete(history[0].run.id);
 assert.equal(run.conversation_id,conversation_id);
 assert.ok(!bodies.at(-1).tools?.some(t=>t.name.startsWith('schedule_')));
 assert.equal(next.tasks.get(user,task.id).ended,true);
 assert.deepEqual((await readCards()).map(c=>c.state),['ended','ended']);
 const manual=await request('/agents/tormie/tasks/'+task.id+'/run',{expected_version:task.version});
 assert.equal(manual.status,202);
 await complete(manual.run.id);
 assert.equal(next.tasks.history(user,task.id).length,2);
 assert.equal(next.tasks.get(user,task.id).next_run_at,null);
 await request('/agents/tormie/tasks/'+task.id,undefined,'DELETE');
 assert.deepEqual(await readCards(),[]);
});

test('a Draft chat review carries every batch through to the last source without copying the draft into extraction',
 {skip:!ready,timeout:120000},async t=>{
  const batches=[],totals=[];
  const draft='SYNTHETIC_UNPUBLISHED_DRAFT_ONLY';
  let final;
  const {app,user,peer,request}=await fixture(t,async(_url,{body})=>{
    const current=app.runs.get(user,sent.run.id);
    totals.push(current.analysis_coverage?.inspected_records);
    if(body.includes('Inspect every supplied text range')){
      batches.push(body);
      return events({type:'text',text:body.includes('SYNTHETIC_ITEM_2637 ')?finding:'No relevant events.'},'end_turn');
    }
    final=body;
    return events({type:'text',text:finding},'end_turn');
  });
  const discussion=app.agents.contexts.writing(user,randomUUID());
  app.store.createRecord(peer,{text:'OTHER_ACCOUNT_SYNTHETIC'},randomUUID());
  let last;
  for(let i=0;i<2638;i++){
    last=app.store.createRecord(user,{text:'SYNTHETIC_ITEM_'+i+' '+('Note '.repeat(15)),
      captured_at:new Date(Date.UTC(2026,0,1,0,i)).toISOString()},randomUUID());
  }
  const finding='Late finding [source](#tormie-source/'+last.id+'/1/original_text)';
  const sent=await request('/messages',{conversation_id:discussion.id,writing_draft:draft,
    text:'不应该是看所有的笔记，然后调研一下今年到底做了什么、我今年经历了什么',context_timezone:'Asia/Shanghai'});
  assert.equal(sent.status,201,JSON.stringify(sent.error));
  let result;
  do{
    await new Promise(resolve=>setTimeout(resolve,100));
    result=(await request('/runs/'+sent.run.id)).run;
  }while(!['complete','failed','cancelled'].includes(result.status));
  assert.equal(result.status,'complete',JSON.stringify(result.error));
  assert.ok(batches.length>1);
  assert.ok(batches.every(batch=>!batch.includes(draft)&&!batch.includes('OTHER_ACCOUNT_SYNTHETIC')));
  const ids=new Set(batches.join('').match(/SYNTHETIC_ITEM_\d+/g));
  assert.equal(ids.size,2638);
  assert.ok(final.includes(draft)&&final.includes('Late finding'));
  assert.equal(totals[0],0);
  assert.equal(totals.at(-1),2638);
  assert.equal(result.analysis_coverage.complete,true);
  assert.equal(result.grounding.state,'verified_sources');
  assert.match(result.partial_text,/Late finding/);
});

test('hosted json-render view survives the committed receipt and history, tied to the exact read',{skip:!ready},async t=>{
  let note,step=0,providerFailure;
  const {app,user,request}=await fixture(t,async(_url,{body})=>{
    const data=JSON.parse(body),messages=JSON.stringify(data.messages);
    const call=(name,input)=>events({type:'tool_use',id:'ui'+step,name:'mcp__tormie__'+name,input},'tool_use');
    try{
      switch(++step){
        case 1:
          assert.ok(data.tools.some(tool=>tool.name==='mcp__tormie__ui_catalog'));
          return call('tormie_notes_read',{record_id:note.id,version:1});
        case 2:return call('ui_catalog',{});
        case 3:
          assert.match(messages,/s1/);
          return call('ui_present',{spec:JSON.stringify({root:'note',elements:{note:{type:'Passage',props:{ref:'s1'}}}})});
        default:
          assert.match(messages,/prepared/);
          return events({type:'text',text:'A synthetic rehearsal. [Recording](#tormie-source/'+note.id+'/1/original_text)'},'end_turn');
      }
    }catch(error){providerFailure=error;throw error;}
  },false,{TEST_VIEW:true});
  note=app.store.createRecord(user,{text:'Synthetic rehearsal.'},randomUUID());
  const conversation_id=app.agents.sharedConversation(user).id;
  const {run}=await request('/messages',{conversation_id,text:'Show me the rehearsal note.'});
  for(let i=0;i<600;i++){
    if(providerFailure)throw providerFailure;
    const state=app.runs.get(user,run.id);
    assert.notEqual(state.status,'failed',JSON.stringify(state.error));
    if(state.status==='complete'){
      const {message}=await request('/runs/'+run.id+'?receipt=1');
      assert.equal(message.answer_view?.refs.s1,note.id+':1:original_text');
      const history=await request('/messages?conversation_id='+conversation_id);
      assert.deepEqual(history.messages.find(m=>m.id===message.id).answer_view,message.answer_view);
      assert.equal(step,4);
      assert.equal(state.tool_requests.length,1);
      app.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,note.id,new Date().toISOString());
      const reopened=await request('/runs/'+run.id+'?receipt=1');
      assert.equal(reopened.message.answer_view,undefined);
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('No committed answer');
});

test('DSH card edit appends only after review and rejects stale saves',{skip:!ready},async t=>{
 const bodies=[];
 const {app,user,request}=await fixture(t,async(_url,{body})=>{
  const payload=JSON.parse(body);bodies.push(payload);
  if(bodies.length===1){
   const tool=payload.tools.find(item=>item.name.endsWith('__tormie_edit_note'));
   assert.ok(tool);
   return events({type:'tool_use',id:'draft',name:tool.name,input:{action:'append',text:'简体中文版'}},'tool_use');
  }
  return events({type:'text',text:'已起草简体版，请审阅。'},'end_turn');
 });
 const note=app.store.createRecord(user,{text:'合成介紹\n\n```text\n合成繁體版\n```'},randomUUID());
 const sent=await request('/messages',{text:'补充一个简体中文版进去',note_edit_review:true,
   card_context:{record_id:note.id,version:1}});
 assert.equal(sent.status,201,JSON.stringify(sent.error));
 let run;
 do{
  await new Promise(resolve=>setTimeout(resolve,50));
  ({run}=await request('/runs/'+sent.run.id));
 }while(['pending','running'].includes(run.status));
 assert.equal(run.status,'complete',JSON.stringify(run.error));
 assert.equal(run.tool_requests.find(r=>r.tool==='tormie_edit_note')?.result?.status,'pending_review');
 const {proposal}=await request('/messages/'+run.message_id+'/note-edit');
 assert.ok(JSON.stringify(bodies[0].messages).includes('```text'));
 assert.equal(proposal.text,note.text+'\n\n```text\n简体中文版\n```');
 assert.equal(app.store.getCurrentRecord(user,note.id).version,1);
 app.store.updateRecord(user,note.id,{text:'Another edit',expected_version:1},randomUUID());
 const stale=await request('/records/'+note.id+'/note-edit',{message_id:run.message_id,expected_version:1});
 assert.equal(stale.status,409);
 assert.equal(app.store.getCurrentRecord(user,note.id).text,'Another edit');
});

test('first-use chat loads the import Skill and returns a local picker action without writing', {skip:!ready},async t=>{
 const bodies=[];
 const {app,user,request}=await fixture(t,async(_url,{body})=>{
  bodies.push(JSON.parse(body));
  return bodies.length===1?events({type:'tool_use',name:'skill',id:'call_1',input:{name:'import-notes'}},'tool_use')
    :events({type:'text',text:'Choose the exported Markdown files in Import notes.'},'end_turn');
 });
 app.config.ai.timeout_ms=90000;
 const sent=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'Help me import my Obsidian notes',dsh_interactive:true});
 assert.equal(sent.status,201);
 let run=sent.run;
 while(['pending','running'].includes(run.status)){
  await new Promise(resolve=>setTimeout(resolve,80));
  run=(await request('/runs/'+run.id)).run;
 }
 assert.equal(run.status,'complete',JSON.stringify(run.error));
 assert.equal(run.note_import_guide,true);
 assert.equal(bodies[0].max_tokens,4096);
 assert.match(JSON.stringify(bodies[1].messages),/Google Takeout/);
 assert.equal(app.store.listRecords(user).records.length,0);
 const records=['SYNTHETIC_SOW','SYNTHETIC_HARVEST','SYNTHETIC_UNSHARED'].map((text,i)=>({
  text,kind:'text',captured_at:'2025-01-0'+(i+1)+'T00:00:00Z',meta:{source:'markdown',source_id:sha(text)}
 }));
 const imported=await request('/records/import',{records});
 assert.equal(imported.imported,3);
 assert.equal(bodies.length,2);
 const sources=imported.record_ids.slice(0,2).map((record_id,i)=>({record_id,version:1,coordinate:'original_text',quote:records[i].text}));
 const next=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'Compare the two selected notes.',sources,dsh_interactive:true});
 assert.equal(next.status,201);
 run=next.run;
 while(['pending','running'].includes(run.status)){
  await new Promise(resolve=>setTimeout(resolve,80));
  run=(await request('/runs/'+run.id)).run;
 }
 assert.equal(run.status,'complete',JSON.stringify(run.error));
 assert.equal(run.note_import_guide,undefined);
 const comparison=JSON.stringify(bodies.at(-1).messages);
 assert.equal(bodies.at(-1).max_tokens,4096);
 assert.match(comparison,/SYNTHETIC_SOW/);
 assert.match(comparison,/SYNTHETIC_HARVEST/);
 assert.doesNotMatch(comparison,/SYNTHETIC_UNSHARED/);
});

test('a configured onboarding limit is respected and exhaustion is reported as an output limit', {skip:!ready},async t=>{
 let limit;
 const {app,user,request}=await fixture(t,async(_url,{body})=>{
  limit=JSON.parse(body).max_tokens;
  return events({type:'text',text:'Synthetic partial'},'max_tokens');
 },false,{TORMIE_AI_OUTPUT_TOKENS:'512'});
 let {run}=await request('/messages',{conversation_id:app.agents.sharedConversation(user).id,text:'Help me import old notes',dsh_interactive:true});
 while(['pending','running'].includes(run.status)){
  await new Promise(resolve=>setTimeout(resolve,80));
  run=(await request('/runs/'+run.id)).run;
 }
 assert.equal(limit,512);
 assert.equal(run.error?.code,'provider_output_limit');
});
