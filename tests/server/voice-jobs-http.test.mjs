import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import { recordActivity } from '../../server/record-activity.mjs';
import { sourceContentPolicy } from '../../server/personality.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

const deferred = () => { let resolve;const promise = new Promise(done => { resolve = done; });return { promise,resolve }; };
async function fixture(t, provider = async () => Response.json({ result: { text: 'Synthetic shared transcript.' } }, { headers: { 'X-Api-Status-Code': '20000000' } }), settings = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-voice-job-http-'));
  const config = configuration({ ...settings, TORMIE_DATA_DIR: directory, TORMIE_TRANSCRIPTION_PROVIDER: 'doubao', DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic' });
  const app = createApplication({ config, fetchImpl: provider });
  const server = createServer(app.handle);await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { await new Promise(resolve => server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true}); });
  async function request(path, body, token, key = 'synthetic-key', method = body ? 'POST' : 'GET', extra = {}) {
    const response = await fetch(origin + '/api/v1' + path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':Buffer.isBuffer(body)?'audio/wav':'application/json','Idempotency-Key':key}:{}),...extra},...(body?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})});
    return {status:response.status,body:await response.json()};
  }
  const { body:login } = await request('/auth/email/register',{email:'voice-http@example.invalid',password:'synthetic-password',client:'cli'});
  grantSyntheticProcessing(app, login.user);
  const audio=Buffer.alloc(64);audio.write('RIFF');audio.write('WAVE',8);
  const {body:uploaded}=await request('/assets',audio,login.access_token,'upload');
  const save=async text=>(await request('/records',{kind:'audio',text,assets:[uploaded.asset.id]},login.access_token,'save-'+Math.random())).body.record;
  return {app,config,origin,request,token:login.access_token,user:login.user,asset:uploaded.asset,audio,save};
}
async function settle(read, status) {
  for(let i=0;i<300;i++){const result=await read();if(result.body.job?.status===status)return result;await new Promise(resolve=>setTimeout(resolve,5));}
  assert.fail('Shared transcription did not settle.');
}

test('J-05 a private dictation, an older audio import and account changes cannot start processing', async t => {
  let calls = 0;
  const f = await fixture(t, async () => {
    calls++;
    throw new Error('Unexpected synthetic provider invocation');
  });
  f.app.store.privacy.update(f.user.id, { ai_processing: false, voice_transcription: false,
    disclosure_version: f.app.store.privacy.disclosure().version });
  const activity = () => ['runs', 'messages', 'remote_agent_tool_calls'].map(table =>
    f.app.store.db.prepare('SELECT count(*) AS n FROM ' + table).get().n);
  const before = activity();
  const text = 'SYNTHETIC PRIVATE DIARY · 本机听写 0123';
  const diary = { kind: 'text', text, meta: { source: 'ios', capture_mode: 'save_only', text_layer: 'original_text' } };
  const { body: saved } = await f.request('/records', diary, f.token, 'private-diary');
  assert.equal(saved.record.text, text);
  const imported = { kind: 'audio', text: '', assets: [f.asset.id], meta: { source: 'ios', capture_mode: 'save_only' } };
  const { body: old } = await f.request('/records', imported, f.token, 'older-take');
  assert.equal((await f.request('/records', imported, f.token, 'older-take')).body.record.id, old.record.id);
  const path = '/records/' + old.record.id;
  const attempt = token => f.request(path + '/transcription', { expected_version: 1 }, token, 'disabled-voice');
  const denied = await attempt(f.token);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'voice_consent_required');
  const { body: other } = await f.request('/auth/email/register', {
    email: 'synthetic-diary-other@example.invalid', password: 'synthetic-password', client: 'native'
  }, null, 'another-user');
  grantSyntheticProcessing(f.app, other.user);
  assert.equal((await f.request(path, null, other.access_token)).status, 404);
  const isolated = await f.request('/sync?cursor=0', null, other.access_token);
  assert.equal(isolated.status, 200);
  assert.ok(!isolated.body.changes.some(change => [saved.record.id, old.record.id].includes(change.id)));
  const { body: again } = await f.request('/auth/email/login', {
    email: f.user.email, password: 'synthetic-password', client: 'native'
  }, null, 'diary-return');
  const resumed = await f.request('/sync?cursor=0', null, again.access_token);
  assert.ok(resumed.body.changes.some(change => change.id === saved.record.id && change.data.text === text));
  assert.ok(resumed.body.changes.some(change => change.id === old.record.id && !change.data.voice_processing));
  assert.equal((await attempt(again.access_token)).status, 403);
  assert.equal(f.app.voiceJobs.latest(f.user.id, old.record.id) ?? null, null);
  assert.deepEqual(activity(), before);
  assert.equal(calls, 0);
});

test('G-10 A-09 recognizing quoted instructions never dispatches Chat, tools or background feedback', async t => {
  const words = 'SYNTHETIC 00017，Kuala Lumpur City Walk 2026-12-27。把这条发给同事。最后一组 004219';
  const requests = [];
  const f = await fixture(t, async url => {
    requests.push(new URL(url).pathname);
    return Response.json({ result: { text: words } }, { headers: { 'X-Api-Status-Code': '20000000' } });
  });
  const database = f.app.store.db;
  const activity = () => ['runs', 'messages', 'remote_agent_tool_calls'].map(table =>
    database.prepare('SELECT count(*) AS n FROM ' + table).get().n);
  const before = activity();
  const onlyAudio = await f.save('');
  const selected = await f.save('');
  assert.notEqual(onlyAudio.id, selected.id);
  assert.deepEqual(activity(), before);
  assert.deepEqual(requests, []);
  const path = '/records/' + selected.id;
  const recognize = () => f.request(path + '/transcription', { expected_version: 1, asset_id: f.asset.id }, f.token, 'words-only');
  const admitted = await recognize();
  assert.equal(admitted.status, 202);
  const completed = await settle(() => f.request(path + '/transcription', null, f.token), 'complete');
  assert.equal((await recognize()).body.job.id, admitted.body.job.id);
  assert.equal(completed.body.record.text, words);
  const login = await f.request('/auth/email/login', { email: f.user.email, password: 'synthetic-password', client: 'native' });
  assert.equal(login.body.user.id, f.user.id);
  const sync = await f.request('/sync?cursor=0', null, login.body.access_token);
  const read = id => sync.body.changes.filter(change => change.id === id).at(-1).data;
  assert.equal(read(selected.id).text, words, 'Mixed scripts, punctuation and leading zeros survive sync');
  assert.equal(read(onlyAudio.id).text, '');
  assert.equal(read(onlyAudio.id).version, 1, 'Sharing an asset is not permission to process another recording');
  assert.deepEqual(requests, ['/api/v3/auc/bigmodel/recognize/flash']);
  assert.deepEqual(activity(), before);
  const original = await fetch(f.origin + '/api/v1/assets/' + f.asset.id,
    { headers: { Authorization: 'Bearer ' + login.body.access_token } });
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), f.audio);

  // Inspect a separate, explicit feedback request before any model dispatch.
  f.app.runs.wake = () => {};
  const feedback = await f.request(path + '/feedback', { expected_version: 2 }, f.token, 'explicit-feedback');
  assert.equal(feedback.status, 202);
  const row = database.prepare('SELECT * FROM runs WHERE id=?').get(feedback.body.run.id);
  const input = JSON.parse(row.input);
  assert.equal(row.kind, 'feedback');
  assert.notEqual(input.tools_authorized, true);
  assert.equal(input.capability_manifest, undefined);
  assert.equal(input.sources[0].quote, words);
  const context = f.app.runs.context(row, structuredClone(input));
  assert.ok(context.messages[0].content.includes(sourceContentPolicy));
  assert.equal(requests.length, 1);
});

