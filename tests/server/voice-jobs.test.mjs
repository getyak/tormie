import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { VoiceJobService } from '../../server/voice-jobs.mjs';
import { createTranscriptReview } from '../../server/transcript-review.mjs';

const transcript = text => ({ text, provider: 'doubao', derived: true });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function eventually(read, accept) {
  const until = Date.now() + 3000;
  while (Date.now() < until) { const value = read(); if (accept(value)) return value; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail('Expected shared voice state did not settle.');
}
function fixture(t, recognize = async () => transcript('Synthetic recognized words.')) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-voice-jobs-'));
  const store = new Store(directory);
  const user = store.createUser('synthetic-voice@example.invalid', 'synthetic-password');
  const assetID = randomUUID();
  store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(assetID, user.id, 'a'.repeat(64), 'synthetic.wav', 'audio/wav', 64, join(directory, 'synthetic.wav'), new Date().toISOString());
  const asset = store.asset(user.id, assetID);
  let jobs = new VoiceJobService({ store, recognize });
  t.after(async () => { await jobs.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  const save = (text = '') => store.createRecord(user.id, { kind: 'audio', text, assets: [assetID], meta: { source: 'web' } }, randomUUID());
  return { store, user, asset, save, get jobs() { return jobs; }, replace(service) { jobs = service; } };
}

function multiSource(f) {
  const id = randomUUID();
  f.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, f.user.id, 'b'.repeat(64), 'second.mp4', 'video/mp4', 64, '/synthetic/second.mp4', new Date().toISOString());
  return f.store.createRecord(f.user.id, { kind: 'file', text: 'Original multi-source caption.', assets: [f.asset.id, id], meta: { source: 'web' } }, randomUUID());
}

test('D-06 a new recognition retires restoration metadata on the new version only', async t => {
  const f = fixture(t);
  const voice = f.store.createRecord(f.user.id,{kind:'audio',text:'Original speech',assets:[f.asset.id],
    meta:{text_layer:'derived_transcript',transcript:{derived:true,text:'Original speech',provider:'doubao',
      original_asset_id:f.asset.id}}},'initial');
  const changed = f.store.updateRecord(f.user.id,voice.id,{expected_version:1,transcript_text:'Changed speech'},'correct');
  const restored = f.store.updateRecord(f.user.id,voice.id,{expected_version:2,expected_updated_at:changed.updated_at,
    original_asset_id:f.asset.id,restore_transcript_from_version:1},'restore');
  assert.equal(restored.meta.transcript_restoration.from_version,1);
  assert.equal(f.jobs.latest(f.user.id,voice.id),null);
  f.jobs.submit(f.user.id,voice.id,{expected_version:3},'new-request');
  f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id,voice.id), job => job?.status === 'complete');
  const current = f.store.getCurrentRecord(f.user.id,voice.id);
  assert.equal(current.text,'Synthetic recognized words.');
  assert.equal(current.meta.transcript_restoration,undefined);
  assert.deepEqual(f.store.getRecordVersion(f.user.id,voice.id,3).record.meta.transcript_restoration,
    restored.meta.transcript_restoration);
});

test('an explicit source selects only the attached original the person requested', async t => {
  const seen = [], f = fixture(t, async (_user, asset) => { seen.push(asset.id); return transcript('Selected second original.'); });
  const record = multiSource(f), second = record.assets[1].id;
  const admitted = f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_id: second }, 'second-only');
  assert.equal(admitted.job.asset_id, second);assert.deepEqual(admitted.job.asset_ids, [second]);
  f.jobs.start();
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), r => r.job?.status === 'complete');
  assert.deepEqual(seen, [second]);assert.equal(done.record.text, record.text);
  assert.equal(done.record.meta.transcript.original_asset_id, second);
  assert.equal(done.record.meta.transcripts[second].text, 'Selected second original.');
  assert.equal(done.record.meta.transcripts[f.asset.id], undefined);
  assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_id: f.asset.id }, 'second-only'), { code: 'idempotency_mismatch' });
});

test('a selected batch is one durable job and one revision, retaining each original and derived source', async t => {
  const seen = [], f = fixture(t, async (_user, asset) => { seen.push(asset.id); return transcript(asset.id === f.asset.id ? 'First audible words.' : 'Second audible words.'); });
  const record = multiSource(f), ids = record.assets.map(a => a.id);
  const first = f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_ids: ids.toReversed() }, 'batch');
  const peer = f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_ids: ids }, 'peer-batch');
  assert.equal(first.job.id, peer.job.id);assert.deepEqual(first.job.asset_ids, ids);
  assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_id: ids[0] }, 'different-intent'), { code: 'transcription_busy' });
  f.jobs.start();
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), r => r.job?.status === 'complete');
  assert.deepEqual(seen, ids);assert.equal(done.record.version, 2);assert.equal(done.record.text, record.text);
  assert.equal(done.record.meta.transcript.text, 'First audible words.\n\nSecond audible words.');
  assert.deepEqual(done.record.meta.transcript.original_asset_ids, ids);
  assert.equal(done.record.meta.transcript.original_asset_id, undefined, 'A combined transcript must not claim only one source.');
  for (const id of ids) assert.equal(done.record.meta.transcripts[id].original_asset_id, id);
  assert.equal(f.store.getRecord(f.user.id, record.id).versions.length, 2);
  assert.equal(f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_ids: ids.toReversed() }, 'batch').job.id, first.job.id);
});

test('invalid, duplicated or unattached source selectors never dispatch recognition', t => {
  const f = fixture(t, async () => assert.fail('No invalid source may leave the service.')), record = multiSource(f);
  for (const fields of [{ asset_id: randomUUID() }, { asset_id: '' }, { asset_ids: [] }, { asset_ids: [f.asset.id, f.asset.id] }, { asset_ids: 'all' }, { asset_id: f.asset.id, asset_ids: [f.asset.id] }]) {
    assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version: 1, ...fields }, randomUUID()), e => e.code === 'invalid_voice_sources');
  }
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM record_voice_jobs').get().n, 0);
});

