import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';

const exec = promisify(execFile);
const binary = resolve(process.argv[2]);
const directory = await mkdtemp(join(tmpdir(), 'tormie-native-service-'));
const app = createApplication({
  config: configuration({ TORMIE_DATA_DIR: directory }),
  fetchImpl: async () => { throw new Error('Synthetic verification must not call a provider.'); },
});
const service = createServer(app.handle);
try {
  await new Promise((ready, reject) => service.once('error', reject).listen(0, '127.0.0.1', ready));
  const owner = app.store.createUser('synthetic-native@example.invalid', 'fixture-password');
  const other = app.store.createUser('synthetic-other@example.invalid', 'fixture-password');
  const origin = `http://127.0.0.1:${service.address().port}`;
  const writer = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:write', 'records:read'] });
  const reader = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:read'] });
  const run = async (args, token = writer.token, expected = owner.id) => {
    const output = await exec(binary, args, {
      env: { TORMIE_API_URL: origin, TORMIE_TOKEN: token, TORMIE_EXPECTED_USER_ID: expected },
    });
    return JSON.parse(output.stdout);
  };
  const original = '  Synthetic  note.\n\n    Indentation.\n';
  const create = [
    'notes', 'create', '--text', original, '--tags', 'Field Note,Synthetic',
    '--captured-at', '2026-11-27T18:00:00+08:00', '--timezone', 'Asia/Shanghai',
    '--city', 'Shanghai', '--district', 'Xuhui', '--idempotency-key', 'synthetic:native:001',
  ];
  await assert.rejects(run(create, reader.token), error => JSON.parse(error.stderr).error.code === 'scope_denied');
  await assert.rejects(run(create, writer.token, other.id), error => JSON.parse(error.stderr).error.code === 'user_context_mismatch');
  assert.equal((await run(['notes', 'list'])).total, 0);
  const first = await run(create);
  const replay = await run(create);
  assert.equal(first.record.id, replay.record.id);
  assert.equal(first.feedback.status, 'not_requested');
  const saved = await run(['notes', 'read', '--id', first.record.id]);
  assert.equal(saved.record.text, original);
  assert.equal(saved.versions[0].text, original);
  assert.equal(saved.record.captured_at, '2026-11-27T10:00:00.000Z');
  assert.notEqual(saved.record.created_at, saved.record.captured_at);
  assert.deepEqual(saved.record.meta.capture_context.place, { city: 'Shanghai', district: 'Xuhui' });
  assert.equal((await run(['notes', 'list'])).total, 1);
  const batchFile = join(directory, 'synthetic-batch.jsonl');
  await writeFile(batchFile, [
    JSON.stringify({ text: 'First synthetic batch original' }), '',
    JSON.stringify({ text: 'Second synthetic batch original', city: 'Shanghai' }),
  ].join('\n'));
  const batchArgs = ['notes', 'import', '--input', batchFile];
  const preview = await run(batchArgs, reader.token);
  assert.deepEqual(preview.lines, [1, 3]);
  const apply = [...batchArgs, '--apply', '--idempotency-key', 'synthetic:batch:001'];
  const batch = await run(apply);
  assert.equal(batch.saved.length, 2);
  assert.deepEqual(batch, await run(apply));
  assert.equal((await run(['notes', 'list'])).total, 3);
  const blankOptions = await run([
    'notes', 'create', '--text', 'Synthetic note with optional values left blank',
    '--tags', '', '--captured-at', ' ', '--timezone', '', '--city', ' ',
    '--idempotency-key', 'synthetic:native:blank-options',
  ]);
  assert.deepEqual(blankOptions.record.tags, []);
  assert.equal(blankOptions.record.meta.capture_context, undefined);
  console.log('Native CLI synthetic service round trip passed: write scope, workspace pin, original, metadata and single/batch replay.');
} finally {
  service.closeAllConnections();
  await new Promise(resolveClose => service.close(resolveClose));
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
