import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { VoiceJobService } from '../../server/voice-jobs.mjs';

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
  f.store.deleteRecord(f.user.id, record.id, { expected_version: 1 }, 'remove');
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
