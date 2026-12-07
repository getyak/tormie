import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import { recordActivity } from '../../server/record-activity.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

const deferred = () => { let resolve;const promise = new Promise(done => { resolve = done; });return { promise,resolve }; };
async function fixture(t, provider = async () => Response.json({ result: { text: 'Synthetic shared transcript.' } }, { headers: { 'X-Api-Status-Code': '20000000' } })) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-voice-job-http-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_TRANSCRIPTION_PROVIDER: 'doubao', DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic' });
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

test('HTTP job admission returns before ASR, shares progress with a peer and replays one completed operation',async t=>{
  const began=deferred(),complete=deferred();let calls=0;
  const f=await fixture(t,async()=>{calls++;began.resolve();await complete.promise;return Response.json({result:{text:'Synthetic finished words.'}},{headers:{'X-Api-Status-Code':'20000000'}});});
  const record=await f.save('');const path='/records/'+record.id+'/transcription';
  const config=await f.request('/config');assert.equal(config.body.capabilities.voice_jobs,true);assert.equal(config.body.capabilities.voice_waveforms,true);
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