test('repeated attachment links to the same original retain compatible admission and one derived result', async t => {
  let calls = 0;
  const f = fixture(t, async () => { calls++; return transcript('One unique original.'); });
  const record = f.store.createRecord(f.user.id, { kind: 'audio', text: 'Keep the duplicate links.', assets: [f.asset.id, f.asset.id] }, 'repeated-links');
  const first = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'legacy-duplicate');
  assert.equal(f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_id: f.asset.id }, 'explicit-duplicate').job.id, first.job.id);
  f.jobs.start();
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), r => r.job?.status === 'complete');
  assert.equal(calls, 1);assert.equal(done.record.meta.transcript.text, 'One unique original.');
  assert.equal(done.record.assets.length, 2);assert.equal(done.record.version, 2);
});

test('explicit batch retry reuses confirmed partial results and never silently rewrites a human aggregate', async t => {
  const seen = []; let failSecond = true;
  const f = fixture(t, async (_user, asset) => { seen.push(asset.id); if (asset.id !== f.asset.id && failSecond) throw new Error('Synthetic second-source outage'); return transcript(asset.id === f.asset.id ? 'First saved result.' : 'Second saved result.'); });
  const record = multiSource(f), ids = record.assets.map(a => a.id);
  f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_ids: ids }, 'partial');f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id, record.id), r => r?.status === 'failed');
  assert.equal(f.store.getRecord(f.user.id, record.id).record.version, 1);
  failSecond = false;
  f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_ids: ids }, 'retry-partial');
  await eventually(() => f.jobs.latest(f.user.id, record.id), r => r?.status === 'complete');
  assert.deepEqual(seen, [ids[0], ids[1], ids[1]], 'A confirmed first result survives retry of the second source.');
  f.store.updateRecord(f.user.id, record.id, { expected_version: 2, transcript_text: 'Human-edited combined words.' }, 'human');
  f.jobs.submit(f.user.id, record.id, { expected_version: 3, asset_id: ids[1] }, 'retranscribe-one');
  const review = await eventually(() => f.jobs.get(f.user.id, record.id), r => r.job?.status === 'needs_review');
  assert.equal(review.record.version, 3);assert.equal(review.record.meta.transcript.text, 'Human-edited combined words.');
  assert.equal(review.job.result_text, 'Second saved result.');
  assert.equal(review.job.error.code, 'edited_transcript');
});

test('admission is durable, joins same-version work and replays one operation without dispatch on read', async t => {
  let calls = 0;
  const f = fixture(t, async () => { calls++; return transcript('Synthetic result.'); });
  const record = f.save();
  const first = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'first');
  const otherClient = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'peer');
  assert.equal(first.job.status, 'queued');
  assert.equal(otherClient.job.id, first.job.id);
  assert.equal(f.jobs.get(f.user.id, record.id).job.id, first.job.id);
  assert.equal(f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'first').job.id, first.job.id);
  assert.equal(calls, 0, 'Only the explicit worker can perform admitted ASR.');
  assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version: 2 }, 'first'), { code: 'idempotency_mismatch' });
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM record_voice_jobs').get().n, 1);
});

test('processing and final text synchronize while originals and version one remain unchanged', async t => {
  const pending = deferred(); let calls = 0;
  const f = fixture(t, async () => { calls++; return pending.promise; });
  const record = f.save();
  const admitted = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'admit');
  f.jobs.start();
  await eventually(() => f.jobs.get(f.user.id, record.id), result => result.job?.status === 'processing');
  assert.equal(f.store.getRecord(f.user.id, record.id).record.version, 1);
  assert.equal(f.store.getRecord(f.user.id, record.id).record.voice_processing.status, 'processing');
  assert.equal(f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'during').job.id, admitted.job.id);
  pending.resolve(transcript('Synthetic final words.'));
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), result => result.job?.status === 'complete');
  assert.equal(calls, 1);
  assert.equal(done.record.text, 'Synthetic final words.');
  assert.equal(done.record.version, 2);
  assert.equal(done.record.assets[0].id, f.asset.id);
  assert.equal(done.record.meta.text_layer, 'derived_transcript');
  const original = f.store.getRecord(f.user.id, record.id).versions.find(v => v.version === 1);
  assert.equal(original.text, '');
  assert.equal(original.assets[0].sha256, f.asset.sha256);
  const states = f.store.sync(f.user.id, '0', 100).changes.filter(c => c.id === record.id).map(c => c.data.voice_processing?.status).filter(Boolean);
  assert.deepEqual(states, ['queued', 'processing', 'complete']);
  assert.equal(f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'admit').job.id, admitted.job.id, 'Lost acknowledgement replays the completed admission.');
});

test('K-10 clearing the body before the first upload keeps a recording attached to the writing draft', async t => {
  const f = fixture(t, async () => transcript('Synthetic spoken observation.'));
  const user = f.user.id;
  const record = f.store.createRecord(user, { kind:'audio', text:'', assets:[f.asset.id],
    meta:{source:'ios', text_layer:'original_text', transcript_placement:'attachment'} }, randomUUID());
  assert.throws(() => f.store.voiceRecord(user, record.id, 1), {code:'original_caption'});
  f.jobs.submit(user, record.id, { expected_version:1, asset_id:f.asset.id }, 'writer-attachment');
  f.jobs.start();
  const done = await eventually(() => f.jobs.get(user, record.id), r => r.job?.status === 'complete');
  assert.equal(done.record.text, '');
  assert.equal(done.record.meta.text_layer, 'original_text');
  assert.equal(done.record.meta.transcript.text, 'Synthetic spoken observation.');
  assert.equal(done.record.meta.transcript.original_asset_id, f.asset.id);
  assert.equal(f.store.listRecords(user, { q:'spoken observation' }).records[0].id, record.id);
  const standalone = f.save();
  f.jobs.submit(user, standalone.id, { expected_version:1 }, 'standalone-recording');
  const next = await eventually(() => f.jobs.get(user, standalone.id), r => r.job?.status === 'complete');
  assert.equal(next.record.text, 'Synthetic spoken observation.');
  assert.equal(next.record.meta.text_layer, 'derived_transcript');
});

