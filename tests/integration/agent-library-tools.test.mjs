import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { TormieClient } from '../../packages/cli/client.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { runKnowledgeCli } from '../fixtures/cli-before-rust/knowledge.mjs';
import { RunTools } from '../../server/run-tools.mjs';
import { LIBRARY_CONNECTION_ID } from '../../packages/knowledge/library-tools.mjs';
import { randomUUID } from 'node:crypto';
import { libraryAgentFetch, organizerResponse, quietHarbour as example } from '../fixtures/library-agent.mjs';

const reflection = '但世界似乎需要更多独立作品。';

async function fixture(t, { provider = libraryAgentFetch } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-library-http-'));
  const app = createApplication({
    config: configuration({
      TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: provider ? 'deepseek' : 'none',
      ...(provider ? { DEEPSEEK_API_KEY: 'synthetic-key', DEEPSEEK_BASE_URL: 'https://model.example.invalid' } : {})
    }),
    ...(provider ? { fetchImpl: provider } : {}), startBackgroundWork: false
  });
  const listener = createServer(app.handle);
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => listener.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const account = app.store.createUser('synthetic-library@example.invalid', 'synthetic-password');
  const friend = app.store.createUser('synthetic-library-peer@example.invalid', 'synthetic-password');
  const connect = (owner, scopes) => new TormieClient({
    baseUrl, expectedUserId: owner.id,
    token: app.store.issueSession(owner.id, scopes ? { kind: 'api', scopes } : {}).token
  });
  return { app, account, friend, connect };
}

async function enableOrganization(owner) {
  const { disclosure } = await owner.request('/privacy');
  await owner.request('/privacy', { method:'PUT', body:{
    ai_processing:true, voice_transcription:false, disclosure_version:disclosure.version
  } });
  const { organization } = await owner.request('/library/settings');
  await owner.request('/library/settings', { method:'PATCH', body:{
    enabled:true, disclosure_version:organization.disclosure_version
  } });
}

test('Library classification follows the Agent result after account enrollment', async t => {
  const processed = [];
  const provider = async (url, options) => {
    assert.equal(url, 'https://model.example.invalid/chat/completions');
    const input = JSON.parse(options.body);
    const { text } = JSON.parse(input.messages.at(-1).content);
    processed.push(text);
    const entries = text === example ? [{
      type: 'film.watch', primary: { type: 'film', name: 'The Quiet Harbour' },
      evidence_kind: 'direct_experience', summary: example, quote: example,
      fields: { title: 'The Quiet Harbour' }, date: 'Tonight'
    }] : [];
    return organizerResponse({entries});
  };
  const { app, account, connect } = await fixture(t, { provider });
  const owner = connect(account);
  const send = (path, body, key, method = 'POST') => owner.request(path, { method, body, key });
  const original = await send('/library/captures', { text: reflection }, 'before-enrollment');
  assert.equal(original.record.text, reflection);
  assert.equal(original.organization.status, 'not_requested');
  assert.equal(await app.library.processNext(), false);
  assert.deepEqual(processed, []);

  const settings = await owner.request('/library/settings');
  assert.equal(settings.enabled, false);
  await enableOrganization(owner);
  const note = await send('/library/captures', { text: reflection }, 'after-enrollment');
  const film = await send('/library/captures', { text: example }, 'film');
  assert.equal(note.organization.status, 'queued');
  assert.equal(film.organization.status, 'queued');
  assert.deepEqual(processed, []);
  await app.library.processNext();
  await app.library.processNext();
  assert.deepEqual(new Set(processed), new Set([reflection, example]));
  const result = await owner.request('/library/records/' + note.record.id + '/organization');
  assert.equal(result.organization.status, 'ready');
  assert.deepEqual(result.organization.entries, []);
  const organized = await owner.request('/library/records/' + film.record.id + '/organization');
  assert.equal(organized.organization.entries[0].source.quote, example);
  assert.equal(organized.organization.entries[0].source.version, 1);
});

