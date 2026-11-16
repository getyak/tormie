import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Store, sha } from '../../server/store.mjs';
import { AudioWaveformService } from '../../server/audio-waveform.mjs';

const ffmpegPath = [process.env.TORMIE_FFMPEG_PATH, '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].filter(Boolean).find(existsSync);
// Entirely synthetic PCM: silence, loud tone, quiet tone, silence.
function wave(seconds = 4, amplitude = null) {
  const samples = Math.round(seconds * 8000), bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const time = i / 8000, level = amplitude ?? (time >= 1 && time < 2 ? 0.5 : time >= 2 && time < 3 ? 0.05 : 0);
    bytes.writeInt16LE(Math.round(32767 * level * Math.sin(2 * Math.PI * 1000 * time)), 44 + i * 2);
  }
  return bytes;
}
function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-waveform-')), store = new Store(directory);
  const user = store.createUser('synthetic-waveform@example.invalid', 'synthetic-password');
  const service = new AudioWaveformService({ store, ffmpegPath, ...options });
  t.after(async () => { await service.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  function asset(bytes = wave(), mime = 'audio/wav', filename = 'synthetic.wav', owner = user.id) {
    const id = randomUUID(), path = join(directory, id);
    writeFileSync(path, bytes);
    store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, owner, sha(bytes), filename, mime, bytes.length, path, new Date().toISOString());
    return store.asset(owner, id);
  }
  return { store, user, service, asset, directory };
}
async function complete(service, user, assetID, range) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const { waveform } = await service.read(user, assetID, range);
    if (['complete', 'failed'].includes(waveform.status)) return waveform;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Synthetic waveform did not finish within the test deadline.');
}

test('real streamed analysis preserves complete time, true silence and fixed amplitude scale', { skip: !ffmpegPath }, async t => {
  const { service, user, asset } = fixture(t), original = asset();
  assert.equal((await service.read(user.id, original.id)).waveform.status, 'queued');
  const result = await complete(service, user.id, original.id);
  assert.equal(result.status, 'complete'); assert.equal(result.schema_version, 1);
  assert.equal(result.duration_seconds, 4); assert.equal(result.start_seconds, 0); assert.equal(result.end_seconds, 4);
  assert.ok(result.peaks.length > 0 && result.peaks.length <= 256); assert.equal(result.rms.length, result.peaks.length);
  for (const value of [...result.peaks, ...result.rms]) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  assert.ok(result.peaks.slice(0, 40).every(value => value === 0));
  assert.ok(result.peaks.slice(-40).every(value => value === 0));
  const loud = await complete(service, user.id, original.id, { start: 1.1, end: 1.9 });
  const quiet = await complete(service, user.id, original.id, { start: 2.1, end: 2.9 });
  assert.equal(loud.duration_seconds, 4); assert.equal(quiet.start_seconds, 2.1); assert.equal(quiet.end_seconds, 2.9);
  assert.ok(loud.peaks.every(value => value > 0.85 && value < 0.95));
  assert.ok(quiet.peaks.every(value => value > 0.5 && value < 0.65), 'quiet range must not be locally normalized');
  assert.ok(loud.rms.every((value, i) => value <= loud.peaks[i]));
  const silence = await complete(service, user.id, asset(wave(0.075, 0)).id);
  assert.equal(silence.duration_seconds, 0.075); assert.ok(silence.peaks.every(value => value === 0)); assert.ok(silence.rms.every(value => value === 0));
});