test('typed original caption and attached recognized words coexist and both remain searchable', async t => {
  const f = fixture(t, async () => transcript('Synthetic audible pineapple.'));
  const record = f.save('Original written caption.');
  f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'caption'); f.jobs.start();
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), result => result.job?.status === 'complete');
  assert.equal(done.record.text, 'Original written caption.');
  assert.equal(done.record.meta.text_layer, 'original_text');
  assert.equal(done.record.meta.transcript.text, 'Synthetic audible pineapple.');
  assert.equal(done.record.meta.transcript.original_asset_id, f.asset.id);
  assert.equal(f.store.listRecords(f.user.id, { q: 'pineapple' }).records[0].id, record.id);
  assert.equal(f.store.listRecords(f.user.id, { q: 'written caption' }).records[0].id, record.id);
  assert.equal(f.store.getRecord(f.user.id, record.id).versions[0].text, 'Original written caption.');
});

test('T-09 a first transcript can join a changed written caption without replacing its words, tags or history', async t => {
  const pending = deferred(), heard = [];
  const f = fixture(t, (_user, asset) => { heard.push(asset.id); return pending.promise; });
  const user = f.user.id, caption = 'SYNTHETIC 城市步行 A', final = 'SYNTHETIC 城市步行 B 👟';
  const note = f.store.createRecord(user, {kind:'audio', text:caption, assets:[f.asset.id],
    meta:{source:'ios', text_layer:'original_text'}}, randomUUID());
  const body = { expected_version: 1, expected_updated_at: note.updated_at, asset_id: f.asset.id };
  const admission = f.jobs.submit(user, note.id, body, 'first');
  f.jobs.start();
  await eventually(() => heard.length, n => n === 1);
  f.store.updateRecord(user, note.id, { expected_version: 1, text: final, tags: ['citywalk'] }, 'edit');
  pending.resolve(transcript('SYNTHETIC station 19, Jalan 2.'));
  const result = await eventually(() => f.jobs.get(user, note.id), value => ['complete','needs_review','failed'].includes(value.job?.status));
  assert.equal(result.job.status, 'complete');
  assert.deepEqual(heard, [f.asset.id]);
  assert.equal(result.job.id, admission.job.id);
  assert.equal(result.job.expected_version, 1);
  const record = result.record;
  assert.equal(record.version, 3);
  assert.equal(record.meta.parent_version, 2);
  assert.equal(record.text, final);
  assert.equal(record.meta.text_layer, 'original_text');
  assert.deepEqual(record.tags, ['citywalk']);
  assert.deepEqual(record.assets, note.assets);
  assert.equal(record.meta.transcript.original_asset_id, f.asset.id);
  assert.equal(record.meta.transcript.text, 'SYNTHETIC station 19, Jalan 2.');
  const versions = f.store.getRecord(user, note.id).versions;
  assert.deepEqual(versions.map(v => v.text), [caption, final, final]);
  assert.equal(versions[1].meta.transcript, undefined);
  assert.equal(f.jobs.submit(user, note.id, body, 'first').record.version, 3);
  assert.equal(f.store.listRecords(user, { q: 'Jalan' }).records[0]?.id, note.id);
});

test('T-09 removing the written caption cannot promote in-flight words to the main body', async t => {
  const pending = deferred();
  const f = fixture(t, () => pending.promise), note = f.save('Caption A'), user = f.user.id;
  f.jobs.submit(user, note.id, {expected_version:1}, 'ask'); f.jobs.start();
  await eventually(() => f.jobs.latest(user, note.id), job => job?.status === 'processing');
  f.store.updateRecord(user, note.id, {expected_version:1, text:''}, 'remove-caption');
  pending.resolve(transcript('Synthetic late words.'));
  const result = await eventually(() => f.jobs.get(user, note.id), value => value.job?.status === 'needs_review');
  assert.equal(result.record.text, '');
  assert.equal(result.record.version, 2);
  assert.equal(result.record.meta.transcript, undefined);
  assert.equal(result.job.result_text, 'Synthetic late words.');
});

test('T-09 a changed note with multiple recordings keeps new recognition for explicit review', async t => {
  const pending = deferred(), f = fixture(t, () => pending.promise);
  const note = multiSource(f), user = f.user.id;
  f.jobs.submit(user, note.id, {expected_version:1, asset_id:note.assets[1].id}, 'ask'); f.jobs.start();
  await eventually(() => f.jobs.latest(user, note.id), job => job?.status === 'processing');
  f.store.updateRecord(user, note.id, {expected_version:1, text:'New multi-source caption'}, 'new-caption');
  pending.resolve(transcript('Second original.'));
  const value = await eventually(() => f.jobs.get(user, note.id), value => value.job?.status === 'needs_review');
  assert.equal(value.record.text, 'New multi-source caption');
  assert.equal(value.record.meta.transcript, undefined);
  assert.equal(value.job.asset_id, note.assets[1].id);
  assert.equal(value.job.result_text, 'Second original.');
});

test('a late provider result cannot overwrite a human edit and remains available for deliberate review', async t => {
  const pending = deferred();
  const f = fixture(t, () => pending.promise); const record = f.save();
  f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'original'); f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'processing');
  f.store.updateRecord(f.user.id, record.id, { expected_version: 1, text: 'New human correction.' }, 'edit');
  pending.resolve(transcript('Late synthetic words.'));
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), result => result.job?.status === 'needs_review');
  assert.equal(done.record.text, 'New human correction.');
  assert.equal(done.record.version, 2);
  assert.equal(done.job.result_text, 'Late synthetic words.');
  assert.equal(f.store.getRecord(f.user.id, record.id).versions.length, 2);
  assert.equal(f.store.getRecord(f.user.id, record.id).versions.at(-1).voice_processing, undefined, 'Content revisions do not freeze transient job progress.');
});