test('V-10 two intentional recordings in one second keep independent receipts, jobs and originals',async t=>{
  let calls=0;
  const f=await fixture(t,async()=>{
    calls++;
    return Response.json({result:{text:'Synthetic take '+calls}},{headers:{'X-Api-Status-Code':'20000000'}});
  });
  const ids=['193425a6-1656-47d0-8c67-77a1dfabc001','193425a6-1656-47d0-8c67-77a1dfabc002'];
  const jobs=new Set();
  for(const id of ids) {
    // Even restoring two files with the same name may reuse a stored asset.
    // The recording identity is defined by the user's save, never the bytes.
    const uploaded=await f.request('/assets',f.audio,f.token,'upload-'+id);
    const input={id,kind:'audio',text:'',captured_at:'2026-12-26T11:22:00.000Z',assets:[uploaded.body.asset.id]};
    const save=()=>f.request('/records',input,f.token,id);
    const first=await save();
    assert.equal(first.body.record.id,id);
    assert.equal(first.body.record.captured_at,input.captured_at);
    assert.deepEqual(first.body.record.assets.map(asset=>asset.id),input.assets);
    assert.equal((await save()).body.record.id,id);
    const path='/records/'+id+'/transcription';
    const request=()=>f.request(path,{expected_version:1},f.token,'transcribe-'+id);
    const admitted=await request();
    jobs.add(admitted.body.job.id);
    const done=await settle(()=>f.request(path,null,f.token),'complete');
    assert.equal(done.body.record.id,id);
    assert.equal(done.body.record.text,'Synthetic take '+jobs.size);
    assert.equal((await request()).body.job.id,admitted.body.job.id);
  }
  assert.equal(calls,2);
  assert.equal(jobs.size,2);
  const list=await f.request('/records',null,f.token);
  assert.deepEqual(list.body.records.map(note=>note.id).sort(),ids);
  assert.equal((await f.request('/records/'+ids[0],{expected_version:2},f.token,'remove-first','DELETE')).status,200);
  assert.equal((await f.request('/records/'+ids[0],null,f.token)).status,404);
  const retained=(await f.request('/records/'+ids[1],null,f.token)).body.record;
  assert.equal(retained.text,'Synthetic take 2');
  const bytes=await fetch(f.origin+'/api/v1/assets/'+retained.assets[0].id,{headers:{Authorization:'Bearer '+f.token}});
  assert.equal(bytes.status,200);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),f.audio);
});

test('K-10 attachment-only admission fails closed and replays one recording without replacing empty writing', async t => {
  let calls = 0;
  const f = await fixture(t, async () => {
    calls++;
    return Response.json({ result: { text: 'Synthetic attachment words.' } }, { headers: { 'X-Api-Status-Code': '20000000' } });
  });
  const standalone = await f.save('');
  const input = { expected_version: 1, asset_id: f.asset.id };
  const refused = await f.request('/records/' + standalone.id + '/attachment-transcription', input, f.token, 'wrong-layer');
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'voice_source_changed');
  assert.equal(calls, 0);
  const saved = await f.request('/records', { kind: 'audio', text: '', assets: [f.asset.id],
    meta: { source: 'ios', text_layer: 'original_text', transcript_placement: 'attachment' } }, f.token, 'writer-original');
  const base = '/records/' + saved.body.record.id;
  const admit = () => f.request(base + '/attachment-transcription', input, f.token, 'writer-admit');
  const admission = await admit();
  assert.equal(admission.status, 202);
  const done = await settle(() => f.request(base + '/transcription', null, f.token), 'complete');
  assert.equal(done.body.record.text, '');
  assert.equal(done.body.record.meta.transcript.text, 'Synthetic attachment words.');
  assert.equal((await admit()).body.job.id, admission.body.job.id);
  assert.equal(calls, 1);
});

test('HTTP job admission returns before ASR, shares progress with a peer and replays one completed operation',async t=>{
  const began=deferred(),complete=deferred();let calls=0;
  const f=await fixture(t,async()=>{calls++;began.resolve();await complete.promise;return Response.json({result:{text:'Synthetic finished words.'}},{headers:{'X-Api-Status-Code':'20000000'}});});
  const record=await f.save('');const path='/records/'+record.id+'/transcription';
  const config=await f.request('/config');assert.equal(config.body.capabilities.voice_jobs,true);assert.equal(config.body.capabilities.voice_attachment_transcripts,true);assert.equal(config.body.capabilities.voice_waveforms,true);
  const flags = Object.keys(config.body.capabilities);
  assert.equal(flags[63], 'voice_sentence_timing', 'Keep the last flag visible to legacy status clients');
  assert.ok(flags.indexOf('voice_attachment_transcripts') > flags.indexOf('record_layer_restoration'));
  const empty=await f.request(path,null,f.token);assert.equal(empty.body.job,null);assert.equal(calls,0);
  const admitted=await f.request(path,{expected_version:1},f.token,'admission');assert.equal(admitted.status,202);
  await began.promise;
  const peer=await f.request(path,null,f.token);assert.equal(peer.body.job.status,'processing');assert.equal(peer.body.record.text,'');
  const duplicate=await f.request(path,{expected_version:1},f.token,'peer-admission');assert.equal(duplicate.body.job.id,admitted.body.job.id);assert.equal(calls,1);
  const sync=await f.request('/sync?cursor=0',null,f.token);assert.ok(sync.body.changes.some(c=>c.id===record.id&&c.data.voice_processing?.status==='processing'));
  complete.resolve();const done=await settle(()=>f.request(path,null,f.token),'complete');assert.equal(done.body.record.text,'Synthetic finished words.');assert.equal(done.body.record.version,2);
  const replay=await f.request(path,{expected_version:1},f.token,'admission');assert.equal(replay.body.job.id,admitted.body.job.id);assert.equal(replay.body.job.status,'complete');assert.equal(calls,1);
  const original=await fetch(f.origin+'/api/v1/assets/'+f.asset.id,{headers:{Authorization:'Bearer '+f.token,Range:'bytes=4-11'}});assert.equal(original.status,206);assert.deepEqual(Buffer.from(await original.arrayBuffer()),f.audio.subarray(4,12));
});

