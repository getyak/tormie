import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { liveRequest, audioPacket, readLiveResult, liveConfigured, createVoiceBridge } from '../../server/voice-stream.mjs';
import { createApplication } from '../../server/http.mjs';
import { createPreviewServer } from '../../scripts/serve.mjs';
import { configuration } from '../../server/config.mjs';

test('streaming upgrades both legacy billing modes to Doubao 2.0 and preserves opt-out', () => {
  const resource = value => configuration({ DOUBAO_ASR_STREAMING_RESOURCE_ID: value }).voice.doubao.streaming_resource_id;
  assert.equal(resource(undefined), 'volc.seedasr.sauc.duration');
  const enabled = streaming_resource_id => liveConfigured({ provider: 'doubao', doubao: {
    app_id: 'synthetic', access_token: 'synthetic', streaming_resource_id,
  } });
  for (const mode of ['duration', 'concurrent']) {
    const legacy = 'volc.bigasr.sauc.' + mode, current = 'volc.seedasr.sauc.' + mode;
    assert.equal(resource(legacy), current);
    assert.equal(resource(current), current);
    assert.equal(enabled(current), true);
    assert.equal(enabled(legacy), false, 'raw legacy configurations must never reach the provider');
  }
  assert.equal(enabled(resource('unrecognized')), false);
  assert.equal(enabled(resource('')), false);
  assert.equal(resource(''), '');
});

function response(text, flags = 1, compression = 0, extra = {}) {
  const bytes = Buffer.from(JSON.stringify({ result: { text, ...extra } }));
  const payload = compression ? gzipSync(bytes) : bytes;
  const header = Buffer.from([0x11, 0x90 | flags, 0x10 | compression, 0]);
  const sequence = Buffer.alloc(4); sequence.writeInt32BE(flags === 3 ? -1 : 1);
  const size = Buffer.alloc(4); size.writeUInt32BE(payload.length);
  return Buffer.concat([header, sequence, size, payload]);
}

test('bilingual requests leave language to Doubao and never include history or owner identifiers', () => {
  const packet = liveRequest('private-owner-id');
  assert.deepEqual([...packet.subarray(0, 4)], [0x11, 0x10, 0x10, 0]);
  const input = JSON.parse(packet.subarray(8).toString());
  assert.equal(input.audio.language, undefined);
  assert.equal(input.request.enable_lid, true);
  assert.equal(input.request.enable_nonstream, true);
  assert.equal(input.request.result_type, 'full');
  assert.equal(input.request.enable_ddc, true);
  assert.equal(input.request.show_utterances, true);
  assert.equal(input.request.corpus, undefined);
  assert.deepEqual(input.audio, { format: 'pcm', codec: 'raw', rate: 16000, bits: 16, channel: 1 });
  assert.ok(!packet.includes(Buffer.from('private-owner-id')));
  const pcm = Buffer.alloc(6400, 0x32);
  const audio = audioPacket(pcm);
  assert.deepEqual(audio.subarray(8), pcm);
  assert.equal(audioPacket(Buffer.alloc(0), true)[1], 0x22);
});

test('full mixed-language revisions replace earlier text and protocol limits fail closed', () => {
  assert.deepEqual(readLiveResult(response('明天 review the PR。')), { text: '明天 review the PR。', final: false });
  assert.deepEqual(readLiveResult(response('明天 review the pull request。', 3, 1)), { text: '明天 review the pull request。', final: true });
  for (const bytes of [Buffer.alloc(0), response('text').subarray(0, 10), Buffer.from([0x21, 0x91, 0x10, 0])]) {
    assert.throws(() => readLiveResult(bytes));
  }
  const error = Buffer.alloc(12); error.set([0x11, 0xf0, 0, 0]); error.writeUInt32BE(45000001, 4);
  assert.throws(() => readLiveResult(error), error => !error.message.includes('45000001'));
  assert.throws(() => readLiveResult(response('x'.repeat(100000), 1, 1)));
  const utterances = [{ words: Array(3000).fill({ text: 'word', start_time: 20, end_time: 100 }) }];
  for (const compression of [0,1]) {
    assert.deepEqual(readLiveResult(response('Final words.', 3, compression, {utterances})),
      { text:'Final words.', final:true });
  }
  assert.throws(() => readLiveResult(response('short',3,1,{padding:'x'.repeat(4*1024*1024)})));
});