test('an explicit attached-transcript correction retains typed words and its exact reference version', async t => {
  const f = fixture(t, async () => transcript('Synthetic misheard words.'));const record = f.save('An original caption.');
  f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'caption');f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'complete');
  const edited = f.store.updateRecord(f.user.id, record.id, { expected_version: 2, transcript_text: 'Synthetic corrected words.' }, 'correction');
  assert.equal(edited.text, 'An original caption.');assert.equal(edited.meta.transcript.text, 'Synthetic corrected words.');
  assert.equal(edited.meta.transcript.edited, true);assert.equal(edited.version, 3);
  assert.equal(f.store.getRecord(f.user.id, record.id).versions.find(v => v.version === 2).meta.transcript.text, 'Synthetic misheard words.');
  assert.equal(f.store.listRecords(f.user.id, { q: 'corrected words' }).records.length, 1);
  const [source] = f.store.validateSources(f.user.id, [{ record_id: record.id, version: 2, coordinate: 'derived_transcript', quote: 'Synthetic misheard words.' }]);
  assert.equal(source.coordinate, 'derived_transcript');assert.equal(source.version, 2);
  assert.throws(() => f.store.validateSources(f.user.id, [{ record_id: record.id, version: 2, quote: 'Synthetic misheard words.' }]), { code: 'invalid_source_quote' });
});

test('T-06 no clear speech keeps the recording and caption without a blank revision or automatic retry', async t => {
  for (const empty of [false, true]) {
    let calls = 0;
    const f = fixture(t, async () => {
      if (++calls > 1) return transcript('Synthetic explicit retry.');
      if (empty) return transcript(' \n\u3000');
      throw Object.assign(new Error('DO_NOT_DISCLOSE_RAW_PROVIDER_REPLY'), {code:'voice_no_speech'});
    });
    const record = f.save('Synthetic typed caption.');
    const request = {expected_version:1, asset_id:f.asset.id};
    const first = f.jobs.submit(f.user.id, record.id, request, 'initial');
    f.jobs.start();
    const settled = await eventually(() => f.jobs.get(f.user.id, record.id), value => value.job?.status === 'failed');
    assert.equal(settled.job.error.code, 'voice_no_speech');
    assert.equal(settled.job.error.retryable, false);
    assert.equal(JSON.stringify(settled).includes('DO_NOT_DISCLOSE'), false);
    assert.equal(settled.record.text, record.text);
    assert.equal(settled.record.version, 1);
    assert.deepEqual(settled.record.assets, record.assets);
    assert.equal(settled.record.meta?.transcript, undefined);
    assert.equal(f.jobs.submit(f.user.id, record.id, request, 'initial').job.id, first.job.id);
    assert.equal(calls, 1);
    const explicit = f.jobs.submit(f.user.id, record.id, request, 'another-explicit-attempt');
    assert.notEqual(explicit.job.id, first.job.id);
    const done = await eventually(() => f.jobs.get(f.user.id, record.id), value => value.job?.status === 'complete');
    assert.equal(calls, 2);
    assert.equal(done.record.text, record.text);
    assert.equal(done.record.meta.transcript.text, 'Synthetic explicit retry.');
  }
});

test('failure keeps originals, redacts provider errors and a fresh retry joins one new attempt', async t => {
  let calls = 0;
  const f = fixture(t, async () => { if (++calls === 1) throw new Error('DO_NOT_EXPOSE_PROVIDER_PRIVATE_BODY'); return transcript('Recovered synthetic text.'); });
  const record = f.save();f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'first');f.jobs.start();
  const failed = await eventually(() => f.jobs.get(f.user.id, record.id), result => result.job?.status === 'failed');
  assert.ok(!JSON.stringify(failed).includes('DO_NOT_EXPOSE'));
  assert.equal(failed.record.version, 1);assert.equal(failed.record.text, '');
  const retry = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'retry');
  const peer = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'peer-retry');
  assert.notEqual(retry.job.id, failed.job.id);assert.equal(peer.job.id, retry.job.id);assert.equal(retry.job.attempt, 2);
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'complete');
  assert.equal(calls, 2);
});

test('queued admissions survive worker recreation and an interrupted provider dispatch requires visible retry', async t => {
  const f = fixture(t);const record = f.save();
  const queued = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'queued');
  await f.jobs.close();
  f.replace(new VoiceJobService({ store: f.store, recognize: async () => transcript('After restart.') }));
  assert.equal(f.jobs.latest(f.user.id, record.id).id, queued.job.id);f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'complete');
  const second = f.save();
  f.store.db.prepare("INSERT INTO record_voice_jobs(id,user_id,record_id,asset_id,expected_version,status,attempt,created_at,updated_at) VALUES(?,?,?,?,?,'processing',1,?,?)").run(randomUUID(), f.user.id, second.id, f.asset.id, 1, new Date().toISOString(), new Date().toISOString());
  await f.jobs.close();f.replace(new VoiceJobService({ store: f.store, recognize: async () => assert.fail('No silent redispatch of interrupted provider request.') }));
  assert.equal(f.jobs.latest(f.user.id, second.id).status, 'failed');
  assert.equal(f.jobs.latest(f.user.id, second.id).error.code, 'transcription_interrupted');
});