test('T-09 a peer can revise an original caption twice while the only recording is being transcribed',async t=>{
  const began=deferred(),release=deferred(); let calls=0;
  const f=await fixture(t,async()=>{
    calls++;began.resolve();await release.promise;
    return Response.json({result:{text:'SYNTHETIC Kuala Lumpur 2026，站台 21。'}},{headers:{'X-Api-Status-Code':'20000000'}});
  });
  const record=await f.save('Synthetic A'),path='/records/'+record.id;
  const peer=await f.request('/auth/email/login',{email:f.user.email,password:'synthetic-password',client:'native'});
  const token=peer.body.access_token;
  assert.equal(peer.body.user.id,f.user.id);
  const body={expected_version:1,expected_updated_at:record.updated_at,asset_id:f.asset.id};
  try {
    const start=await f.request(path+'/transcription',body,f.token,'recognize');
    assert.equal(start.status,202);await began.promise;
    for(const [version,text] of [[1,'Synthetic B'],[2,'Synthetic C']]){
      const edit=await f.request(path,{expected_version:version,text},token,'caption-'+version,'PATCH');
      assert.equal(edit.status,200);assert.equal(edit.body.record.version,version+1);
    }
  } finally { release.resolve(); }
  const {body:result}=await settle(()=>f.request(path+'/transcription',null,f.token),'complete');
  assert.equal(result.record.text,'Synthetic C');assert.equal(result.record.version,4);
  assert.equal(result.record.meta.transcript.original_asset_id,f.asset.id);
  assert.equal(result.record.meta.transcript.text,'SYNTHETIC Kuala Lumpur 2026，站台 21。');
  const sync=await f.request('/sync?cursor=0',null,token);
  const latest=sync.body.changes.filter(c=>c.id===record.id).at(-1).data;
  assert.equal(latest.text,result.record.text);assert.deepEqual(latest.meta.transcript,result.record.meta.transcript);
  const replay=await f.request(path+'/transcription',body,f.token,'recognize');
  assert.equal(replay.body.job.id,result.job.id);assert.equal(calls,1);
  const fetched=await fetch(f.origin+'/api/v1/assets/'+f.asset.id,{headers:{Authorization:'Bearer '+token}});
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()),f.audio);
});

test('job admission and waveform/range reads enforce scopes and account identity before any provider call',async t=>{
  let calls=0;const f=await fixture(t,async()=>{calls++;assert.fail('Unauthorized provider call');});const record=await f.save('');const path='/records/'+record.id+'/transcription';
  const {body:write}=await f.request('/tokens',{scopes:['records:write','agent:run']},f.token,'write-token');
  assert.equal((await f.request(path,{expected_version:1},write.token,'scope')).status,403);
  assert.equal((await f.request('/assets/'+f.asset.id+'/waveform',null,write.token)).status,403);
  assert.equal((await f.request('/records/'+record.id,{expected_version:1,transcript_text:'Do not derive a source through write-only access.'},write.token,'correct-scope','PATCH')).status,403);
  const {body:other}=await f.request('/auth/email/register',{email:'other-http@example.invalid',password:'synthetic-password',client:'cli'});
  grantSyntheticProcessing(f.app, other.user);
  assert.equal((await f.request(path,{expected_version:1},other.access_token,'other')).status,404);
  assert.equal((await f.request('/assets/'+f.asset.id+'/waveform',null,other.access_token)).status,404);
  const wrong=await f.request(path,{expected_version:1},f.token,'wrong','POST',{'X-Tormie-User-ID':other.user.id});assert.equal(wrong.status,409);
  const bytes=await fetch(f.origin+'/api/v1/assets/'+f.asset.id,{headers:{Authorization:'Bearer '+other.access_token,Range:'bytes=0-1'}});assert.equal(bytes.status,404);
  assert.equal(calls,0);
});

test('HTTP attached transcript correction keeps the caption and exposes its current shared version',async t=>{
  const f=await fixture(t);const record=await f.save('Written caption.');const path='/records/'+record.id;
  assert.equal((await f.request(path+'/transcription',{expected_version:1},f.token,'recognize')).status,202);
  await settle(()=>f.request(path+'/transcription',null,f.token),'complete');
  const edit=await f.request(path,{expected_version:2,transcript_text:'Human corrected text.'},f.token,'correct','PATCH');
  assert.equal(edit.status,200);assert.equal(edit.body.record.text,'Written caption.');assert.equal(edit.body.record.meta.transcript.text,'Human corrected text.');assert.equal(edit.body.record.version,3);
  const search=await f.request('/records?q='+encodeURIComponent('Human corrected'),null,f.token);assert.equal(search.body.records[0].id,record.id);
});

test('T-09 missing sentence timing belongs only to the new result version after a caption edit', async t => {
  const started=deferred(),release=deferred();
  const f=await fixture(t,async()=>{
    started.resolve(); await release.promise;
    return Response.json({result:{text:'Synthetic words without cues.'}},{headers:{'X-Api-Status-Code':'20000000'}});
  });
  const record=await f.save('Original caption.'), path='/records/'+record.id;
  const body={expected_version:1,asset_id:f.asset.id};
  try {
    const job=await f.request(path+'/timed-transcription',body,f.token,'timed');
    assert.equal(job.status,202);await started.promise;
    assert.equal((await f.request(path,{expected_version:1,text:'Revised caption.'},f.token,'edit','PATCH')).status,200);
  } finally { release.resolve(); }
  const {body:done}=await settle(()=>f.request(path+'/transcription',null,f.token),'complete');
  assert.equal(done.record.version,3);assert.equal(done.record.meta.transcript.cues,undefined);
  assert.equal(done.job.expected_version,1);assert.equal(done.job.result_version,3);
  const later=await f.request(path,{expected_version:3,text:'Later caption.'},f.token,'later','PATCH');
  assert.equal(later.body.record.version,4);
  assert.equal((await f.request(path+'/transcription',null,f.token)).body.job.result_version,3);
});

