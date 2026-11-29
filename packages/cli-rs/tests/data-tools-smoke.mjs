import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';

const exec = promisify(execFile);
const hash = input => createHash('sha256').update(input).digest('hex');
const markup = '<p>Synthetic import sentinel &amp; #测试/项\r\nsecond<!--ignored--> line</p><script>"<p>inert script text</p>"</script>';
const binary = resolve(process.argv[2]);
const directory = await realpath(await mkdtemp(join(tmpdir(), 'tormie-native-data-')));
let providerCalls = 0;
let loseImportResponse = true;
let corruptDownload = false;
const importKeys = [];
const app = createApplication({
  config: configuration({
    TORMIE_DATA_DIR: join(directory, 'service'), DEEPSEEK_API_KEY: 'synthetic-key',
    DEEPSEEK_BASE_URL: 'https://synthetic-provider.invalid',
  }),
  fetchImpl: async (url, request) => {
    assert.match(String(url), /^https:\/\/synthetic-provider\.invalid\//);
    assert.match(request.body, /Reply with a brief acknowledgement of this synthetic harness test/);
    assert.doesNotMatch(request.body, /Synthetic import sentinel/);
    providerCalls++;
    return Response.json({ choices: [{ message: { content: 'Synthetic acknowledgment.' }, finish_reason: 'stop' }] });
  },
});
const service = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/api/v1/records/import') {
    importKeys.push(request.headers['idempotency-key']);
    if (loseImportResponse) {
      loseImportResponse = false;
      const end = response.end;
      response.end = function (...args) {
        response.destroy();
        return end.apply(this, args);
      };
    }
  }
  if (corruptDownload && /^\/api\/v1\/assets\/[a-f0-9-]+$/i.test(request.url)) {
    response.end('Synthetic corrupt asset');
    return;
  }
  app.handle(request, response);
});
try {
  await new Promise((ready, reject) => service.once('error', reject).listen(0, '127.0.0.1', ready));
  const user = app.store.createUser('synthetic-data@example.invalid', 'fixture-password');
  const peer = app.store.createUser('synthetic-data-peer@example.invalid', 'fixture-password');
  const writer = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read', 'records:write', 'messages:read', 'messages:write', 'agent:run'] });
  const reader = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read', 'messages:read'] });
  const session = app.store.issueSession(user.id);
  const origin = `http://127.0.0.1:${service.address().port}`;
  const env = {
    PATH: '/nonexistent', TORMIE_API_URL: origin, TORMIE_TOKEN: writer.token,
    TORMIE_EXPECTED_USER_ID: user.id,
  };
  const run = async (args, options = {}) => {
    const { stdout, stderr } = await exec(binary, args, { cwd: directory, timeout: 20_000, env: { ...env, ...options } });
    assert.equal(stderr, '');
    assert.doesNotMatch(stdout, /Synthetic import sentinel/);
    return JSON.parse(stdout);
  };
  const input = join(directory, 'synthetic.zip');
  await exec('python3', ['-c', `
import sys, zipfile
memo='<div class="memo" data-id="synthetic-id"><div class="time">2026-09-03 18:42:33</div><div class="content">'+sys.argv[3]+'</div><div class="files"><img src="files/%E5%9B%BE.png"><img src="files/%E5%9B%BE.png"></div></div>'
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('synthetic/export.html','<!DOCTYPE html><html><body><select id="tags"><option value="测试/项">tag</option></select>'+memo+memo+'</body></html>')
 z.writestr('synthetic/files/图.png',b'synthetic-image')
with zipfile.ZipFile(sys.argv[2],'w') as z:
 z.writestr('%252e%252e/private-sentinel', b'ignored')
 z.writestr('export.html', memo)
`, input, join(directory, 'unsafe.zip'), markup]);
  const args = ['import', 'flomo', '--input', input, '--batch-size', '1'];
  const dryRun = await run(args, { TORMIE_API_URL: '', TORMIE_TOKEN: '', TORMIE_EXPECTED_USER_ID: '' });
  assert.equal(dryRun.dryRun, true);
  assert.equal(dryRun.inventory.archiveSha256, hash(await readFile(input)));
  assert.equal(dryRun.inventory.records, 2);
  assert.equal(dryRun.inventory.duplicateRecords, 1);
  assert.equal(dryRun.inventory.mediaReferences, 2);
  assert.equal(dryRun.inventory.uniqueTags, 1);
  await assert.rejects(run(['import', 'flomo', '--input', join(directory, 'unsafe.zip')]), error => JSON.parse(error.stderr).error.code === 'flomo_validation_failed' && !error.stderr.includes('private-sentinel'));
  await assert.rejects(run([...args, '--apply'], { TORMIE_TOKEN: reader.token }), error => JSON.parse(error.stderr).error.code === 'scope_denied');
  await assert.rejects(run([...args, '--apply'], { TORMIE_EXPECTED_USER_ID: peer.id }), error => JSON.parse(error.stderr).error.code === 'user_context_mismatch');
  const imported = await run([...args, '--apply']);
  assert.equal(imported.imported, 2);
  assert.equal(imported.uploadedMedia, 1);
  assert.equal(importKeys[0], importKeys[1]);
  const repeated = await run([...args, '--apply']);
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.duplicates, 2);
  assert.notEqual(importKeys[0], importKeys[3]);
  assert.equal(providerCalls, 0);

  const orphan = await fetch(`${origin}/api/v1/assets`, {
    method: 'POST', headers: { Authorization: `Bearer ${writer.token}`, 'X-Filename': 'orphan.pdf', 'Content-Type': 'application/pdf' }, body: 'synthetic-unattached',
  }).then(response => response.json());
  const output = join(directory, '.private', 'archive');
  const report = await run(['export', '--output', output], { TORMIE_TOKEN: reader.token });
  assert.equal(report.records, 2);
  assert.equal(report.versions, 2);
  assert.equal(report.assets, 2);
  assert.equal(report.unattached_assets, 1);
  assert.equal(report.realm, origin);
  const { exported: _, output: recordedOutput, ...reportedManifest } = report;
  assert.equal(recordedOutput, output);
  assert.deepEqual(JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')), reportedManifest);
  assert.equal((await stat(output)).mode & 0o777, 0o700);
  const recordsFile = join(output, 'records.jsonl');
  assert.equal((await stat(recordsFile)).mode & 0o777, 0o600);
  const rows = (await readFile(recordsFile, 'utf8')).trim().split('\n').map(JSON.parse);
  const ordinals = [];
  for (const { record, versions } of rows) {
    assert.equal(record.text, 'Synthetic import sentinel & #测试/项\r\nsecond line');
    assert.equal(record.meta.original_html, markup);
    assert.equal(record.meta.source_hash, hash(JSON.stringify({
      html: markup, media: [hash('synthetic-image')], timestamp: '2026-09-03 18:42:33',
    })));
    assert.equal(record.captured_at, '2026-09-03T10:42:33.000Z');
    assert.equal(record.meta.source_id, `flomo:${hash('synthetic-id')}:${record.meta.duplicate_ordinal}`);
    assert.equal(record.assets[0].filename, '图.png');
    assert.equal(await readFile(join(output, 'assets', record.assets[0].id), 'utf8'), 'synthetic-image');
    assert.equal(versions[0].text, record.text);
    ordinals.push(record.meta.duplicate_ordinal);
  }
  assert.deepEqual(ordinals.sort(), [1, 2]);
  assert.equal(await readFile(join(output, 'assets', orphan.asset.id), 'utf8'), 'synthetic-unattached');
  assert.equal((await run(['import', '--input', output])).notes, 2);
  await assert.rejects(run(['export', '--output', output]), error => JSON.parse(error.stderr).error.code === 'export_output_unavailable');
  await symlink(join(directory, '.private'), join(directory, 'linked'));
  await assert.rejects(run(['export', '--output', join(directory, 'linked', '.private', 'archive')]), error => JSON.parse(error.stderr).error.code === 'export_output_unavailable');
  corruptDownload = true;
  const corruptOutput = join(directory, '.private', 'corrupt');
  await assert.rejects(run(['export', '--output', corruptOutput]), error => JSON.parse(error.stderr).error.code === 'export_media_verification_failed');
  await assert.rejects(stat(join(corruptOutput, 'manifest.json')), { code: 'ENOENT' });
  corruptDownload = false;

  const notesBundle = join(directory, '.private', 'notes');
  const notesReader = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'] });
  const notesExport = await run(['export', '--notes', '--output', notesBundle], { TORMIE_TOKEN: notesReader.token });
  assert.equal(notesExport.records, 2);
  assert.equal(notesExport.assets, 1);
  assert.equal(notesExport.media_included, true);
  await assert.rejects(stat(join(notesBundle, 'conversations.json')), { code: 'ENOENT' });
  const transfer = ['import', '--input', notesBundle];
  assert.deepEqual(await run(transfer, { TORMIE_API_URL: '', TORMIE_TOKEN: '', TORMIE_EXPECTED_USER_ID: '' }), {
    dry_run: true, notes: 2, originals: 1, skipped_without_original: 0, text_only: false,
  });
  const peerGrant = app.store.issueSession(peer.id, { kind: 'api', scopes: ['records:read', 'records:write'] });
  const peerEnv = { TORMIE_TOKEN: peerGrant.token, TORMIE_EXPECTED_USER_ID: peer.id };
  const transferResult = await run([...transfer, '--apply'], peerEnv);
  assert.equal(transferResult.imported, 2);
  assert.equal(transferResult.originals_uploaded, 1);
  for (const copy of app.store.listRecords(peer.id).records) {
    assert.equal(copy.text, rows[0].record.text);
    assert.deepEqual(copy.tags, rows[0].record.tags);
    assert.equal(copy.assets[0].sha256, rows[0].record.assets[0].sha256);
    assert.equal(copy.assets[0].filename, '图.png');
    assert.equal(copy.assets[0].user_id, peer.id);
  }
  assert.equal((await run([...transfer, '--apply'], peerEnv)).already_present, 2);
  assert.equal(app.store.listRecords(peer.id).total, 2);
  await writeFile(join(notesBundle, 'assets', rows[0].record.assets[0].id), 'invalid');
  await assert.rejects(run([...transfer, '--apply'], peerEnv), error => JSON.parse(error.stderr).error.code === 'invalid_arguments');
  assert.equal(app.store.listRecords(peer.id).total, 2);
  assert.equal(providerCalls, 0);

  const harness = await run(['harness'], { TORMIE_TOKEN: reader.token });
  assert.equal(harness.synthetic, false);
  assert.equal(harness.providerCompletionVerified, false);
  await assert.rejects(run(['harness', '--agent']), error => JSON.parse(error.stderr).error.code === 'invalid_arguments');
  const harnessWrite = await run(['harness', '--write']);
  assert.ok(harnessWrite.checks.includes('synthetic_conversation_message_persistence'));
  assert.equal(providerCalls, 0);
  const privacyHeaders = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'synthetic-privacy-test' };
  const privacy = await fetch(`${origin}/api/v1/privacy`, { headers: privacyHeaders }).then(response => response.json());
  const consent = await fetch(`${origin}/api/v1/privacy`, {
    method: 'PUT', headers: privacyHeaders,
    body: JSON.stringify({ ai_processing: true, voice_transcription: false, disclosure_version: privacy.disclosure.version }),
  });
  assert.equal(consent.status, 200);
  const agent = await run(['harness', '--write', '--agent']);
  assert.ok(agent.runId && agent.checks.includes('synthetic_agent_dispatch'));
  assert.equal(agent.providerCompletionVerified, false);
  for (let i = 0; i < 80 && providerCalls === 0; i++) await new Promise(done => setTimeout(done, 25));
  assert.equal(providerCalls, 1);
  console.log('Native flomo import, verified private export and synthetic harness passed.');
} finally {
  service.closeAllConnections();
  await new Promise(done => service.close(done));
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