test('cache survives restart, joins same-owner original hashes and never changes record versions', { skip: !ffmpegPath }, async t => {
  const { service, store, user, asset } = fixture(t), original = asset();
  const record = store.createRecord(user.id, { text: 'Synthetic original caption.', kind: 'audio', assets: [original] }, 'record');
  const first = await complete(service, user.id, original.id);
  await service.close();
  const restored = new AudioWaveformService({ store, ffmpegPath: '/synthetic/unavailable-decoder' });
  t.after(() => restored.close());
  const alias = asset(wave(), 'audio/wav', 'synthetic-alias.wav');
  assert.deepEqual((await restored.read(user.id, alias.id)).waveform, first);
  assert.equal(store.getRecord(user.id, record.id).record.version, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM audio_waveforms').get().n, 1);
});

test('owner, media type and bounded range checks happen before analysis admission', async t => {
  const { service, store, user, asset } = fixture(t), original = asset();
  const other = store.createUser('synthetic-other@example.invalid', 'synthetic-password');
  assert.throws(() => service.read(other.id, original.id), { status: 404 });
  assert.throws(() => service.read(user.id, asset(Buffer.from('synthetic image'), 'image/png').id), { status: 422 });
  for (const range of [{ start: -1 }, { start: NaN }, { end: Infinity }, { start: 2, end: 1 }, { start: '' }, { start: '0' }, { end: 0 }]) {
    assert.throws(() => service.read(user.id, original.id, range), { status: 400 });
  }
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM audio_waveforms').get().n, 0);
});

test('unconfigured, invalid and oversized analysis fail explicitly with no original or path disclosure', { skip: !ffmpegPath }, async t => {
  const f = fixture(t, { limits: { maxDurationSeconds: 0.05, maxOutputBytes: 800, timeoutMs: 1000 } });
  const tooLong = await complete(f.service, f.user.id, f.asset(wave(0.2, 0.5)).id);
  assert.equal(tooLong.status, 'failed'); assert.equal(tooLong.error.code, 'waveform_limit'); assert.deepEqual(tooLong.peaks, []);
  const invalid = await complete(f.service, f.user.id, f.asset(Buffer.from('SYNTHETIC_PRIVATE_INVALID_AUDIO')).id);
  assert.equal(invalid.status, 'failed'); assert.equal(invalid.error.code, 'waveform_unavailable');
  assert.ok(!JSON.stringify(invalid).includes('SYNTHETIC_PRIVATE')); assert.ok(!JSON.stringify(invalid).includes(f.directory));
  const disabled = new AudioWaveformService({ store: f.store, ffmpegPath: 'ffmpeg' });
  t.after(() => disabled.close());
  const unavailable = (await disabled.read(f.user.id, f.asset(wave(0.04, 0.1)).id)).waveform;
  assert.equal(unavailable.status, 'failed'); assert.equal(unavailable.error.code, 'waveform_unavailable');
});

test('protocol-restricted seekable analysis reads ordinary M4A but rejects a playlist filesystem reference', { skip: !ffmpegPath }, async t => {
  const { service, user, asset, directory } = fixture(t);
  const output = join(directory, 'synthetic.m4a');
  const encoded = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'aac', '-y', output], { input: wave(), timeout: 5000 });
  assert.equal(encoded.status, 0);
  const { readFileSync } = await import('node:fs');
  const result = await complete(service, user.id, asset(readFileSync(output), 'audio/mp4').id);
  assert.equal(result.status, 'complete'); assert.ok(result.duration_seconds >= 4 && result.duration_seconds < 4.2);
  const privatePath = join(directory, 'SYNTHETIC_PRIVATE_ORIGINAL.ts');
  const segment = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'aac', '-f', 'mpegts', 'pipe:1'], { input: wave(), timeout: 5000 });
  assert.equal(segment.status, 0); writeFileSync(privatePath, segment.stdout);
  const playlist = Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nfile:${privatePath}\n#EXT-X-ENDLIST\n`);
  const control = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe,file', '-f', 'hls', '-i', 'pipe:0', '-f', 's16le', 'pipe:1'], { input: playlist, timeout: 5000, maxBuffer: 1024 * 1024 });
  assert.equal(control.status, 0, 'the synthetic playlist references playable audio when file access is explicitly allowed');
  assert.ok(control.stdout.length > 0);
  const blocked = await complete(service, user.id, asset(playlist, 'audio/x-mpegurl').id);
  assert.equal(blocked.status, 'failed'); assert.ok(!JSON.stringify(blocked).includes(privatePath));
  let requests = 0;
  const network = createServer((_request, response) => { requests++; response.end(segment.stdout); }); network.listen(0, '127.0.0.1'); await once(network, 'listening');
  t.after(() => new Promise(resolve => network.close(resolve)));
  const url = `http://127.0.0.1:${network.address().port}/synthetic.ts`;
  const remote = Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${url}\n#EXT-X-ENDLIST\n`);
  assert.equal((await complete(service, user.id, asset(remote, 'audio/x-mpegurl').id)).status, 'failed');
  assert.equal(requests, 0, 'media bytes cannot initiate even a local HTTP request');
});

test('long overviews and magnified views remain bounded without dropping trailing silence', { skip: !ffmpegPath }, async t => {
  const { service, user, asset } = fixture(t), original = asset(wave(20));
  const full = await complete(service, user.id, original.id);
  assert.equal(full.status, 'complete'); assert.equal(full.duration_seconds, 20); assert.equal(full.peaks.length, 256); assert.equal(full.rms.length, 256);
  assert.ok(full.peaks.slice(64).every(value => value === 0));
  const selected = (await service.read(user.id, original.id, { start: 10, end: 20 })).waveform;
  assert.equal(selected.duration_seconds, 20); assert.equal(selected.peaks.length, 256); assert.ok(selected.peaks.every(value => value === 0));
});

test('close cancels active analysis and persisted queued work recovers on restart', { skip: !ffmpegPath }, async t => {
  const { service, user, asset, store, directory } = fixture(t), original = asset(wave(0.1, 0.5));
  await service.close();
  const executable = join(directory, 'synthetic-stalled-decoder');
  writeFileSync(executable, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`); chmodSync(executable, 0o700);
  const stalled = new AudioWaveformService({ store, ffmpegPath: executable });
  stalled.read(user.id, original.id);
  for (let i = 0; i < 100 && !stalled.child; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(stalled.child, 'the real decoder process must be active before shutdown');
  await stalled.close();
  const restored = new AudioWaveformService({ store, ffmpegPath }); t.after(() => restored.close());
  assert.equal((await complete(restored, user.id, original.id)).status, 'complete');
});

test('duration, input size and wall time limits stop generation independently', { skip: !ffmpegPath }, async t => {
  const duration = fixture(t, { limits: { maxDurationSeconds: 0.05 } });
  assert.equal((await complete(duration.service, duration.user.id, duration.asset(wave(0.2, 0.1)).id)).error.code, 'waveform_limit');
  const input = fixture(t, { limits: { maxInputBytes: 44 } });
  assert.equal((await complete(input.service, input.user.id, input.asset(wave(0.2, 0.1)).id)).error.code, 'waveform_limit');
  const timed = fixture(t); await timed.service.close();
  const executable = join(timed.directory, 'synthetic-stalled-decoder');
  writeFileSync(executable, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`); chmodSync(executable, 0o700);
  const service = new AudioWaveformService({ store: timed.store, ffmpegPath: executable, limits: { timeoutMs: 30 } }); t.after(() => service.close());
  const failure = await complete(service, timed.user.id, timed.asset(wave(0.1, 0.1)).id);
  assert.equal(failure.status, 'failed'); assert.equal(failure.error.code, 'waveform_timeout'); assert.equal(service.child, null);
  for (const limits of [{ maxDurationSeconds: 7201 }, { maxOutputBytes: Infinity }, { timeoutMs: 0 }, { timeoutMs: '10' }]) assert.throws(() => new AudioWaveformService({ store: timed.store, ffmpegPath, limits }), TypeError);
});
