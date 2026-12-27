import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { transcribeAudio, convertToWav, transcribeStoredAudio } from '../../server/voice.mjs';

// Synthetic audio + injected HTTP responses only. No environment files or real
// provider credentials are read, and no actual recognition success is claimed.
const doubao = { provider: 'doubao', timeout_ms: 500, doubao: { app_id: 'synthetic-app', access_token: 'synthetic-access-not-for-logs', secret_key: 'synthetic-unused-secret' } };
function wave(frames = 1600) {
  const output = Buffer.alloc(44 + frames * 2);
  output.write('RIFF', 0); output.writeUInt32LE(output.length - 8, 4); output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16); output.writeUInt16LE(1, 20); output.writeUInt16LE(1, 22);
  output.writeUInt32LE(16000, 24); output.writeUInt32LE(32000, 28); output.writeUInt16LE(2, 32); output.writeUInt16LE(16, 34);
  output.write('data', 36); output.writeUInt32LE(output.length - 44, 40);
  return output;
}
const input = { bytes: wave(), filename: 'SYNTHETIC_PRIVATE_FILENAME.wav', mime: 'audio/wav', userId: 'synthetic-canonical-account' };
const response = (body = { result: { text: 'Synthetic 你好 transcript.' } }, status = '20000000') => Response.json(body, { headers: { 'X-Api-Status-Code': status } });

test('Doubao flash uses official headers, resource and inline original bytes without secret-key or filename leakage', async () => {
  let seen;
  const result = await transcribeAudio(input, doubao, async (url, options) => { seen = { url, options }; return response(); });
  assert.deepEqual(result, { text: 'Synthetic 你好 transcript.', provider: 'doubao', derived: true });
  assert.equal(seen.url, 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash');
  assert.equal(seen.options.headers['X-Api-App-Key'], doubao.doubao.app_id);
  assert.equal(seen.options.headers['X-Api-Access-Key'], doubao.doubao.access_token);
  assert.equal(seen.options.headers['X-Api-Resource-Id'], 'volc.bigasr.auc_turbo');
  assert.equal(seen.options.headers['X-Api-Sequence'], '-1');
  assert.match(seen.options.headers['X-Api-Request-Id'], /^[0-9a-f-]{36}$/);
  assert.equal(seen.options.redirect, 'error');
  const body = JSON.parse(seen.options.body);
  assert.deepEqual(Buffer.from(body.audio.data, 'base64'), input.bytes);
  assert.equal(body.audio.url, undefined);
  assert.equal(body.request.model_name, 'bigmodel');
  assert.equal(body.request.enable_ddc, true);
  assert.equal(body.request.show_utterances, true);
  assert.equal(body.request.enable_nonstream, undefined);
  assert.ok(!JSON.stringify(seen).includes(doubao.doubao.secret_key));
  assert.ok(!seen.options.body.includes(input.userId));
  assert.ok(!seen.options.body.includes(input.filename));
  assert.deepEqual(Object.keys(body).sort(), ['audio', 'request', 'user']);
});

test('explicit sentence timing retains compact exact offsets and drops unverified provider detail', async () => {
  const recognized = '第一句。  👋第二句。 第三句。 末句。';
  const utterances = [
    { text: '第一句。', start_time: 200, end_time: 900, words: [{ text: 'RAW_WORD_DATA' }] },
    { text: '👋第二句。', start_time: 1200, end_time: 1950 },
    { text: '第三句。', start_time: 1800, end_time: 2300 },
    { text: '末句。', start_time: 2300, end_time: '3000' },
  ];
  const raw = { result: { text: recognized, utterances } };
  const result = await transcribeAudio({ ...input, includeTimestamps: true }, doubao, async (_url, options) => {
    assert.equal(JSON.parse(options.body).request.show_utterances, true);
    return response(raw);
  });
  assert.deepEqual(result, { text: recognized, provider: 'doubao', derived: true, cues: [[0, 4, 200, 900], [6, 12, 1200, 1950]] });
  assert.doesNotMatch(JSON.stringify(result), /RAW_WORD_DATA/);
  assert.equal((await transcribeAudio(input, doubao, async () => response(raw))).cues, undefined);
  const missing = await transcribeAudio({ ...input, includeTimestamps: true }, doubao, async () => response({ result: { text: 'Words without verified timing.', utterances: [{ text: 'Other words', start_time: 10, end_time: 20 }] } }));
  assert.equal(missing.text, 'Words without verified timing.');
  assert.equal(missing.cues, undefined);
});

test('long transcripts add paragraph breaks at sentences and keep selectable audio cues aligned', async () => {
  for (const [sentence, separator] of [
    ['We recorded a synthetic note for the afternoon walk 👋.', ' '],
    ['今天散步时留下这条合成语音记录，准备下午复查👋。', ''],
  ]) {
    const utterances = Array.from({ length: 35 }, (_, index) => ({
      text: sentence, start_time: index * 1000, end_time: index * 1000 + 900,
    }));
    const text = utterances.map(utterance => utterance.text).join(separator);
    const finished = await transcribeAudio({ ...input, includeTimestamps: true }, doubao,
      async () => response({ result: { text, utterances } }));
    assert.ok(finished.text.split('\n\n').length > 2);
    assert.equal(finished.text.replaceAll('\n\n', separator), text);
    assert.equal(finished.cues.length, utterances.length);
    for (const [index, [from, to, start, end]] of finished.cues.entries()) {
      assert.equal(finished.text.slice(from, to), sentence);
      assert.deepEqual([start, end], [utterances[index].start_time, utterances[index].end_time]);
    }
  }
});

test('paragraph formatting preserves provider line breaks and speech without sentence boundaries', async () => {
  for (const text of ['word '.repeat(120).trim(), 'A complete sentence. '.repeat(25) + '\n\nA separate paragraph.']) {
    const result = await transcribeAudio(input, doubao, async () => response({ result: { text } }));
    assert.equal(result.text, text);
  }
});

test('Whisper is used only when selected, keeps multipart bytes and never receives Doubao credentials', async () => {
  let seen;
  const selected = { provider: 'whisper', key: 'synthetic-whisper-key', base_url: 'https://api.openai.com/v1', model: 'whisper-1', timeout_ms: 500, doubao: doubao.doubao };
  const result = await transcribeAudio(input, selected, async (url, options) => { seen = { url, options }; return Response.json({ text: 'Synthetic legacy transcript.' }); });
  assert.equal(result.provider, 'whisper');
  assert.equal(result.derived, true);
  assert.equal(seen.url, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(seen.options.headers.Authorization, 'Bearer synthetic-whisper-key');
  assert.equal(seen.options.headers['X-Api-Access-Key'], undefined);
  assert.equal(seen.options.body.get('model'), 'whisper-1');
  assert.equal(seen.options.body.get('response_format'), 'json');
  const file = seen.options.body.get('file');
  assert.equal(file.name, 'recording.wav');
  assert.equal(file.type, 'audio/wav');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), input.bytes);
  assert.equal(seen.options.redirect, 'error');
});