test('T-10 deleting the exact running transcript suppresses late words even after immediate Undo', async t => {
  const gate = deferred(), seen = [];
  let signal;
  const f = fixture(t, async (_user, asset, options) => {
    seen.push(asset.id); signal = options.signal;
    await gate.promise;
    return transcript('Synthetic delayed words must not come back.');
  });
  const note = multiSource(f), user = f.user.id;
  const input = { expected_version: 1, asset_ids: note.assets.map(asset => asset.id) };
  const job = f.jobs.submit(user, note.id, input, 'before-trash').job;
  const removal = { expected_version: 1, cancel_voice_job_id: job.id };
  f.jobs.start();
  await eventually(() => seen.length, count => count === 1);
  assert.throws(() => f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'old-client'), { code: 'record_busy' });
  assert.throws(() => f.store.deleteRecord(user, note.id, { ...removal, cancel_voice_job_id: randomUUID() }, 'wrong-job'),
    { code: 'record_busy' });
  assert.throws(() => f.store.deleteRecord(user, note.id, { ...removal, expected_version: 2 }, 'wrong-version'),
    { code: 'version_conflict' });
  assert.equal(signal.aborted, false);
  for (const [state, field] of [['waiting_for_agent', 'sources'], ['running', 'conversation_record_sources'],
    ['pending', 'card_record_sources']]) {
    const run = randomUUID();
    f.store.db.prepare('INSERT INTO runs(id,user_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(run, user, 'feedback', JSON.stringify({ [field]: [{ record_id: note.id, version: 1 }] }), state, note.updated_at, note.updated_at);
    assert.throws(() => f.store.deleteRecord(user, note.id, removal, 'trash'), { code: 'record_busy' });
    assert.equal(signal.aborted, false);
    assert.equal(f.jobs.latest(user, note.id).status, 'processing');
    assert.equal(f.store.db.prepare('SELECT 1 FROM record_trash WHERE record_id=?').get(note.id), undefined);
    f.store.db.prepare('DELETE FROM runs WHERE id=?').run(run);
  }
  const deleted = f.store.deleteRecord(user, note.id, removal, 'trash');
  assert.equal(signal.aborted, true);
  assert.deepEqual(f.store.deleteRecord(user, note.id, removal, 'trash'), deleted);
  assert.throws(() => f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'trash'), { code: 'idempotency_mismatch' });
  assert.throws(() => f.store.getRecord(user, note.id), { code: 'not_found' });
  assert.equal(f.store.listRecords(user).records.length, 0);
  const restored = f.store.restoreRecord(user, note.id, { expected_deleted_at: deleted.deleted_at }, 'undo');
  assert.equal(restored.record.id, note.id);
  assert.equal(restored.record.voice_processing, undefined);
  gate.resolve();
  await eventually(() => f.jobs.running, value => !value);
  const after = f.store.getRecord(user, note.id);
  assert.equal(after.record.version, 1);
  assert.equal(after.record.text, note.text);
  assert.equal(after.record.meta.transcript, undefined);
  assert.equal(after.versions.length, 1);
  assert.deepEqual(seen, [note.assets[0].id]);
  assert.equal(f.jobs.latest(user, note.id), null);
  const row = f.store.db.prepare('SELECT * FROM record_voice_jobs WHERE id=?').get(job.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.result_text, null);
  assert.equal(row.partial_results, null);
  assert.throws(() => f.jobs.submit(user, note.id, input, 'before-trash'), { code: 'transcription_receipt_missing' });
  const fresh = f.jobs.submit(user, note.id, input, 'after-explicit-request').job;
  assert.notEqual(fresh.id, job.id);
  await eventually(() => f.jobs.latest(user, note.id), value => value?.status === 'complete');
  assert.equal(seen.length, 3);
});

test('T-10 queued cancellation is transactional and never consumes work owned by a discussion', async t => {
  let dispatches = 0;
  const f = fixture(t, async () => { dispatches++; return transcript('Synthetic'); });
  const note = f.save(), user = f.user.id;
  const job = f.jobs.submit(user, note.id, { expected_version: 1 }, 'enqueue').job;
  const removal = { expected_version: 1, cancel_voice_job_id: job.id };
  f.store.db.exec("CREATE TRIGGER reject_trash BEFORE INSERT ON record_trash BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END");
  assert.throws(() => f.store.deleteRecord(user, note.id, removal, 'trash'), /synthetic write failure/);
  assert.equal(f.jobs.latest(user, note.id).status, 'queued');
  f.store.db.exec('DROP TRIGGER reject_trash');
  f.store.db.prepare('UPDATE record_voice_jobs SET chat_request_id=? WHERE id=?').run(randomUUID(), job.id);
  assert.throws(() => f.store.deleteRecord(user, note.id, removal, 'trash'), { code: 'record_busy' });
  f.store.db.prepare('UPDATE record_voice_jobs SET chat_request_id=NULL WHERE id=?').run(job.id);
  assert.equal(f.store.deleteRecord(user, note.id, removal, 'trash').deleted, true);
  f.jobs.start(); await f.jobs.run();
  assert.equal(dispatches, 0);
  assert.equal(f.store.listRecords(user).records.length, 0);
});

test('T-10 a delayed cancellation cannot consume an intervening review or chat binding', t => {
  const f = fixture(t, async () => transcript('Synthetic'));
  const note = f.save(), user = f.user.id;
  const job = f.jobs.submit(user, note.id, { expected_version: 1 }, 'enqueue').job;
  const removal = { expected_version: 1, cancel_voice_job_id: job.id };
  const set = f.store.db.prepare('UPDATE record_voice_jobs SET status=?,review_state=?,chat_request_id=?,chat_reply_id=? WHERE id=?');
  set.run('needs_review', '{}', randomUUID(), null, job.id);
  assert.throws(() => f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'ordinary-trash'), { code: 'record_busy' });
  for (const fields of [['needs_review', null, null, null], ['failed', 'requested', null, null],
    ['failed', null, randomUUID(), null], ['failed', null, null, randomUUID()]]) {
    set.run(...fields, job.id);
    assert.throws(() => f.store.deleteRecord(user, note.id, removal, 'trash'), { code: 'record_busy' });
    assert.equal(f.store.getRecord(user, note.id).record.version, 1);
  }
  set.run('failed', null, null, null, job.id);
  assert.equal(f.store.deleteRecord(user, note.id, removal, 'trash').deleted, true);
});

