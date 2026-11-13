import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

async function fixture(t, fetchImpl) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-synthetic-voice-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_TRANSCRIPTION_PROVIDER: 'doubao', DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic' });
  const app = createApplication({ config, fetchImpl });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  async function request(path, input, token, key = 'synthetic-key') {
    const binary = Buffer.isBuffer(input);
    const response = await fetch(origin + '/api/v1' + path, { method: input ? 'POST' : 'GET', headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(input ? { 'Content-Type': binary ? 'audio/wav' : 'application/json', 'Idempotency-Key': key } : {}),
    }, ...(input ? { body: binary ? input : JSON.stringify(input) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const { body: login } = await request('/auth/email/register', { email: 'synthetic@example.invalid', password: 'synthetic-password', client: 'cli' });
  grantSyntheticProcessing(app, login.user);
  const wave = Buffer.alloc(64); wave.write('RIFF'); wave.write('WAVE', 8);
  const { body: uploaded } = await request('/assets', wave, login.access_token);
  return { app, request, token: login.access_token, asset: uploaded.asset, wave };
}
const recognized = () => Response.json({ result: { text: '今天下雨，记得带伞。' } }, { headers: { 'X-Api-Status-Code': '20000000' } });

test('uploaded voice uses Doubao once, with Chinese output, owned-asset scopes and replay', async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return recognized(); });
  const config = await f.request('/config');
  assert.equal(config.body.voice?.provider, 'doubao');
  const input = { asset_id: f.asset.id };
  const first = await f.request('/voice/transcribe', input, f.token);
  assert.equal(first.status, 200);
  assert.equal(first.body.transcript.text, '今天下雨，记得带伞。');
  assert.equal(first.body.transcript.provider, 'doubao');
  assert.equal(first.body.asset.id, f.asset.id);
  assert.deepEqual((await f.request('/voice/transcribe', input, f.token)).body, first.body);
  assert.equal(calls, 1, 'Retrying an acknowledged request must not spend another provider call');
  const { body: issued } = await f.request('/tokens', { scopes: ['records:write', 'agent:run'] }, f.token, 'scope-token');
  assert.equal((await f.request('/voice/transcribe', input, issued.token)).status, 403);
  assert.equal(calls, 1, 'Missing source read scope cannot dispatch a model');
  const { body: other } = await f.request('/auth/email/register', { email: 'other@example.invalid', password: 'synthetic-password', client: 'cli' });
  grantSyntheticProcessing(f.app, other.user);
  assert.equal((await f.request('/voice/transcribe', input, other.access_token)).status, 404);
  assert.equal(calls, 1, 'Another account cannot transcribe the original');
});

test('saved voice transcription preserves version one and refuses stale or caption-replacing writes', async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return recognized(); });
  const { body: saved } = await f.request('/records', { kind: 'audio', text: '', assets: [f.asset] }, f.token, 'record');
  const path = '/records/' + saved.record.id + '/transcript';
  const input = { expected_version: 1 };
  const result = await f.request(path, input, f.token, 'transcript-record');
  assert.equal(result.status, 200);
  assert.equal(result.body.record.version, 2);
  assert.equal(result.body.record.text, '今天下雨，记得带伞。');
  assert.equal(result.body.record.meta.text_layer, 'derived_transcript');
  assert.equal(result.body.record.meta.transcript.original_asset_id, f.asset.id);
  assert.equal(result.body.record.meta.transcript.provider, 'doubao');
  assert.deepEqual((await f.request(path, input, f.token, 'transcript-record')).body, result.body);
  assert.equal(calls, 1);
  assert.equal((await f.request(path, input, f.token, 'stale-transcript')).status, 409);
  assert.equal(calls, 1, 'A stale version cannot trigger recognition');
  const original = await f.request('/records/' + saved.record.id, null, f.token);
  assert.equal(original.body.versions[0].text, '');
  const caption = await f.request('/records', { kind: 'audio', text: 'Original typed caption', assets: [f.asset] }, f.token, 'caption');
  assert.equal((await f.request('/records/' + caption.body.record.id + '/transcript', input, f.token, 'caption-transcript')).status, 409);
  assert.equal(calls, 1);
});

test('only one recognition runs at a time and provider failure releases capacity without changing the original', { timeout: 3000 }, async t => {
  let finish;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { finish = resolve; });
  t.after(() => finish());
  let calls = 0;
  const f = await fixture(t, async () => { calls++; entered(); await gate; return new Response('', { status: 503 }); });
  const input = { asset_id: f.asset.id };
  const first = f.request('/voice/transcribe', input, f.token, 'first');
  await Promise.race([started, first.then(() => { throw new Error('Recognition never started'); })]);
  const busy = await f.request('/voice/transcribe', input, f.token, 'second');
  assert.equal(busy.status, 429);
  assert.equal(busy.body.error.retryable, true);
  finish();
  assert.equal((await first).status, 502);
  assert.equal((await f.request('/voice/transcribe', input, f.token, 'retry')).status, 502);
  assert.equal(calls, 2);
  assert.equal(f.app.store.asset(f.app.store.authenticate(f.token).user_id, f.asset.id).sha256, f.asset.sha256);
});