test('missing, unknown and incomplete provider configurations fail closed without outbound fallback', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return response(); };
  for (const settings of [{}, { provider: 'unknown', key: 'synthetic' }, { ...doubao, doubao: {} }, { ...doubao, doubao: { app_id: 'synthetic-only' }, key: 'synthetic-whisper-key' }, { provider: 'whisper', doubao: doubao.doubao }]) {
    await assert.rejects(transcribeAudio(input, settings, fetchImpl), error => error.status === 503 && error.code === 'voice_unconfigured');
  }
  await assert.rejects(transcribeAudio(input, { ...doubao, doubao: { ...doubao.doubao, resource_id: 'unverified-resource' } }, fetchImpl), { code: 'voice_resource_unavailable' });
  assert.equal(calls, 0);
});

test('formats and limits are checked before dispatch and user file URLs are never fetched', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return response(); };
  await assert.rejects(transcribeAudio({ ...input, bytes: 'https://private.example.invalid/original.wav' }, doubao, fetchImpl), { code: 'voice_invalid_audio' });
  await assert.rejects(transcribeAudio({ ...input, bytes: Buffer.alloc(0) }, doubao, fetchImpl), { code: 'voice_empty_audio' });
  await assert.rejects(transcribeAudio({ ...input, bytes: Buffer.from('SYNTHETIC_NOT_AUDIO'), mime: 'audio/wav' }, doubao, fetchImpl), { code: 'voice_unsupported_format' });
  await assert.rejects(transcribeAudio({ ...input, bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]) }, doubao, fetchImpl), { code: 'voice_unsupported_format' });
  await assert.rejects(transcribeAudio({ ...input, bytes: Buffer.alloc(25000001) }, { provider: 'whisper', key: 'synthetic' }, fetchImpl), { code: 'voice_too_large' });
  await assert.rejects(transcribeAudio(input, { provider: 'whisper', key: 'synthetic', base_url: 'http://insecure.invalid/v1' }, fetchImpl), { code: 'voice_configuration' });
  assert.equal(calls, 0);
});