test('T-10 upgraded reviews cannot authorize a frozen message after Keep or Apply', async t => {
  const f = fixture(t), user = f.user.id, db = f.store.db;
  const note = f.save('Synthetic original.');
  const {job} = f.jobs.submit(user, note.id, { expected_version: 1 }, 'begin');
  db.prepare("UPDATE record_voice_jobs SET status='needs_review',result_text='Synthetic candidate' WHERE id=?").run(job.id);
  const deletion = f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'remove');
  const {record} = f.store.restoreRecord(user, note.id, { expected_deleted_at: deletion.deleted_at }, 'undo');
  await f.jobs.close();
  db.exec('ALTER TABLE record_voice_jobs DROP COLUMN message_revoked');
  db.prepare("UPDATE record_voice_jobs SET status='complete',created_at=?,result_text=NULL WHERE id=?")
    .run(new Date(Date.parse(record.updated_at)-1000).toISOString(),job.id);
  f.replace(new VoiceJobService({ store:f.store, recognize:async () => assert.fail('No fresh recognition') }));
  assert.equal(f.jobs.latest(user,note.id)?.status,'complete');
  assert.throws(() => f.jobs.requireMessageJobs(user,job.id,[{record_id:note.id}]), { code:'voice_source_changed' });
});

test('T-10 upgrading prior trash history retires only jobs predating the restoration', async t => {
  const f = fixture(t, async () => transcript('Synthetic')), user = f.user.id, db = f.store.db;
  const history = [];
  for (const state of ['trashed', 'restored', 'fresh']) {
    const note = f.save();
    const job = f.jobs.submit(user, note.id, { expected_version: 1 }, 'job-' + state).job;
    db.prepare("UPDATE record_voice_jobs SET status='failed' WHERE id=?").run(job.id);
    const deletion = f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'delete-' + state);
    if (state !== 'trashed') {
      const { record } = f.store.restoreRecord(user, note.id, { expected_deleted_at: deletion.deleted_at }, 'undo-' + state);
      const when = new Date(Date.parse(record.updated_at) + (state === 'fresh' ? 1000 : -1000)).toISOString();
      db.prepare('UPDATE record_voice_jobs SET created_at=?,updated_at=? WHERE id=?').run(when, when, job.id);
    }
    history.push({ state, note, job, deletion });
  }
  await f.jobs.close();
  db.exec('ALTER TABLE record_voice_jobs DROP COLUMN detached; ALTER TABLE record_voice_jobs DROP COLUMN message_revoked');
  f.replace(new VoiceJobService({store:f.store, recognize:async () => transcript('Synthetic')}));
  for (const { state, note, job, deletion } of history) {
    if (state === 'trashed') f.store.restoreRecord(user, note.id, { expected_deleted_at: deletion.deleted_at }, 'undo-' + state);
    const send = () => f.jobs.requireMessageJobs(user, job.id, [{ record_id: note.id }]);
    if (state === 'fresh') { assert.equal(f.jobs.latest(user, note.id)?.id, job.id); send(); }
    else { assert.equal(f.jobs.latest(user, note.id), null); assert.throws(send, { code: 'voice_source_changed' }); }
  }
});

test('T-10 upgrading an unfinished pre-Undo chat freezes re-delivery but preserves the candidate transcript', async t => {
  const f = fixture(t), { store, asset } = f, user = f.user.id, note = f.save('Synthetic human words.');
  const { db } = store;
  const input = { expected_version: 1, asset_id: asset.id };
  const { job } = f.jobs.submit(user, note.id, input, 'old-chat', { reviewOnly: true, bindChat() {} });
  db.prepare("UPDATE record_voice_jobs SET status='failed',review_state=NULL WHERE id=?").run(job.id);
  const gone = store.deleteRecord(user, note.id, { expected_version: 1 }, 'old-deletion');
  const { record } = store.restoreRecord(user, note.id, { expected_deleted_at: gone.deleted_at }, 'old-restore');
  await f.jobs.close();
  // Older services allowed a delete while a comparison was in progress.
  const request = randomUUID();
  db.exec('ALTER TABLE record_voice_jobs DROP COLUMN detached');
  db.prepare(`UPDATE record_voice_jobs SET created_at=?,status='needs_review',review_state='{}',
    result_text='Synthetic candidate.',chat_request_id=?,chat_reply_id=NULL WHERE id=?`)
    .run(new Date(Date.parse(record.updated_at) - 50).toISOString(), request, job.id);
  f.replace(new VoiceJobService({store, recognize: async () => assert.fail('No fresh recognition')}));
  let modelCalls = 0;
  const reviews = createTranscriptReview({store, voiceJobs:f.jobs, privacy:{require(){}},ai:{enabled:true},
    fetchImpl:async()=>{modelCalls++;throw Error('Unexpected comparison');},shutdown:new AbortController().signal});
  reviews.resume();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modelCalls, 0);
  assert.equal(db.prepare('SELECT chat_request_id FROM record_voice_jobs WHERE id=?').get(job.id).chat_request_id, null);
  assert.equal(reviews.decorate(user,{id:request,role:'user'}).transcript_action, undefined);
  assert.equal(f.jobs.get(user, note.id).job.result_text, 'Synthetic candidate.');
  assert.equal(f.jobs.get(user, note.id).record.text, note.text);
  assert.equal(store.deleteRecord(user,note.id,{ expected_version:1 },'safe-to-remove').deleted,true);
});