test('shared Library is an explicit workspace capability with separate write grants', async t => {
  const { account, friend, connect } = await fixture(t);
  const owner = connect(account);
  const read = connect(account, ['records:read', 'library:read']);
  const old = connect(account, ['records:read', 'records:write']);
  const peer = connect(friend, ['records:read', 'library:read']);
  assert.equal((await owner.config()).capabilities.shared_library, true);
  await assert.rejects(old.request('/library/search', { method: 'POST', body: {} }), { code: 'scope_denied' });
  await assert.rejects(read.request('/library/captures', { method: 'POST', body: { text: example }, key: 'denied' }), { code: 'scope_denied' });
  await enableOrganization(owner);
  const writer = connect(account, ['records:write', 'library:write']);
  const writeOnly = await writer.request('/library/captures', {method:'POST', body:{text:example}, key:'write-only'});
  assert.equal(writeOnly.organization.status, 'not_requested');
  assert.equal(writeOnly.record.text,example);
  const captured = await owner.request('/library/captures', { method: 'POST', body: { text: example }, key: 'first' });
  assert.equal(captured.record.text, example);
  assert.equal(captured.organization.status, 'queued');
  const repeated = await owner.request('/library/captures', { method: 'POST', body: { text: example }, key: 'first' });
  assert.equal(repeated.record.id, captured.record.id);
  await assert.rejects(peer.request('/library/records/' + captured.record.id + '/organization'), { status: 404 });
  assert.equal((await read.request('/library/records/' + captured.record.id + '/organization')).organization.status, 'queued');
  const ordinary = await old.createNote({ text: 'Save only.' }, 'ordinary');
  assert.equal((await owner.request('/library/records/' + ordinary.record.id + '/organization')).organization.status, 'not_requested');
});