async function fixture(t) {
  const calls = [];
  const leaseEvents = new EventEmitter();
  class Provider extends EventEmitter {
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url, options) { super(); calls.push({ url, options, socket: this }); queueMicrotask(() => { this.readyState = 1; this.emit('open'); }); }
    send(bytes) { this.sent.push(bytes); if ((bytes[1] >> 4) === 2) queueMicrotask(() => this.emit('message', response('中文 and English。'))); }
    terminate() { this.readyState = 3; this.emit('close'); }
  }
  let occupied = false;
  const bridge = createVoiceBridge({
    voice: { provider: 'doubao', doubao: { app_id: 'synthetic-app', access_token: 'synthetic-token', streaming_resource_id: 'volc.seedasr.sauc.duration' } },
    authenticate: request => {
      if (request.headers.authorization !== 'Bearer synthetic') throw new Error('denied');
      if (request.headers['x-tormie-user-id'] !== 'synthetic-owner') throw new Error('wrong owner');
      return 'synthetic-owner';
    },
    acquire: () => { if (occupied) return null; occupied = true; return () => { occupied = false; leaseEvents.emit('released'); }; },
    Provider,
  });
  const server = createServer(); server.on('upgrade', bridge.upgrade);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${server.address().port}/api/v1/voice/live`;
  const clients = [];
  t.after(async () => { clients.forEach(client => client.terminate()); bridge.close(); await new Promise(resolve => server.close(resolve)); });
  function connect(headers = { Authorization: 'Bearer synthetic', 'X-Tormie-User-ID': 'synthetic-owner' }) {
    const client = new WebSocket(url, { headers }); clients.push(client); return client;
  }
  return { calls, connect, leaseEvents, get occupied() { return occupied; } };
}

test('one authenticated live session streams bounded PCM, sends mixed captions and releases capacity', { timeout: 2000 }, async t => {
  const f = await fixture(t);
  const denied = f.connect({});
  await once(denied, 'error');
  assert.equal(f.calls.length, 0, 'Failed ownership never contacts Doubao');
  const client = f.connect();
  const [ready] = await once(client, 'message');
  assert.equal(JSON.parse(ready).type, 'ready');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.headers['X-Api-Access-Key'], 'synthetic-token');
  assert.equal(f.calls[0].options.headers['X-Api-Resource-Id'], 'volc.seedasr.sauc.duration');
  assert.equal(f.calls[0].options.perMessageDeflate, false);
  const blocked = f.connect(); await once(blocked, 'error');
  assert.equal(f.calls.length, 1, 'Parallel live captions cannot allocate a second provider');
  client.send(Buffer.alloc(6400));
  const [caption] = await once(client, 'message');
  assert.equal(JSON.parse(caption).text, '中文 and English。');
  const closed = once(client, 'close'), released = once(f.leaseEvents, 'released'); client.close(); await closed; await released;
  assert.equal(f.occupied, false);
  assert.equal(f.calls[0].socket.readyState, 3);
});

test('oversized or non-PCM messages stop the live session without leaking provider errors', { timeout: 2000 }, async t => {
  const f = await fixture(t);
  const client = f.connect(); await once(client, 'message');
  const closed = once(client, 'close'), released = once(f.leaseEvents, 'released');
  client.send(Buffer.alloc(12801));
  await closed; await released;
  assert.equal(f.occupied, false);
});

test('the same capture controller can hand over immediately without evicting another device', async t => {
  const f = await fixture(t);
  const headers = { Authorization: 'Bearer synthetic', 'X-Tormie-User-ID': 'synthetic-owner', 'X-Tormie-Caption-Client': '12345678-1234-4234-8234-123456789012', 'X-Tormie-Caption-Attempt': '1' };
  const first = f.connect(headers); await once(first, 'message');
  const firstClosed = once(first, 'close');
  const next = f.connect({ ...headers, 'X-Tormie-Caption-Attempt': '3' }); await once(next, 'message'); await firstClosed;
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].socket.readyState, 3);
  assert.equal(f.occupied, true, 'Old close callbacks cannot release the replacement session');
  const late = f.connect({ ...headers, 'X-Tormie-Caption-Attempt': '2' }); await once(late, 'error');
  assert.equal(f.calls.length, 2, 'A delayed older handshake cannot start another provider');
  assert.equal(next.readyState, WebSocket.OPEN, 'A delayed older handshake cannot evict the current preview');
  const other = f.connect({ ...headers, 'X-Tormie-Caption-Client': '22345678-1234-4234-8234-123456789012' });
  await once(other, 'error');
  assert.equal(f.calls.length, 2);
  assert.equal(next.readyState, WebSocket.OPEN);
});

test('application upgrade enforces owner, scopes and origin before exposing live capability', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'synthetic-live-voice-'));
  let providerCalls = 0;
  class Provider extends EventEmitter {
    readyState = 0; bufferedAmount = 0;
    constructor() { super(); providerCalls++; queueMicrotask(() => { this.readyState = 1; this.emit('open'); }); }
    send() {}
    terminate() { this.readyState = 3; this.emit('close'); }
  }
  const config = configuration({ TORMIE_DATA_DIR: directory, VOICE_ASR_PROVIDER: 'doubao', DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic', DOUBAO_ASR_STREAMING_RESOURCE_ID: 'volc.bigasr.sauc.duration' });
  const app = createApplication({ config, voiceProvider: Provider });
  const server = createPreviewServer({ application: app });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const clients = [];
  t.after(async () => { clients.forEach(client => client.terminate()); await app.close(); await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-live@example.invalid', 'synthetic-password');
  grantSyntheticProcessing(app,user);
  const auth = app.store.issueSession(user.id);
  const limited = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:write'] });
  const headers = { Authorization: 'Bearer ' + auth.token, 'X-Tormie-User-ID': user.id };
  async function rejected(overrides) {
    return new Promise(resolve => {
      const client = new WebSocket(origin.replace('http:', 'ws:') + '/api/v1/voice/live', { headers: { ...headers, ...overrides } }); clients.push(client);
      client.on('error', () => {});
      client.on('unexpected-response', (_, response) => { response.resume(); resolve(response.statusCode); client.terminate(); });
    });
  }
  const discovery = await (await fetch(origin + '/api/v1/config')).json();
  assert.equal(discovery.voice.live_captions, true);
  assert.equal(discovery.voice.live_lead_frames, 45);
  assert.equal(await rejected({ Authorization: 'Bearer ' + limited.token }), 403);
  assert.equal(await rejected({ 'X-Tormie-User-ID': 'another-owner' }), 409);
  assert.equal(await rejected({ Origin: 'https://cross-origin.invalid' }), 403);
  assert.equal(providerCalls, 0);
  const client = new WebSocket(origin.replace('http:', 'ws:') + '/api/v1/voice/live', { headers }); clients.push(client);
  await once(client, 'message');
  assert.equal(providerCalls, 1);
  app.store.revoke(auth.token);
  await once(client, 'close');
  assert.equal(client.readyState, WebSocket.CLOSED, 'A revoked identity cannot keep a microphone stream alive');
  const browserAuth=app.store.issueSession(user.id);
  const path='/api/v1/voice/live?owner='+user.id+'&client=12345678-1234-4234-8234-123456789012&attempt=1';
  async function browserOutcome(query=path,originHeader=origin){
    return new Promise(resolve=>{
      const headers={Cookie:'tormie_session='+browserAuth.token,...(originHeader?{Origin:originHeader}:{})};
      const ws=new WebSocket(origin.replace('http:','ws:')+query,{headers});clients.push(ws);
      ws.on('error',()=>{});ws.once('message',()=>resolve({status:101,ws}));ws.once('unexpected-response',(_,response)=>{response.resume();resolve({status:response.statusCode,ws});ws.terminate();});
    });
  }
  assert.equal((await browserOutcome(path.replace(user.id,'00000000-0000-4000-8000-000000000000'))).status,409);
  assert.equal((await browserOutcome(path,'https://cross-origin.invalid')).status,403);
  assert.equal((await browserOutcome(path,null)).status,403);
  const browser=await browserOutcome();
  assert.equal(browser.status,101,'Same-origin browser cookies and an explicit owner can start live text without a bearer in the URL');
  app.store.revoke(browserAuth.token);await once(browser.ws,'close');
});

test('a bounded slow-start backlog streams in order within the startup credit', { timeout: 3000 }, async t => {
  const f = await fixture(t);
  const client = f.connect();
  const [ready] = await once(client, 'message');
  assert.equal(JSON.parse(ready).type, 'ready');
  const frames = Array.from({ length: 45 }, (_, index) => Buffer.alloc(6400, index));
  for (const frame of frames) client.send(frame);
  const audio = () => f.calls[0].socket.sent.filter(bytes => (bytes[1] >> 4) === 2);
  for (let tries = 0; tries < 100 && audio().length < frames.length; tries++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(audio().length, frames.length);
  assert.deepEqual(audio().map(packet => packet[8]), frames.map((_, index) => index));
  assert.equal(client.readyState, WebSocket.OPEN);
  assert.equal(f.occupied, true);
});