test('T-10 a delayed first DELETE cannot remove the recovered note using a failed pre-Undo job', t => {
  const f = fixture(t, async () => transcript('Synthetic'));
  const note = f.save(), user = f.user.id;
  const job = f.jobs.submit(user, note.id, { expected_version: 1 }, 'enqueue').job;
  f.store.db.prepare("UPDATE record_voice_jobs SET status='failed' WHERE id=?").run(job.id);
  const deletion = f.store.deleteRecord(user, note.id, { expected_version: 1 }, 'peer');
  const { record, sync_seq } = f.store.restoreRecord(user, note.id, { expected_deleted_at: deletion.deleted_at }, 'undo');
  assert.throws(() => f.store.deleteRecord(user, note.id, { expected_version: 1, cancel_voice_job_id: job.id }, 'old-job'),
    { code: 'record_busy' });
  assert.throws(() => f.store.deleteRecord(user, note.id, { expected_version: 1, expected_updated_at: note.updated_at }, 'old-note'),
    { code: 'stale_deletion' });
  assert.equal(f.store.getRecord(user, note.id).record.updated_at, record.updated_at);
  assert.equal(f.store.recordChangeSequence(user, note.id), sync_seq);
  const confirmed = { expected_version: 1, expected_updated_at: record.updated_at };
  const next = f.store.deleteRecord(user, note.id, confirmed, 'new');
  assert.deepEqual(f.store.deleteRecord(user, note.id, confirmed, 'new'), next);
});

test('T-10 a pending request predating Undo cannot start recognition even within the same millisecond', async t => {
  let dispatches = 0;
  const f = fixture(t, async () => { dispatches++; return transcript('Synthetic'); });
  const note = f.save(), user = f.user.id;
  f.store.recordTrash.clock = () => new Date(note.updated_at);
  const request = { expected_version: note.version, expected_updated_at: note.updated_at };
  const deleted = f.store.deleteRecord(user, note.id, { expected_version: note.version }, 'trash');
  const { record } = f.store.restoreRecord(user, note.id, { expected_deleted_at: deleted.deleted_at }, 'undo');
  assert.equal(record.version, note.version);
  assert.throws(() => f.jobs.submit(user, note.id, request, 'offline'), { code: 'voice_source_changed' });
  assert.throws(() => f.jobs.submit(user, note.id, { ...request, expected_updated_at: 1 }, 'malformed'), { status: 400 });
  assert.equal(f.jobs.latest(user, note.id), null);
  assert.equal(dispatches, 0);
  const current = { ...request, expected_updated_at: record.updated_at };
  const admitted = f.jobs.submit(user, note.id, current, 'fresh');
  assert.equal(f.jobs.submit(user, note.id, current, 'fresh').job.id, admitted.job.id);
  assert.throws(() => f.jobs.submit(user, note.id, request, 'fresh'), { code: 'idempotency_mismatch' });
  f.jobs.start(); await eventually(() => dispatches, value => value === 1);
});

test('ownership, input versions and deleted originals are checked before dispatch or result application', async t => {
  const pending = deferred();let calls = 0;
  const f = fixture(t, () => { calls++; return pending.promise; });const record = f.save();
  const other = f.store.createUser('other-voice@example.invalid', 'synthetic-password');
  assert.throws(() => f.jobs.submit(other.id, record.id, { expected_version: 1 }, 'other'), { code: 'not_found' });
  for (const expected_version of [0, -1, 1.2, '1', null]) assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version }, randomUUID()), { code: 'invalid_version' });
  assert.throws(() => f.jobs.submit(f.user.id, record.id, { expected_version: 2 }, 'stale'), { code: 'version_conflict' });
  assert.equal(calls, 0);
  f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'delete');f.jobs.start();
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'processing');
  assert.throws(()=>f.store.deleteRecord(f.user.id,record.id,{expected_version:1},'remove'),{code:'record_busy'});
  // Simulate a legacy/imported tombstone arriving outside today's admission
  // guard. An already-dispatched provider must still never resurrect it.
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=? AND user_id=?').run(new Date().toISOString(),record.id,f.user.id);
  pending.resolve(transcript('Do not resurrect this original.'));
  await eventually(() => f.jobs.latest(f.user.id, record.id), job => job?.status === 'failed');
  assert.equal(f.store.listRecords(f.user.id).records.length, 0);
  assert.throws(() => f.jobs.get(f.user.id, record.id), { code: 'not_found' });
});

test('oversized derived metadata cannot make a valid original permanently uneditable', async t => {
  const f = fixture(t, async () => transcript('Synthetic '.repeat(500)));
  const record = f.store.createRecord(f.user.id, { kind: 'audio', text: 'Original caption.', assets: [f.asset.id],
    meta: { source: 'web', synthetic_padding: 'x'.repeat(1024 * 1024 - 2048) } }, 'large-original');
  f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'large');f.jobs.start();
  const done = await eventually(() => f.jobs.latest(f.user.id, record.id), job => ['failed','complete'].includes(job?.status));
  assert.equal(done.status, 'failed');
  const unchanged = f.store.getRecord(f.user.id, record.id).record;
  assert.equal(unchanged.version, 1);assert.equal(unchanged.text, 'Original caption.');
  const edited = f.store.updateRecord(f.user.id, record.id, { expected_version: 1, text: 'Still editable.' }, 'edit-after-limit');
  assert.equal(edited.version, 2);assert.equal(edited.text, 'Still editable.');
});

test('job timestamps order progress and the next admission even within one wall-clock millisecond', async t => {
  const OriginalDate = Date, fixed = OriginalDate.parse('2026-11-11T06:00:00.000Z');
  globalThis.Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : [fixed])); } static now() { return fixed; } };
  t.after(() => { globalThis.Date = OriginalDate; });
  const pending = deferred(), f = fixture(t, () => pending.promise), record = f.save();
  const queued = f.jobs.submit(f.user.id, record.id, { expected_version: 1 }, 'same-ms');
  const running = f.jobs.run();
  const processing = f.jobs.latest(f.user.id, record.id);
  assert.ok(processing.updated_at > queued.job.updated_at);
  pending.resolve(transcript('Same-millisecond words.'));await running;
  const done = f.jobs.latest(f.user.id, record.id);
  assert.ok(done.updated_at > processing.updated_at);
  const next = f.jobs.submit(f.user.id, record.id, { expected_version: 2 }, 'next-ms');
  assert.ok(next.job.updated_at > done.updated_at);
});