test('MCP discovers shared Library reads under the new workspace grant', async t => {
  const { account, connect } = await fixture(t);
  const transport = connect(account, ['records:read', 'library:read']);
  const server = await createTormieMcp({ client: transport, requestedScopes: ['records:read', 'library:read', 'records:write', 'library:write'] });
  const client = new Client({ name: 'synthetic-library', version: '1' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  t.after(async () => { await client.close(); await server.close(); });
  const names = (await client.listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes('tormie_library_recall'));
  assert.ok(names.includes('tormie_notes_read'));
  assert.ok(!names.includes('tormie_library_capture'));
  assert.ok(!names.includes('tormie_library_propose_change'));
  const search = await client.callTool({ name: 'tormie_library_search', arguments: {} });
  assert.equal(search.isError, undefined);
  assert.deepEqual(search.structuredContent.data.entities, []);
  const cli = await runKnowledgeCli(['library', 'recall', '--question', 'What have I watched?'], { client:transport });
  assert.equal(cli.handled, true);
  assert.deepEqual(cli.result.evidence, []);
});

test('confirming an exclusion fences Library and legacy note tools while preserving the owner original', async t => {
  const { app, account, connect } = await fixture(t);
  const owner = connect(account);
  const otherAgent = connect(account, ['library:read','library:write','records:read']);
  const oldAgent = connect(account, ['records:read','records:write','messages:read','space:read']);
  await enableOrganization(owner);
  const capture = await owner.request('/library/captures', { method:'POST', body:{ text:'今晚和小林看了《夜王》，散场后他说更喜欢开心果冰淇淋。' }, key:'movie' });
  await app.library.processNext();
  const original = capture.record;
  const quoted = app.store.createMessage(account.id,{text:'Consider that earlier preference.',sources:[{record_id:original.id,version:1}]},'source-message');
  const anchor = (await owner.createNote({text:'Opened separately.'},'visible-card')).record;
  const cardContext={record_id:anchor.id,version:1,coordinate:'original_text'};
  const card=await owner.createMessage({text:'Keep these notes together',card_context:cardContext,
    sources:[{record_id:original.id,version:1,coordinate:'original_text',quote:'开心果冰淇淋'}]},'card-with-source');
  const lookup='/conversations/card-context?'+new URLSearchParams(cardContext);
  assert.equal((await oldAgent.request(lookup)).context.sources[0].quote,'开心果冰淇淋');
  const answer=app.store.insertMessage(account.id,{text:'From the companion note: 开心果冰淇淋',conversation_id:card.conversation.id},'assistant');
  app.store.db.prepare(`INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at)
    VALUES (?,?,?,'conversation',?,'complete',?,?,?)`).run(randomUUID(),account.id,answer.conversation_id,
    JSON.stringify({sources:card.message.sources}),answer.id,answer.created_at,answer.created_at);
  const work='/record-work?record_ids='+anchor.id;
  assert.match((await oldAgent.request(work)).work[0].text,/开心果/);
  const recover = await owner.request('/library/recall', { method:'POST', body:{question:'小林喜欢什么冰淇淋口味？'} });
  assert.ok(recover.evidence.some(item=>item.source.record_id===original.id));
  const change = await otherAgent.request('/library/changes', { method:'POST', body:{ operation:'exclude_source', target_id:original.id, expected_revision:1 }, key:'exclude-source' });
  const confirm = '/library/changes/' + change.id + '/confirm';
  await assert.rejects(otherAgent.request(confirm, {method:'POST',body:{},key:'agent-cannot-confirm'}), {code:'session_required'});
  assert.equal((await owner.request(confirm,{method:'POST',body:{},key:'confirmed'})).status,'applied');
  assert.equal(app.library.validateEvidence(account.id, recover.evidence),false);
  await assert.rejects(oldAgent.note(original.id), {status:404});
  await assert.rejects(oldAgent.request('/records/'+original.id,{method:'PATCH',body:{expected_version:1,tags:[]},key:'source-replay'}), {status:404});
  await assert.rejects(oldAgent.request('/records/'+original.id+'/replies'), {status:404});
  const legacyHistory = await oldAgent.messages({conversation_id:quoted.conversation_id});
  assert.equal(legacyHistory.messages.find(item=>item.id===quoted.id).text,'');
  assert.deepEqual((await oldAgent.request(lookup)).context.sources,[]);
  assert.equal((await oldAgent.request(work)).work[0].text,'');
  assert.match((await owner.request(work)).work[0].text,/开心果/);
  assert.equal((await owner.request(lookup)).conversation.id,card.conversation.id);
  const synchronized = await oldAgent.sync();
  assert.doesNotMatch(JSON.stringify(synchronized),/开心果/);
  const found = await oldAgent.callCardTool('tormie_notes_search', {query:'开心果'});
  assert.equal(found.result.items.length,0);
  assert.deepEqual((await oldAgent.notes()).records.map(record=>record.id),[anchor.id]);
  assert.equal((await owner.note(original.id)).record.text,original.text);
});

test('built-in Library discovery observes one account setting and Conversation only', async t => {
  const { app, account, connect } = await fixture(t);
  const owner = connect(account);
  const input = { capability_manifest: { mode:'custom', skills:[] } };
  const row = { user_id:account.id, kind:'conversation' };
  const matches = (runtime,name) => runtime.definitions().some(tool=>tool.function.name===name);
  const runtime = new RunTools(app.runs,row,input);
  assert.equal(matches(runtime,'tormie_library_recall'),false);
  const settings = await owner.request('/library/settings',{method:'PATCH',body:{agent_read_enabled:true}});
  assert.equal(settings.enabled,false);
  assert.equal(settings.agent_read_enabled,true);
  assert.ok(matches(runtime,'tormie_library_recall'));
  const chatOnly = new RunTools(app.runs,row,{capability_manifest:{mode:'none',skills:[]}});
  assert.equal(matches(chatOnly,'tormie_library_recall'),false);
});

test('Agent Library recall defaults relative time clues to the conversation timezone', async t => {
  const { app, account, connect } = await fixture(t);
  const owner = connect(account);
  await owner.request('/library/settings',{method:'PATCH',body:{agent_read_enabled:true}});
  const calls = [];
  app.library.recall = (user, input, options) => { calls.push(input); return { evidence: [], coverage: { entries: 0 } }; };
  const runtime = new RunTools(app.runs, { user_id: account.id, kind: 'conversation' },
    { dsh_timezone: 'Asia/Shanghai', capability_manifest: { mode: 'custom', skills: [] } });
  const call = id => [{ id, function: { name: 'tormie_library_recall' } }];
  runtime.recordLibraryRecall(call('synthetic-time'), '', { question: '昨天 电影' });
  assert.equal(calls[0].timezone, 'Asia/Shanghai');
  runtime.recordLibraryRecall(call('synthetic-explicit'), '', { question: '昨天 电影', timezone: 'UTC' });
  assert.equal(calls[1].timezone, 'UTC');
});

test('Library history is shared across eligible Agents and stops replaying through dependent replies', async t => {
  const { app, account, connect } = await fixture(t);
  const owner = connect(account);
  const user = account.id;
  await enableOrganization(owner);
  await owner.request('/library/settings',{method:'PATCH',body:{agent_read_enabled:true}});
  await owner.request('/library/captures',{method:'POST',body:{text:example},key:'history-capture'});
  await app.library.processNext();
  const result = app.library.recall(user,{question:'What films have I watched?',entry_types:['film.watch']},{includeOriginals:false});
  assert.ok(result.evidence.length);
  const evidence = app.runs.conversationTools.evidence;
  const save = (text, input) => {
    const message = app.store.insertMessage(user,{text},'assistant');
    app.store.db.prepare(`INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at)
      VALUES (?,?,?,'conversation',?,'complete',?,?,?)`).run(randomUUID(),user,message.conversation_id,
      JSON.stringify({capability_provenance_version:1,memory_manifest:[],...input}),message.id,message.created_at,message.created_at);
    return message;
  };
  const first = save('You watched The Quiet Harbour.',{agent_id:'tormie',tool_state:{requests:[
    {connection_id:LIBRARY_CONNECTION_ID,status:'complete',result},
  ]}});
  const anotherAgent = {agent_id:randomUUID(),capability_manifest:{mode:'custom'}};
  const admitted = evidence.inspect(user,first,undefined,anotherAgent);
  assert.equal(admitted.state,'eligible');
  assert.ok(admitted.capability_evidence.sources.some(ref=>ref.message_id===first.id));
  const continuation = save('That was the film from your last answer.',{capability_evidence:admitted.capability_evidence});
  assert.equal(evidence.inspect(user,continuation,undefined,anotherAgent).state,'eligible');
  const chatOnly = {...anotherAgent,capability_manifest:{mode:'none'}};
  assert.equal(evidence.inspect(user,first,undefined,chatOnly).state,'ineligible');
  assert.equal(evidence.inspect(user,continuation,undefined,chatOnly).state,'ineligible');
  await owner.request('/agents/tormie/capabilities',{method:'PATCH',body:{expected_revision:0,mode:'none'}});
  assert.equal(evidence.inspect(user,continuation,undefined,{agent_id:'tormie'}).state,'ineligible');
  await owner.request('/library/settings',{method:'PATCH',body:{agent_read_enabled:false}});
  assert.equal(evidence.inspect(user,continuation,undefined,anotherAgent).state,'ineligible');
});

test('legacy Agent attachment reads and reattachment respect excluded notes', async t => {
  const { app, account, connect } = await fixture(t);
  const user=account.id;
  const owner=connect(account);
  const agent=connect(account,['records:read','records:write','agent:run']);
  const asset = randomUUID();
  app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(asset,user,'synthetic',
    'synthetic.txt','text/plain',4,'unused-test-file',new Date().toISOString());
  const added=await agent.createNote({text:'A synthetic attachment.',assets:[asset]},'attachment-create');
  const change=await owner.request('/library/changes',{method:'POST',key:'attachment-exclusion',body:{
    operation:'exclude_source',target_id:added.record.id,expected_revision:1,
  }});
  await owner.request('/library/changes/'+change.id+'/confirm',{method:'POST',body:{},key:'attachment-confirm'});
  assert.equal((await owner.request('/assets')).assets[0].id,asset);
  assert.deepEqual((await agent.request('/assets')).assets,[]);
  await assert.rejects(agent.request('/assets/'+asset),{status:404});
  const {disclosure}=await owner.request('/privacy');
  await owner.request('/privacy',{method:'PUT',body:{ai_processing:false,voice_transcription:true,disclosure_version:disclosure.version}});
  await assert.rejects(agent.request('/voice/transcribe',{method:'POST',body:{asset_id:asset},key:'excluded-voice'}),{status:404});
  await assert.rejects(agent.createNote({text:'A synthetic attachment.',assets:[asset]},'attachment-create'),{status:404});
  await assert.rejects(agent.createNote({text:'Try to attach the hidden file.',assets:[asset]},'attachment-reattach'),{status:404});
  const visible = (await owner.createNote({text:'A visible synthetic note.'},'visible-edit-target')).record;
  await assert.rejects(agent.request('/records/'+visible.id,{method:'PATCH',body:{
    expected_version:visible.version,append_asset_ids:[asset],
  },key:'excluded-asset-edit'}),{status:404});
  const unchanged = (await owner.request('/records/'+visible.id)).record;
  assert.equal(unchanged.version,visible.version);
  assert.deepEqual(unchanged.assets,[]);
  await assert.rejects(agent.request('/assets/'+asset),{status:404});
  await owner.createNote({text:'Independently shared.',assets:[asset]},'attachment-independent');
  assert.equal((await agent.request('/assets')).assets[0].id,asset);
});

test('a failing Library tool returns a readable tool error instead of a protocol error', async t => {
  const { account, connect } = await fixture(t);
  const transport = connect(account, ['records:read', 'library:read']);
  const server = await createTormieMcp({ client: transport, requestedScopes: ['records:read', 'library:read'] });
  const client = new Client({ name: 'synthetic-library-error', version: '1' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  t.after(async () => { await client.close(); await server.close(); });
  // A strict client rejects an error envelope that claims the declared output shape.
  const missing = await client.callTool({ name: 'tormie_library_read', arguments: { target: 'entity', id: randomUUID() } });
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent, undefined);
  assert.equal(JSON.parse(missing.content[0].text).error.code, 'not_found');
});