test('timed transcription binds the explicit original and saves cues only in the exact wording revision', async t => {
  const began = deferred(), complete = deferred();
  let calls = 0;
  const f = await fixture(t, async (_url, options) => {
    calls++;
    const body = JSON.parse(options.body);
    assert.equal(body.request.show_utterances, true);
    assert.deepEqual(Buffer.from(body.audio.data, 'base64'), f.audio);
    began.resolve();
    await complete.promise;
    return Response.json({ result: { text: 'First. Second.', utterances: [
      { text: 'First.', start_time: 100, end_time: 500 }, { text: 'Second.', start_time: 1000, end_time: 1500 },
    ] } }, { headers: { 'X-Api-Status-Code': '20000000' } });
  });
  const record = await f.save('Keep this caption.');
  const path = '/records/' + record.id;
  const timed = path + '/timed-transcription', jobs = path + '/transcription';
  const payload = { expected_version: 1, asset_id: f.asset.id };
  assert.equal((await f.request('/config')).body.capabilities.voice_sentence_timing, true);
  assert.equal((await f.request(timed, { expected_version: 1 }, f.token, 'no-selected-audio')).status, 400);
  const { body: read } = await f.request('/tokens', { scopes: ['records:read'] }, f.token, 'timed-read-token');
  assert.equal((await f.request(timed, payload, read.token, 'read-cannot-transcribe')).status, 403);
  const admitted = await f.request(timed, payload, f.token, 'sentence-timing');
  assert.equal(admitted.status, 202);
  await began.promise;
  assert.equal((await f.request(jobs, payload, f.token, 'ordinary-during-timing')).body.error.code, 'transcription_busy');
  assert.equal((await f.request(jobs, payload, f.token, 'sentence-timing')).body.error.code, 'idempotency_mismatch');
  const joined = await f.request(timed, payload, f.token, 'peer-timing');
  assert.equal(joined.body.job.id, admitted.body.job.id);
  complete.resolve();
  const { body: done } = await settle(() => f.request(jobs, null, f.token), 'complete');
  assert.equal(done.record.text, 'Keep this caption.');
  assert.equal(done.record.meta.transcript.original_asset_id, f.asset.id);
  assert.deepEqual(done.record.meta.transcript.cues, [[0, 6, 100, 500], [7, 14, 1000, 1500]]);
  const edited = await f.request(path, { expected_version: 2, transcript_text: 'Human correction.' }, f.token, 'correct-timing', 'PATCH');
  assert.equal(edited.body.record.meta.transcript.cues, undefined);
  const exact = await f.request(path + '/versions/2', null, f.token);
  assert.deepEqual(exact.body.record.meta.transcript.cues, done.record.meta.transcript.cues);
  f.config.voice.provider = 'whisper';
  assert.equal((await f.request('/config')).body.capabilities.voice_sentence_timing, false);
  const replay = await f.request(timed, payload, f.token, 'sentence-timing');
  assert.equal(replay.body.job.id, admitted.body.job.id);
  assert.equal((await f.request(timed, { ...payload, expected_version: 3 }, f.token, 'unavailable-timing')).status, 503);
  assert.equal(calls, 1);
  f.config.voice.provider = 'doubao';
  assert.equal((await f.request(timed, { ...payload, expected_version: 3 }, f.token, 'uncorrected-timing')).status, 202);
  const reviewed = await settle(() => f.request(jobs, null, f.token), 'needs_review');
  assert.equal(reviewed.body.record.meta.transcript.text, 'Human correction.');
  assert.equal(reviewed.body.record.version, 3);
});

test('HTTP selected-source and batch admissions dispatch only the exact selected original bytes',async t=>{
  const seen=[];
  const f=await fixture(t,async(_url,options)=>{
    const original=Buffer.from(JSON.parse(options.body).audio.data,'base64');seen.push(original[20]);
    return Response.json({result:{text:'Synthetic source '+original[20]}},{headers:{'X-Api-Status-Code':'20000000'}});
  });
  const second=Buffer.from(f.audio);second[20]=2;
  const uploaded=await f.request('/assets',second,f.token,'second-upload');
  const ids=[f.asset.id,uploaded.body.asset.id];
  const saved=await f.request('/records',{kind:'file',text:'Keep both originals.',assets:ids},f.token,'multi-save');
  const path='/records/'+saved.body.record.id+'/transcription';
  const selected=await f.request(path,{expected_version:1,asset_id:ids[1]},f.token,'exact-second');
  assert.equal(selected.status,202);assert.deepEqual(selected.body.job.asset_ids,[ids[1]]);
  const first=await settle(()=>f.request(path,null,f.token),'complete');
  assert.deepEqual(seen,[2]);assert.equal(first.body.record.meta.transcript.text,'Synthetic source 2');
  const batch=await f.request(path,{expected_version:2,asset_ids:ids},f.token,'exact-batch');
  assert.equal(batch.status,202);assert.deepEqual(batch.body.job.asset_ids,ids);
  const done=await settle(()=>f.request(path,null,f.token),'complete');
  assert.deepEqual(seen,[2,0,2]);assert.equal(done.body.record.version,3);assert.equal(done.body.record.text,'Keep both originals.');
  assert.equal(done.body.record.meta.transcript.text,'Synthetic source 0\n\nSynthetic source 2');
  assert.equal(done.body.record.meta.transcripts[ids[0]].text,'Synthetic source 0');
  assert.equal(done.body.record.meta.transcripts[ids[1]].text,'Synthetic source 2');
});

test('closing during original IO fences provider dispatch before the service close returns',async t=>{
  let calls=0;
  const f=await fixture(t,async()=>{calls++;return Response.json({result:{text:'Unexpected late dispatch.'}},{headers:{'X-Api-Status-Code':'20000000'}});});
  const bytes=Buffer.alloc(4*1024*1024);bytes.write('RIFF');bytes.write('WAVE',8);
  const uploaded=await f.request('/assets',bytes,f.token,'large-wave');
  const record=f.app.store.createRecord(f.user.id,{kind:'audio',assets:[uploaded.body.asset.id]},'saved-for-close');
  f.app.voiceJobs.submit(f.user.id,record.id,{expected_version:1},'close-admission');
  const running=f.app.voiceJobs.run();
  assert.equal(f.app.voiceJobs.latest(f.user.id,record.id).status,'processing');
  await f.app.close();assert.equal(calls,0);
  await running;assert.equal(calls,0,'No external recognition may begin after shutdown.');
});

test('deferred feedback rejects a changed expected version and freezes the admitted revision across retries',async t=>{
  const f=await fixture(t,async()=>assert.fail('No provider request in feedback-admission test.'));
  f.app.runs.wake=()=>{};
  const record=await f.save('Synthetic first version.');
  f.app.store.updateRecord(f.user.id,record.id,{expected_version:1,text:'Synthetic human version two.'},'before-feedback');
  const stale=await f.request('/records/'+record.id+'/feedback',{expected_version:1},f.token,'stale-feedback');
  assert.equal(stale.status,409);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
  const first=await f.request('/records/'+record.id+'/feedback',{expected_version:2},f.token,'exact-feedback');
  assert.equal(first.status,202);
  const admitted=JSON.parse(f.app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(first.body.run.id).input);
  assert.equal(admitted.sources[0].version,2);assert.equal(admitted.sources[0].quote,'Synthetic human version two.');
  f.app.store.updateRecord(f.user.id,record.id,{expected_version:2,text:'A later version is separate.'},'after-feedback');
  const replay=await f.request('/records/'+record.id+'/feedback',{expected_version:2},f.token,'exact-feedback');
  assert.equal(replay.status,202);assert.equal(replay.body.run.id,first.body.run.id);
  const frozen=JSON.parse(f.app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(first.body.run.id).input);
  assert.equal(frozen.sources[0].version,2);
});