test('T-06 silence and synthetic wind with an empty completed response keep the original bytes', async () => {
  const bytes = wave(30 * 16000);
  // Synthetic low frequency noise, alternating with silent five-second spans.
  let seed = 49, sample = 0;
  for (let frame = 0; frame < 30 * 16000; frame++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    sample = sample * .97 + (seed / 4294967296 - .5) * 60;
    if (Math.floor(frame / 80000) % 2) bytes.writeInt16LE(Math.round(sample), 44 + frame * 2);
  }
  const original = Buffer.from(bytes);
  for (const text of ['', ' \n\t', '\u3000']) {
    await assert.rejects(transcribeAudio({...input, bytes}, doubao, async () => response({result: {text}})),
      error => error.code === 'voice_no_speech' && !error.retryable);
  }
  await assert.rejects(transcribeAudio({...input, bytes}, doubao, async () => response({result: {}})),
    {code:'voice_provider_protocol'});
  assert.deepEqual(bytes, original);
});

test('Doubao success requires a completed status header and verified JSON text', async () => {
  for (const status of [undefined, '20000001', '20000002', '45000001', '55000000']) {
    const fetchImpl = async () => Response.json({ result: { text: 'DO_NOT_PUBLISH_PENDING_OR_FAILED_TEXT' } }, { headers: status ? { 'X-Api-Status-Code': status } : {} });
    await assert.rejects(transcribeAudio(input, doubao, fetchImpl), error => error.code === 'voice_provider_protocol' && !error.message.includes('DO_NOT_PUBLISH'));
  }
  await assert.rejects(transcribeAudio(input, doubao, async () => response({}, '20000003')), { code: 'voice_no_speech' });
  await assert.rejects(transcribeAudio(input, doubao, async () => response({}, '45000151')), { code: 'voice_unsupported_format' });
  await assert.rejects(transcribeAudio(input, doubao, async () => response({}, '55000031')), { code: 'voice_provider_busy', retryable: true });
  await assert.rejects(transcribeAudio(input, doubao, async () => response({ result: { text: 42 } })), { code: 'voice_provider_protocol' });
  await assert.rejects(transcribeAudio(input, doubao, async () => new Response('data: SYNTHETIC_PRIVATE_STREAM\n\n', { headers: { 'Content-Type': 'text/event-stream', 'X-Api-Status-Code': '20000000' } })), { code: 'voice_provider_protocol' });
  await assert.rejects(transcribeAudio(input, doubao, async () => new Response('SYNTHETIC_PRIVATE_MALFORMED_JSON', { headers: { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' } })), error => error.code === 'voice_provider_protocol' && !error.message.includes('SYNTHETIC_PRIVATE'));
});

test('provider HTTP errors and exceptions are redacted and never trigger a different provider', async () => {
  let calls = 0;
  for (const status of [401, 403, 429, 500]) {
    await assert.rejects(transcribeAudio(input, { ...doubao, key: 'synthetic-whisper-fallback-forbidden' }, async url => { calls++; assert.equal(new URL(url).hostname, 'openspeech.bytedance.com'); return new Response('SYNTHETIC_PRIVATE_PROVIDER_BODY', { status }); }), error => error.code.startsWith('voice_provider_') && error.status !== 401 && !error.message.includes('SYNTHETIC_PRIVATE'));
  }
  await assert.rejects(transcribeAudio(input, doubao, async () => { calls++; throw new Error('SYNTHETIC_PRIVATE_PROVIDER_EXCEPTION synthetic-access-not-for-logs'); }), error => error.code === 'voice_provider_unavailable' && !error.message.includes('SYNTHETIC_PRIVATE') && !error.message.includes('synthetic-access'));
  assert.equal(calls, 5);
});

test('timeouts bound fetch and response-body stalls even when an injected provider ignores abort', async () => {
  const settings = { ...doubao, timeout_ms: 15 };
  let signal;
  await assert.rejects(transcribeAudio(input, settings, async (_url, options) => { signal = options.signal; return new Promise(() => {}); }), { code: 'voice_timeout' });
  assert.equal(signal.aborted, true);
  await assert.rejects(transcribeAudio(input, settings, async () => new Response(new ReadableStream({ pull() { return new Promise(() => {}); } }), { headers: { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' } })), { code: 'voice_timeout' });
});

function fakeConverter(output, { stall = false, exit = 0 } = {}) {
  const seen = { killed: false };
  const spawnImpl = (path, args, options) => {
    Object.assign(seen, { path, args, options });
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { seen.killed = true; return true; };
    child.stdin.on('finish', () => { if (stall) return; queueMicrotask(() => { child.stderr.write('SYNTHETIC_PRIVATE_DECODER_FAILURE'); child.stdout.end(output); child.emit('close', exit); }); });
    return child;
  };
  return { seen, spawnImpl };
}
test('local conversion invokes a trusted path without a shell, external protocols, filenames or truncation', async () => {
  const f = fakeConverter(wave());
  const result = await convertToWav(input.bytes, '/synthetic/trusted/ffmpeg', { spawnImpl: f.spawnImpl });
  assert.equal(f.seen.options.shell, false);
  assert.equal(f.seen.args[f.seen.args.indexOf('-protocol_whitelist') + 1], 'pipe');
  assert.equal(f.seen.args[f.seen.args.indexOf('-i') + 1], 'pipe:0');
  assert.equal(f.seen.args.at(-1), 'pipe:1');
  assert.equal(f.seen.args.includes('-t'), false);
  assert.equal(f.seen.args.includes(input.filename), false);
  assert.deepEqual(result, wave());
  await assert.rejects(convertToWav(input.bytes, 'relative/ffmpeg'), { code: 'voice_unsupported_format' });
});
test('conversion failures, oversized output and timeouts retain no stderr details and stop the process', async () => {
  const failed = fakeConverter(Buffer.alloc(0), { exit: 1 });
  await assert.rejects(convertToWav(input.bytes, '/synthetic/ffmpeg', { spawnImpl: failed.spawnImpl }), error => error.code === 'voice_conversion_failed' && !error.message.includes('SYNTHETIC_PRIVATE'));
  const big = fakeConverter(wave());
  await assert.rejects(convertToWav(input.bytes, '/synthetic/ffmpeg', { spawnImpl: big.spawnImpl, maxBytes: 50 }), { code: 'voice_conversion_too_large' });
  assert.equal(big.seen.killed, true);
  const slow = fakeConverter(Buffer.alloc(0), { stall: true });
  await assert.rejects(convertToWav(input.bytes, '/synthetic/ffmpeg', { spawnImpl: slow.spawnImpl, timeoutMs: 15 }), { code: 'voice_conversion_timeout' });
  assert.equal(slow.seen.killed, true);
});

const ffmpegPath = [process.env.TORMIE_FFMPEG_PATH, '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].filter(Boolean).find(existsSync);
test('timed conversion keeps a WebM audio track aligned to the start of the original video', { skip: !ffmpegPath }, async () => {
  const video = spawnSync(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10:d=5',
    '-itsoffset', '3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libvpx', '-c:a', 'libopus', '-threads', '1', '-f', 'webm', 'pipe:1',
  ], { timeout: 5000, maxBuffer: 1024 * 1024, shell: false });
  assert.equal(video.status, 0);
  const timedInput = { ...input, bytes: video.stdout, includeTimestamps: true, filename: 'synthetic.webm', mime: 'video/webm' };
  const measurements = [];
  for (const includeTimestamps of [false, true]) {
    await transcribeAudio({ ...timedInput, includeTimestamps }, { ...doubao, ffmpeg_path: ffmpegPath }, async (_url, options) => {
      const wav = Buffer.from(JSON.parse(options.body).audio.data, 'base64');
      let offset = 12;
      while (offset + 8 < wav.length && wav.toString('ascii', offset, offset + 4) !== 'data') {
        const length = wav.readUInt32LE(offset + 4);
        offset += 8 + length + length % 2;
      }
      assert.equal(wav.toString('ascii', offset, offset + 4), 'data');
      const data = wav.subarray(offset + 8);
      let first = 0;
      while (first + 2 <= data.length && Math.abs(data.readInt16LE(first)) < 100) first += 2;
      measurements.push({ firstSignal: first / 32000, duration: data.length / 32000 });
      return response();
    });
  }
  assert.ok(measurements[0].firstSignal < 0.1);
  assert.ok(measurements[1].firstSignal >= 2.9 && measurements[1].firstSignal <= 3.1, JSON.stringify(measurements));
  assert.ok(measurements[1].duration >= 4.9 && measurements[1].duration <= 5.1);
});
test('timed conversion declines a multitrack container before recognition can use a different track', { skip: !ffmpegPath }, async () => {
  const audio = spawnSync(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'wav', '-i', 'pipe:0',
    '-map', '0:a:0', '-map', '0:a:0', '-c:a', 'libopus', '-threads', '1', '-f', 'webm', 'pipe:1',
  ], { input: wave(), timeout: 5000, maxBuffer: 1024 * 1024, shell: false });
  assert.equal(audio.status, 0);
  const source = { ...input, bytes: audio.stdout, mime: 'audio/webm' };
  const config = { ...doubao, ffmpeg_path: ffmpegPath };
  await assert.rejects(transcribeAudio({ ...source, includeTimestamps: true }, config, async () => assert.fail('No recognition for an ambiguous audio track.')), { code: 'voice_conversion_failed' });
  assert.equal((await transcribeAudio(source, config, async () => response())).provider, 'doubao');
});
test('actual local FFmpeg converts synthetic WebM and M4A to mono 16kHz PCM WAV before the mocked Doubao call', { skip: !ffmpegPath }, async () => {
  for (const container of ['webm', 'm4a']) {
    const flags = container === 'webm' ? ['-c:a', 'libopus', '-f', 'webm'] : ['-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4'];
    const encoded = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'wav', '-i', 'pipe:0', ...flags, 'pipe:1'], { input: wave(), timeout: 5000, maxBuffer: 1024 * 1024, shell: false });
    assert.equal(encoded.status, 0, 'synthetic local audio fixture encoding must succeed');
    const before = createHash('sha256').update(encoded.stdout).digest('hex');
    let sent;
    const result = await transcribeAudio({ ...input, bytes: encoded.stdout, filename: 'synthetic.' + container, mime: container === 'webm' ? 'audio/webm' : 'audio/mp4' }, { ...doubao, ffmpeg_path: ffmpegPath }, async (_url, options) => { sent = Buffer.from(JSON.parse(options.body).audio.data, 'base64'); return response(); });
    assert.equal(result.provider, 'doubao');
    assert.equal(sent.toString('ascii', 0, 4), 'RIFF'); assert.equal(sent.toString('ascii', 8, 12), 'WAVE');
    const fmt = sent.indexOf(Buffer.from('fmt '));
    assert.equal(sent.readUInt16LE(fmt + 8), 1, 'PCM');
    assert.equal(sent.readUInt16LE(fmt + 10), 1, 'mono');
    assert.equal(sent.readUInt32LE(fmt + 12), 16000);
    assert.equal(createHash('sha256').update(encoded.stdout).digest('hex'), before, 'the original bytes stay unchanged');
  }
});

test('a successful decoder exit with an empty data chunk must not dispatch a header-only WAV', async () => {
  const header = Buffer.concat([wave(0).subarray(0,36), Buffer.from('LIST'), Buffer.alloc(4), wave(0).subarray(36)]);
  header.writeUInt32LE(0xffffffff, header.length - 4);
  const fake = fakeConverter(header);
  await assert.rejects(convertToWav(input.bytes, '/synthetic/ffmpeg', { spawnImpl:fake.spawnImpl }), {code:'voice_conversion_failed'});
});

test('a saved 7:25 nonfragmented M4A decodes both ends even with moov at EOF', {skip:!ffmpegPath}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tormie-tail-index-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'synthetic.m4a');
  const encoded = spawnSync(ffmpegPath, ['-hide_banner','-loglevel','error','-nostdin',
    '-f','lavfi','-i','sine=frequency=330:sample_rate=24000:duration=445',
    '-c:a','aac','-b:a','50k','-threads','1',path], {timeout:30000});
  assert.equal(encoded.status,0);
  const original = readFileSync(path);
  assert.ok(original.indexOf('moov') > original.indexOf('mdat') && original.indexOf('moov') > 1000000);
  let count = 0;
  const result = await transcribeStoredAudio(path, {userId:input.userId,mime:'audio/mp4'},
    {...doubao,ffmpeg_path:ffmpegPath,timeout_ms:10000}, async (_, options) => {
      count++;
      const pcm = Buffer.from(JSON.parse(options.body).audio.data, 'base64');
      const start = pcm.indexOf('data') + 8;
      assert.ok(start > 8);
      assert.ok(Math.abs((pcm.length - start)/32000 - 445) < 0.2);
      assert.ok(pcm.subarray(start,start+32000).some(b=>b!==0));
      assert.ok(pcm.subarray(-32000).some(b=>b!==0));
      return response();
    });
  assert.equal(count,1);
  assert.equal(result.provider,'doubao');
  assert.deepEqual(readFileSync(path),original);
});