test('A-05 late recognition stays a candidate after a person corrects a homophone in an attachment', async t => {
  const late = deferred(), f = fixture(t, () => late.promise), user = f.user.id;
  const note = f.store.createRecord(user, {kind:'audio', text:'Synthetic interview notes', assets:[f.asset.id],
    meta:{source:'ios', text_layer:'original_text', transcript_placement:'attachment',
      transcript:{derived:true, text:'约林小见面', provider:'doubao', original_asset_id:f.asset.id}}}, randomUUID());
  f.jobs.submit(user, note.id, {expected_version:1, asset_id:f.asset.id}, 'late-homophone');
  f.jobs.start();
  await eventually(() => f.jobs.latest(user, note.id), job => job?.status === 'processing');
  f.store.updateRecord(user, note.id, {expected_version:1, transcript_text:'约林晓见面'}, 'correct-name');
  late.resolve(transcript('约林小见面。'));
  const result = await eventually(() => f.jobs.get(user, note.id), row => row.job?.status === 'needs_review');
  assert.equal(result.record.version, 2);
  assert.equal(result.record.text, 'Synthetic interview notes');
  assert.equal(result.record.meta.transcript.text, '约林晓见面');
  assert.equal(result.record.meta.transcript.edited, true);
  assert.equal(result.job.result_text, '约林小见面。');
  assert.equal(f.store.getRecordVersion(user, note.id, 1).record.meta.transcript.text, '约林小见面');
});

test('even a manually retried single voice cannot replace a human correction', async t=>{
  const f=fixture(t), id=f.asset.id;
  const record=f.store.createRecord(f.user.id,{kind:'audio',text:'Final words',assets:[id],
    meta:{text_layer:'derived_transcript',transcript:{derived:true,provider:'doubao',original_asset_id:id}}},randomUUID());
  f.store.updateRecord(f.user.id,record.id,{expected_version:1,text:'Human correction'},randomUUID());
  f.jobs.submit(f.user.id,record.id,{expected_version:2,asset_id:id},randomUUID());f.jobs.start();
  const review=await eventually(()=>f.jobs.get(f.user.id,record.id),r=>r.job?.status==='needs_review');
  assert.equal(review.record.text,'Human correction');
  assert.equal(review.job.result_text,'Synthetic recognized words.');
});

test('appending a live transcript binds only new audio and preserves typed words', t=>{
  const f=fixture(t);
  const prior=f.store.createRecord(f.user.id,{text:'Written note.'},randomUUID());
  const append={expected_version:1,append_asset_ids:[f.asset.id],append_transcripts:[
    {...transcript('Edited voice.'),original_asset_id:f.asset.id,provider:'user-edited'}]};
  const result=f.store.updateRecord(f.user.id,prior.id,append,'append');
  assert.equal(result.text,prior.text);
  assert.equal(result.meta.transcript.original_asset_id,f.asset.id);
  assert.equal(result.meta.transcript.edited,true);
  assert.equal(result.meta.transcript.text,'Edited voice.');
  assert.throws(()=>f.store.updateRecord(f.user.id,prior.id,{...append,expected_version:2},'duplicate'),{code:'invalid_transcripts'});
  assert.throws(()=>f.store.updateRecord(f.user.id,prior.id,{expected_version:2,append_transcripts:append.append_transcripts},'unbound'),{code:'invalid_transcripts'});
});

test('editing a visible preview before file recognition finishes binds it to the original',async t=>{
  const f=fixture(t), record=f.save();
  const edit={expected_version:1,text:'My words',voice_correction_asset_id:f.asset.id};
  assert.throws(()=>f.store.updateRecord(f.user.id,record.id,{...edit,voice_correction_asset_id:randomUUID()},'wrong'),{code:'voice_source_changed'});
  const corrected=f.store.updateRecord(f.user.id,record.id,edit,'correct');
  assert.equal(corrected.meta.text_layer,'derived_transcript');
  assert.equal(corrected.meta.transcript.edited,true);
  assert.equal(corrected.meta.transcript.original_asset_id,f.asset.id);
  assert.throws(()=>f.store.voiceRecord(f.user.id,record.id,2),{code:'edited_transcript'});
});

test('an unlabeled iOS caption survives direct and background transcription', async t => {
  const f = fixture(t);
  const record = f.store.createRecord(f.user.id, {
    kind: 'audio', text: 'Synthetic original caption.', assets: [f.asset.id],
    meta: { source: 'ios', transcript: { ...transcript('Separate words.'), original_asset_id: f.asset.id } },
  }, randomUUID());
  assert.throws(() => f.store.saveRecordTranscript(f.user.id, record.id, 1, transcript('Replacement.'), f.asset.id, 'direct'),
    { status: 409, code: 'original_caption' });
  f.jobs.submit(f.user.id, record.id, { expected_version: 1, asset_id: f.asset.id }, 'background');
  f.jobs.start();
  const done = await eventually(() => f.jobs.get(f.user.id, record.id), r => r.job?.status === 'complete');
  assert.equal(done.record.text, record.text);
  assert.equal(done.record.meta.text_layer, 'original_text');
  assert.equal(done.record.meta.transcript.text, 'Synthetic recognized words.');
});

test('failed voice jobs keep a safe decoder category without leaking diagnostics', async t => {
  const f = fixture(t,async () => { throw Object.assign(new Error('PRIVATE_DECODER_TEXT'),{code:'voice_conversion_failed'}); });
  const note = f.save();
  f.jobs.submit(f.user.id,note.id,{expected_version:1},'failed-recording');
  f.jobs.start();
  const job = await eventually(() => f.jobs.latest(f.user.id,note.id), x => x?.status==='failed');
  assert.equal(job.error.code,'voice_conversion_failed');
  assert.doesNotMatch(JSON.stringify(job),/PRIVATE_DECODER_TEXT/);
  assert.equal(f.store.getCurrentRecord(f.user.id,note.id).assets[0].id,f.asset.id);
});