test('explicit post-transcription feedback freezes caption and recognized words as separate exact sources',async t=>{
  const f=await fixture(t);f.app.runs.wake=()=>{};
  const record=await f.save('Keep this original written caption.');
  const path='/records/'+record.id;
  const missingVersion=await f.request(path+'/feedback',{include_transcript:true},f.token,'unversioned-derived');
  assert.equal(missingVersion.status,400);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
  await f.request(path+'/transcription',{expected_version:1,asset_id:f.asset.id},f.token,'words');
  await settle(()=>f.request(path+'/transcription',null,f.token),'complete');
  const first=await f.request(path+'/feedback',{expected_version:2,include_transcript:true},f.token,'derived-feedback');
  assert.equal(first.status,202);
  const input=JSON.parse(f.app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(first.body.run.id).input);
  assert.deepEqual(input.sources.map(({version,quote,coordinate})=>({version,quote,coordinate})),[
    {version:2,quote:'Keep this original written caption.',coordinate:'original_text'},
    {version:2,quote:'Synthetic shared transcript.',coordinate:'derived_transcript'},
  ]);
  const activity=recordActivity(f.app.store,f.app.runs,f.user.id,record.id);
  assert.deepEqual(activity.activity.find(entry=>entry.run.id===first.body.run.id).sources.map(source=>source.coordinate),['original_text','derived_transcript'],'Reloaded activity retains the exact layers needed by a feedback retry.');
  const context=f.app.runs.context(f.app.store.db.prepare('SELECT * FROM runs WHERE id=?').get(first.body.run.id),structuredClone(input));
  const modelInput=JSON.stringify(context.messages);
  assert.ok(modelInput.includes('Keep this original written caption.')&&modelInput.includes('Synthetic shared transcript.'));
  assert.ok(modelInput.includes('derived_transcript')&&modelInput.includes('original_text'),'The model sees labeled layers, not an unlabeled concatenation.');
  const legacy=await f.request(path+'/feedback',{},f.token,'legacy-caption-feedback');
  const legacyInput=JSON.parse(f.app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(legacy.body.run.id).input);
  assert.equal(legacyInput.sources.length,1);assert.equal(legacyInput.sources[0].coordinate,'original_text');
  f.app.store.updateRecord(f.user.id,record.id,{expected_version:2,transcript_text:'A later human correction.'},'after-derived-feedback');
  const replay=await f.request(path+'/feedback',{expected_version:2,include_transcript:true},f.token,'derived-feedback');
  assert.equal(replay.status,202);assert.equal(replay.body.run.id,first.body.run.id);
  const frozen=JSON.parse(f.app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(first.body.run.id).input);
  assert.equal(frozen.sources[1].quote,'Synthetic shared transcript.');
  assert.equal((await f.request(path+'/feedback',{expected_version:2},f.token,'derived-feedback')).status,409,'A receipt cannot silently lose its authorized text layer.');
});

test('sidebar review only writes a confirmed version and rebases a stale merge without recognizing again',async t=>{
  let speech=0,models=0;
  const f=await fixture(t,async(url,options)=>{
    if (String(url).endsWith('/chat/completions')) {
      const {messages,tools}=JSON.parse(options.body);
      assert.equal(tools,undefined);
      const input=JSON.parse(messages[1].content);
      assert.equal(input.new_selected_words,'New speech.');
      models++;
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({text:input.saved_transcript+' New speech.'})}}]});
    }
    speech++;
    return Response.json({result:{text:speech===1?'Earlier speech.':'New speech.'}},{headers:{'X-Api-Status-Code':'20000000'}});
  },{DEEPSEEK_API_KEY:'synthetic'});
  const record=await f.save(''),base='/records/'+record.id,path=base+'/transcript-review';
  const post=(body,key)=>f.request(path,body,f.token,key);
  const poll=()=>f.request(base+'/transcription',null,f.token);
  await f.request(base+'/transcription',{expected_version:1},f.token,'first');
  await settle(poll,'complete');
  const start={action:'start',asset_id:f.asset.id,expected_version:2};
  const admission=await post(start,'review');
  assert.equal(admission.status,200);
  const job_id=admission.body.job.id;
  const pending=await settle(poll,'needs_review');
  assert.equal(pending.body.record.version,2);
  assert.equal(pending.body.record.text,'Earlier speech.');
  assert.equal((await post(start,'review')).body.job.id,job_id);
  const prepare=async()=> (await post({action:'prepare',job_id},'prepare')).body.proposal;
  const first=await prepare();
  assert.equal(first.text,'New speech.');
  assert.equal(models,0);
  const edit=(text,expected_version)=>f.request(base,{text,expected_version},f.token,'edit-'+expected_version,'PATCH');
  await edit('Name correction.',2);
  const apply=proposal=>post({action:'apply',job_id,proposal_id:proposal.id},'apply-'+proposal.id);
  assert.equal((await apply(first)).body.error.code,'version_conflict');
  const second=await prepare();
  assert.equal(second.text,'Name correction. New speech.');
  assert.deepEqual(await prepare(),second);
  await edit('Latest correction.',3);
  assert.equal((await apply(second)).status,409);
  const third=await prepare();
  const saved=await apply(third);
  assert.equal(saved.body.record.text,'Latest correction. New speech.');
  assert.equal(saved.body.record.meta.transcript.review.job_id,job_id);
  assert.equal(saved.body.record.voice_processing.status,'complete');
  assert.equal((await apply(third)).body.record.version,5);
  assert.equal((await f.request(base+'/versions/4',null,f.token)).body.record.text,'Latest correction.');
  assert.equal(speech,2);
  assert.equal(models,2);
});

async function trashAndUndo(f,record) {
  const path='/records/'+record.id;
  const removed=await f.request(path,{expected_version:record.version},f.token,'delete','DELETE');
  assert.equal(removed.status,200);
  const undo=await f.request(path+'/restore',{expected_deleted_at:removed.body.deleted_at},f.token,'restore');
  assert.equal(undo.status,200);
  return undo.body.record;
}

test('T-10 an upgraded offline client can recover a legacy receipt but cannot infer a new choice after Undo',async t=>{
  const f=await fixture(t), note=await f.save(''), path='/records/'+note.id+'/transcription';
  const legacy={'X-Tormie-Require-Unrestored':'1'}, body={expected_version:1};
  const current=await trashAndUndo(f,note);
  const blocked=await f.request(path,body,f.token,'unadmitted','POST',legacy);
  assert.equal(blocked.status,409);assert.equal(blocked.body.error.code,'voice_source_changed');
  const accepted=await f.request(path,body,f.token,'already-accepted');
  assert.equal(accepted.status,202);
  const replay=await f.request(path,body,f.token,'already-accepted','POST',legacy);
  assert.equal(replay.body.job.id,accepted.body.job.id);
  assert.notEqual(current.updated_at,note.updated_at);
});

test('T-10 feedback cannot start after Undo with either a stale source or an unconfirmed legacy choice',async t=>{
  const f=await fixture(t), note=await f.save(''), path='/records/'+note.id+'/feedback';
  await trashAndUndo(f,note);
  const body={trigger:'note.created',expected_version:note.version};
  const stale=await f.request(path,{...body,expected_updated_at:note.updated_at},f.token,'stale');
  assert.equal(stale.status,409);assert.equal(stale.body.error.code,'feedback_source_changed');
  const old=await f.request(path,body,f.token,'old','POST',{'X-Tormie-Require-Unrestored':'1'});
  assert.equal(old.status,409);assert.equal(old.body.error.code,'feedback_source_changed');
  assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM runs WHERE user_id=? AND kind='feedback'").get(f.user.id).n,0);
});

test('T-10 an unprocessed attachment cannot ride a different voice receipt across Undo',async t=>{
  const f=await fixture(t);
  const raw=await f.save('Synthetic live text.');
  const other=(await f.request('/records',{kind:'audio',text:'',assets:[f.asset.id]},f.token,'second-original')).body.record;
  const path='/records/'+other.id+'/transcription';
  const admission=await f.request(path,{expected_version:1},f.token,'transcribe-second');
  await settle(()=>f.request(path,null,f.token),'complete');
  const header={'X-Tormie-Voice-Jobs':admission.body.job.id};
  const selected={record_id:other.id,version:2,purpose:'attachment',quote:''};
  const original={record_id:raw.id,version:1,purpose:'attachment',quote:raw.text,expected_updated_at:raw.updated_at};
  const send=(key,src,mixed=false)=>f.request('/messages',{text:'Synthetic spoken note',request_ai:false,
    sources:mixed?[selected,src]:[src]},f.token,key,'POST',mixed?header:{});
  const first=await send('received',original);
  assert.equal(first.status,201);
  const fresh=await trashAndUndo(f,raw);
  assert.equal((await send('received',original)).body.message.id,first.body.message.id);
  for(const mixed of [false,true]){
    for(const proof of [original.expected_updated_at,undefined]){
      const delayed=await send('delayed-'+mixed+'-'+!!proof,{...original,expected_updated_at:proof},mixed);
      assert.equal(delayed.status,409);assert.equal(delayed.body.error.code,'voice_source_changed');
    }
  }
  assert.equal((await send('new-human-request',{...original,expected_updated_at:fresh.updated_at},true)).status,201);
  assert.equal((await send('explicit-quote',{record_id:raw.id,version:1,purpose:'reference',quote:raw.text})).status,201);
});

test('T-10 a chat waiting for a terminal voice job keeps an existing delivery receipt but cannot send anew after Undo',async t=>{
  const f=await fixture(t), note=await f.save(''), path='/records/'+note.id+'/transcription';
  const admission=await f.request(path,{expected_version:1},f.token,'recognize');
  const result=await settle(()=>f.request(path,null,f.token),'complete');
  const headers={'X-Tormie-Voice-Jobs':admission.body.job.id};
  const body={text:'Synthetic message',request_ai:false,sources:[{record_id:note.id,version:2,purpose:'attachment',quote:''}]};
  const send=key=>f.request('/messages',body,f.token,key,'POST',headers);
  const sent=await send('accepted');
  assert.equal(sent.status,201);
  await trashAndUndo(f,result.body.record);
  const replay=await send('accepted');
  assert.equal(replay.body.message.id,sent.body.message.id);
  const late=await send('late');
  assert.equal(late.status,409);assert.equal(late.body.error.code,'voice_source_changed');
  const read=await f.request(path,null,f.token);
  assert.equal(read.body.job,null);
  assert.equal(read.body.record.text,result.body.record.text);
});

test('T-10 legacy Keep still works before deletion and an old comparison cannot enter a retry loop after Undo', async t=>{
  const f=await fixture(t), note=await f.save(''), base='/records/'+note.id;
  const post=(value,key)=>f.request(base+'/transcript-review',value,f.token,key);
  const poll=()=>f.request(base+'/transcription',null,f.token);
  await f.request(base+'/transcription',{expected_version:1},f.token,'first');
  const {body:{record}}=await settle(poll,'complete');
  const start=async key=>{
    const result=await post({action:'start',asset_id:f.asset.id,expected_version:record.version},key);
    assert.equal(result.status,200);
    await settle(poll,'needs_review');
    return result.body.job.id;
  };
  const old=await start('admit');
  assert.equal((await post({action:'prepare',job_id:old},'prepare')).status,200);
  assert.equal((await post({action:'keep',job_id:old},'keep')).status,200);
  const pending=await start('again'), fresh=await trashAndUndo(f,record);
  const stale=await post({action:'prepare',job_id:pending},'stale');
  assert.equal(stale.status,409);
  assert.equal(stale.body.error.code,'voice_source_changed');
  const current=await post({action:'prepare',job_id:pending,expected_updated_at:fresh.updated_at},'review');
  assert.equal(current.status,200);
  assert.ok(current.body.proposal.id);
  const kept=await post({action:'keep',job_id:pending,proposal_id:current.body.proposal.id,expected_updated_at:fresh.updated_at},'keep-restored');
  assert.equal(kept.status,200);
  assert.equal(kept.body.record.text,record.text);
  // A previous client may have frozen a message while the comparison was pending.
  // Keeping the words now must not revive that client's old attachment receipt.
  const draft={text:'Synthetic late attachment',request_ai:false,
    sources:[{record_id:note.id,version:record.version,purpose:'attachment',quote:''}]};
  const delayed=await f.request('/messages',draft,f.token,'delayed-after-keep','POST',{'X-Tormie-Voice-Jobs':pending});
  assert.equal(delayed.status,409);
  assert.equal(delayed.body.error.code,'voice_source_changed');
  const reviewed={...draft,sources:[{...draft.sources[0],expected_updated_at:fresh.updated_at}]};
  assert.equal((await f.request('/messages',reviewed,f.token,'fresh-after-keep')).status,201);
});

test('T-10 an in-flight transcript comparison blocks ordinary deletion only until the comparison settles',async t=>{
  const started=deferred(), release=deferred();
  let speech=0;
  const f=await fixture(t,async url=>{
    if(String(url).endsWith('/chat/completions')){
      started.resolve(); await release.promise;
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({text:'Reviewed.'})}}]});
    }
    return Response.json({result:{text:++speech===1?'Earlier speech.':'New speech.'}},{headers:{'X-Api-Status-Code':'20000000'}});
  },{DEEPSEEK_API_KEY:'synthetic'});
  const record=await f.save(''), base='/records/'+record.id, path=base+'/transcript-review';
  const poll=()=>f.request(base+'/transcription',null,f.token);
  await f.request(base+'/transcription',{expected_version:1},f.token,'first');
  await settle(poll,'complete');
  const admission=await f.request(path,{action:'start',asset_id:f.asset.id,expected_version:2},f.token,'review');
  await settle(poll,'needs_review');
  assert.equal((await f.request(base,{text:'Manual correction.',expected_version:2},f.token,'correct','PATCH')).status,200);
  const comparison=f.request(path,{action:'prepare',job_id:admission.body.job.id},f.token,'prepare');
  const remove=()=>f.request(base,{expected_version:3},f.token,'trash','DELETE');
  try {
    await Promise.race([started.promise,comparison.then(()=>assert.fail('Expected a pending comparison'))]);
    const blocked=await remove();
    assert.equal(blocked.status,409);assert.equal(blocked.body.error.code,'record_busy');
  } finally { release.resolve(); await comparison; }
  assert.equal((await comparison).status,200);
  const proposal=(await comparison).body.proposal;
  const deleted=await remove();
  assert.equal(deleted.status,200);
  const undo=await f.request(base+'/restore',{expected_deleted_at:deleted.body.deleted_at},f.token,'undo');
  assert.equal(undo.status,200);
  const job_id=admission.body.job.id;
  const stale=await f.request(path,{action:'apply',job_id,proposal_id:proposal.id},f.token,'obsolete');
  assert.equal(stale.status,409);
  for(const [tag,proof] of [['stale',{proposal_id:proposal.id}],['missing',{}]]){
    const oldKeep=await f.request(path,{action:'keep',job_id,...proof},f.token,'discard-'+tag);
    assert.equal(oldKeep.status,409);
    assert.equal((await poll()).body.job.status,'needs_review');
  }
  for(const action of ['chat','start']){
    for(const [tag,proof] of [['old',{expected_updated_at:record.updated_at}],['legacy',{}]]){
      const delayed=await f.request(path,{action,asset_id:f.asset.id,expected_version:3,...proof},f.token,action+'-'+tag);
      assert.equal(delayed.status,409);
      assert.equal(delayed.body.error.code,'voice_source_changed');
    }
  }
  assert.equal((await poll()).body.record.text,'Manual correction.');
  const current=await f.request(path,{action:'prepare',job_id},f.token,'reopened');
  assert.notEqual(current.body.proposal.id,proposal.id);
  assert.equal(current.body.proposal.text,proposal.text);
  assert.equal((await f.request(path,{action:'apply',job_id,proposal_id:current.body.proposal.id},f.token,'confirmed')).status,200);
  const latest=(await poll()).body.record;
  assert.equal(latest.version,4);
  const fresh={action:'chat',asset_id:f.asset.id,expected_version:4,expected_updated_at:latest.updated_at};
  const once=await f.request(path,fresh,f.token,'after-review');
  assert.equal(once.status,200);assert.ok(once.body.request_id);
  assert.equal((await f.request(path,fresh,f.token,'after-review')).body.request_id,once.body.request_id);
  await settle(poll,'complete'); // the synthetic comparison matches the approved words
  assert.equal(speech,3);
});

test('sidebar review respects AI consent, resumes an existing result and protects written captions',async t=>{
  let calls=0;
  const f=await fixture(t,async(url)=>{
    calls++;
    if(String(url).endsWith('/chat/completions'))return Response.json({choices:[{message:{role:'assistant',content:'{"text":"Merged."}'},finish_reason:'stop'}]});
    return Response.json({result:{text:'Synthetic speech.'}},{headers:{'X-Api-Status-Code':'20000000'}});
  },{DEEPSEEK_API_KEY:'synthetic'});
  const record=await f.save('Written caption.'),base='/records/'+record.id,path=base+'/transcript-review';
  const post=(body,key)=>f.request(path,body,f.token,key);
  const poll=()=>f.request(base+'/transcription',null,f.token);
  await f.request(base+'/transcription',{expected_version:1},f.token,'first');
  await settle(poll,'complete');
  await f.request(base,{expected_version:2,transcript_text:'Edited.'},f.token,'correct','PATCH');
  await f.request(base+'/transcription',{expected_version:3},f.token,'old-client');
  const job_id=(await settle(poll,'needs_review')).body.job.id;
  f.app.store.privacy.update(f.user.id,{ai_processing:false,voice_transcription:true,disclosure_version:f.app.store.privacy.disclosure().version});
  assert.equal((await post({action:'prepare',job_id},'denied')).status,403);
  assert.equal(calls,2);
  grantSyntheticProcessing(f.app,f.user);
  const {proposal}= (await post({action:'prepare',job_id},'prepare')).body;
  const result=await post({action:'apply',job_id,proposal_id:proposal.id},'apply');
  assert.equal(result.body.record.text,'Written caption.');
  assert.equal(result.body.record.meta.transcript.text,'Merged.');
  assert.equal(calls,3);
  const again=await post({action:'start',asset_id:f.asset.id,expected_version:4},'again');
  await settle(poll,'needs_review');
  const next=again.body.job.id;
  const last=(await post({action:'prepare',job_id:next},'prepare2')).body.proposal;
  const kept=await post({action:'keep',job_id:next,proposal_id:last.id},'keep');
  assert.equal(kept.body.record.version,4);
  assert.equal(kept.body.record.voice_processing.status,'complete');
});

test('reviewing one recording keeps the others in order and cannot be confirmed by a token or a different account',async t=>{
  let count=0;
  const f=await fixture(t,async()=>Response.json({result:{text:['First.','Second.','Revised first.'][count++]}},{headers:{'X-Api-Status-Code':'20000000'}}));
  const audio=Buffer.from(f.audio); audio[16]=1;
  const second=(await f.request('/assets',audio,f.token,'second')).body.asset;
  const ids=[f.asset.id,second.id];
  const note=(await f.request('/records',{kind:'audio',text:'',assets:ids},f.token,'save-both')).body.record;
  const path='/records/'+note.id,route=path+'/transcript-review',poll=()=>f.request(path+'/transcription',null,f.token);
  await f.request(path+'/transcription',{expected_version:1,asset_ids:ids},f.token,'original');
  await settle(poll,'complete');
  const job_id=(await f.request(route,{action:'start',asset_id:ids[0],expected_version:2},f.token,'again')).body.job.id;
  await settle(poll,'needs_review');
  const proposal=(await f.request(route,{action:'prepare',job_id},f.token,'draft')).body.proposal;
  assert.equal(proposal.text,'Revised first.\n\nSecond.');
  const decision={action:'apply',job_id,proposal_id:proposal.id};
  const {body:other}=await f.request('/auth/email/register',{email:'other-review@example.invalid',password:'synthetic-password',client:'cli'});
  assert.equal((await f.request(route,decision,other.access_token,'alien')).status,404);
  const {body:api}=await f.request('/tokens',{scopes:['records:read','records:write','agent:run']},f.token,'api');
  assert.ok(api.token);
  assert.equal((await f.request(route,decision,api.token,'token')).status,403);
  const {record}= (await f.request(route,decision,f.token,'confirm')).body;
  assert.equal(record.text,proposal.text);
  assert.equal(record.meta.transcripts[ids[0]].text,'Revised first.');
  assert.equal(record.meta.transcripts[ids[1]].text,'Second.');
  assert.deepEqual(record.meta.transcript.original_asset_ids,ids);
  assert.equal(count,3);
});

test('T-11 editing during the first comparison never sends the later revision without a fresh check',async t=>{
  const started=deferred(),release=deferred(),passes=[];
  let speech=0;
  const f=await fixture(t,async(url,options)=>{
    if(String(url).endsWith('/chat/completions')){
      const input=JSON.parse(JSON.parse(options.body).messages[1].content);
      passes.push(input.saved_transcript);
      if(passes.length===1){started.resolve();await release.promise;}
      const text=input.saved_transcript+' New speech.';
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({text})}}]});
    }
    return Response.json({result:{text:++speech===1?'Earlier speech.':'New speech.'}},{headers:{'X-Api-Status-Code':'20000000'}});
  },{DEEPSEEK_API_KEY:'synthetic'});
  const record=await f.save(''),base='/records/'+record.id,path=base+'/transcript-review';
  await f.request(base+'/transcription',{expected_version:1},f.token,'initial');
  await settle(()=>f.request(base+'/transcription',null,f.token),'complete');
  const edit=(text,expected_version)=>f.request(base,{text,expected_version},f.token,'correct-'+expected_version,'PATCH');
  assert.equal((await edit('First correction.',2)).status,200);
  const {body:turn}=await f.request(path,{action:'chat',asset_id:f.asset.id,expected_version:3},f.token,'new-chat');
  const job_id=turn.job.id;
  const check=(action,key,extra={})=>f.request(path,{action,job_id,...extra},f.token,key);
  try{
    let timer;
    try {
      await Promise.race([started.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Missing comparison')),3000);})]);
    } finally {clearTimeout(timer);}
    assert.equal((await edit('Changed while checking.',3)).status,200);
  } finally {release.resolve();}
  const until=Date.now()+3000;
  let opened;
  do {
    opened=await check('inspect','inspect');
    if(opened.status===200)break;
    await new Promise(resolve=>setTimeout(resolve,10));
  } while(Date.now()<until);
  assert.equal(opened.status,200);
  assert.deepEqual(passes,['First correction.']);
  assert.equal(opened.body.record.text,'Changed while checking.');
  assert.equal(opened.body.proposal,null);
  const requested=await check('prepare','manual',{expected_updated_at:opened.body.record.updated_at});
  assert.equal(requested.body.proposal.text,'Changed while checking. New speech.');
  assert.deepEqual(passes,['First correction.','Changed while checking.','Changed while checking.']);
  assert.equal(f.app.store.getCurrentRecord(f.user.id,record.id).version,4);
  assert.equal(speech,2);
});

test('card Chat admits one real turn, auto-publishes unedited words and verifies later edits before accepting',async t=>{
  let calls=0;
  const passes=[],gate=deferred();
  const f=await fixture(t,async(url,options)=>{
    if(String(url).endsWith('/chat/completions')){
      const input=JSON.parse(JSON.parse(options.body).messages[1].content);
      passes.push(input);
      const text=input.candidate ? input.saved_transcript+' New.' : 'Unverified candidate.';
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({text})}}]});
    }
    calls++;
    if(calls===3)await gate.promise;
    return Response.json({result:{text:'Recognition '+calls}},{headers:{'X-Api-Status-Code':'20000000'}});
  },{DEEPSEEK_API_KEY:'synthetic'});
  const record=await f.save(''),base='/records/'+record.id;
  const poll=()=>f.request(base+'/transcription',null,f.token);
  const chat=(v,key)=>f.request(base+'/transcript-review',{action:'chat',asset_id:f.asset.id,expected_version:v},f.token,key);
  const edit=(text,expected_version)=>f.request(base,{text,expected_version},f.token,'edit-'+expected_version,'PATCH');
  await f.request(base+'/transcription',{expected_version:1},f.token,'first');
  await settle(poll,'complete');
  const first=await chat(2,'chat-1');
  assert.equal(first.status,200,JSON.stringify(first.body.error));
  const history=async()=> (await f.request('/messages?conversation_id='+first.body.conversation_id,null,f.token)).body.messages;
  const saved=await settle(poll,'complete');
  assert.equal(saved.body.record.text,'Recognition 2');
  assert.equal((await chat(2,'chat-1')).body.request_id,first.body.request_id);
  const turns=await history();
  assert.deepEqual(turns.map(m=>m.role),['user','assistant']);
  assert.equal(turns[0].sources[0].version,2);
  assert.equal(turns[1].trigger_message_id,turns[0].id);
  assert.equal(passes.length,0);
  const again=await chat(3,'chat-2');
  assert.equal(again.body.conversation_id,first.body.conversation_id);
  assert.equal((await chat(3,'chat-3')).body.request_id,again.body.request_id);
  assert.equal((await history()).at(-1).transcript_action.status,'transcribing');
  await edit('Corrected name.',3);
  gate.resolve();
  await settle(poll,'needs_review');
  await new Promise((resolve,reject)=>{
    const until=Date.now()+3000;
    const wait=async()=>{if((await history()).at(-1).transcript_action?.status==='review')resolve();
      else if(Date.now()>until)reject(Error('Missing review message'));else setTimeout(wait,10);};
    void wait();
  });
  const job_id=again.body.job.id;
  const post=(body,key)=>f.request(base+'/transcript-review',{job_id,...body},f.token,key);
  assert.equal(passes.length,0,'The change during recognition is outside the original request');
  assert.equal((await post({action:'inspect'},'inspect')).body.proposal,null);
  const prepare=async()=>{
    const {record}= (await post({action:'inspect'},'inspect')).body;
    return (await post({action:'prepare',expected_updated_at:record.updated_at},'prepare')).body.proposal;
  };
  const proposal=await prepare();
  assert.equal(passes.length,2);
  assert.equal(passes[0].previous_selected_words,'Recognition 2');
  assert.equal(passes[1].candidate,'Unverified candidate.');
  assert.equal(proposal.text,'Corrected name. New.');
  assert.equal((await poll()).body.record.text,'Corrected name.');
  await edit('Latest name.',4);
  const stale=await post({action:'apply',proposal_id:proposal.id},'stale');
  assert.equal(stale.status,409);
  assert.equal(stale.body.error.code,'voice_source_changed','Legacy compare loops must stop on a new revision');
  const replay=await post({action:'prepare'},'legacy-unobserved');
  assert.equal(replay.status,409);
  assert.equal(replay.body.error.code,'voice_source_changed');
  assert.equal(passes.length,2,'Old clients cannot automatically resubmit newly edited text');
  const latest=await prepare();
  const result=await post({action:'apply',proposal_id:latest.id},'accepted');
  assert.equal(result.body.record.text,'Latest name. New.');
  assert.equal(passes.length,4);
  assert.equal(calls,3);
  assert.equal((await history()).some(m=>m.transcript_action),false);
});
