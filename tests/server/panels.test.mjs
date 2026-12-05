import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

test('Spaces organize new originals, retain verifiable follow-ups, and isolate owners', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-panels-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic' });
  const calls = [];
  let reply = () => ({ action: 'ignore' });
  const fetchImpl = async (_url, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages[1].content);
    calls.push(input.note);
    const proposal = await reply(input);
    return Response.json({ usage: { completion_tokens: 12 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(proposal) } }] });
  };
  let app = createApplication({ config, fetchImpl, startBackgroundWork: false });
  const server = createServer((request, response) => app.handle(request, response));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const owner = app.store.createUser('tormie-test@example.invalid', 'synthetic-password').id;
  const other = app.store.createUser('tormie-other@example.invalid', 'synthetic-password').id;
  const token = app.store.issueSession(owner).token;
  const peer = app.store.issueSession(other).token;
  const api = app.store.issueSession(owner, { kind: 'api', scopes: ['records:read', 'records:write', 'space:read'] }).token;
  const request = async (path, method = 'GET', body, auth = token, key = randomUUID()) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method, headers: { Authorization: 'Bearer ' + auth, 'Idempotency-Key': key, 'Content-Type': 'application/json', ...(auth === api ? { 'X-Tormie-User-ID': owner } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const setting = enabled => ({ enabled, disclosure_version: app.store.privacy.disclosure().version });
  assert.equal((await request('/panels/settings', 'PUT', setting(true))).status, 403);
  grantSyntheticProcessing(app, owner);
  const manual = await request('/panels', 'POST', { kind: 'bugs', title: 'Bug Inbox' });
  assert.equal(manual.status, 201);
  const path = '/panels/' + manual.data.id;
  assert.equal((await request(path, 'GET', undefined, peer)).status, 404);
  assert.deepEqual((await request('/panels', 'GET', undefined, peer)).data.panels, []);
  assert.equal((await request('/panels', 'GET', undefined, api)).status, 403);
  await request('/records', 'POST', { text: 'Previously saved synthetic note' });
  assert.equal((await request('/panels/settings', 'PUT', setting(true))).data.enabled, true);
  await request('/records/import', 'POST', { records: [{ text: 'Imported synthetic copy', meta: { source: 'flomo' } }] });
  await request('/records', 'POST', { text: 'API automation capture' }, api);
  assert.equal((await request('/panels')).data.pending, 0);

  const bug = { text: 'Synthetic issue: the Save button clips long Chinese titles.' };
  const key = randomUUID();
  const saved = await request('/records', 'POST', bug, token, key);
  assert.equal(saved.status, 201);
  assert.deepEqual((await request('/records', 'POST', bug, token, key)).data, saved.data);
  assert.equal((await request('/panels')).data.pending, 1);
  // Recovery uses the persisted admission and does not sweep old records.
  await app.close();
  app = createApplication({ config, fetchImpl, startBackgroundWork: false });
  reply = ({ boards, note }) => ({ action: 'add', panel_id: boards[0].id, title: 'Save clips long titles', quote: note });
  assert.equal(await app.panels.processNext(), true);
  assert.equal(await app.panels.processNext(), false);
  const item = (await request(path)).data.items[0];
  assert.equal(item.status, 'open');
  assert.equal(item.sources[0].record_id, saved.data.record.id);
  assert.equal(item.sources[0].version, 1);

  const update = 'Synthetic fix built. The clipped Save title is ready for verification.';
  await request('/library/captures', 'POST', { text: update });
  reply = ({ items, note }) => ({ action: 'update', item_id: items[0].id, quote: note, proposed_status: 'verify' });
  await app.panels.processNext();
  let board = (await request(path)).data;
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].status, 'open');
  assert.equal(board.items[0].sources[0].proposed_status, 'verify');
  assert.equal(board.items[0].sources[0].quote, update);
  const change = (status, expected_revision) => request(path + '/items/' + item.id, 'PATCH', { status, expected_revision });
  assert.deepEqual((await change('verify', 1)).data, { status: 'verify', revision: 2 });
  assert.equal((await change('done', 1)).status, 409);
  assert.equal((await change('done', 2)).status, 200);
  assert.equal((await change('open', 3)).status, 200);
  assert.equal((await change('archived', 4)).status, 200);
  assert.equal((await change('open', 5)).status, 200);
  board = (await request(path)).data;
  assert.deepEqual(board.items[0].history.map(entry => entry.status), ['open', 'archived', 'open', 'done', 'verify']);

  const plan = 'Synthetic ongoing project: track the new reading companion launch.';
  await request('/records', 'POST', { text: plan });
  reply = ({ note }) => ({ action: 'create', panel_title: 'Reading Companion', title: 'Plan the launch', quote: note });
  await app.panels.processNext();
  assert.equal((await request('/panels')).data.panels.length, 2);
  const planSpace = (await request('/panels')).data.panels.find(value => value.title === 'Reading Companion');
  const planBoard = (await request('/panels/' + planSpace.id)).data;
  const planSource = planBoard.items[0].sources[0];
  const deletion = await request('/records/' + planSource.record_id, 'DELETE', { expected_version: 1 });
  assert.equal(deletion.status, 200);
  const redacted = (await request('/panels/' + planSpace.id)).data;
  assert.equal(redacted.panel.title, 'Untitled Space');
  assert.deepEqual(redacted.items, []);
  assert.equal((await request('/records/' + planSource.record_id + '/restore', 'POST', { expected_deleted_at: deletion.data.deleted_at })).status, 200);
  assert.equal((await request('/panels/' + planSpace.id)).data.panel.title, 'Reading Companion');
  assert.equal((await request('/records/' + planSource.record_id, 'DELETE', { expected_version: 1 })).status, 200);
  app.store.db.prepare("UPDATE record_trash SET expires_at='2000-01-01T00:00:00.000Z' WHERE record_id=?").run(planSource.record_id);
  app.store.recordTrash.purgeExpired();
  assert.equal(app.store.db.prepare('SELECT title FROM panels WHERE id=?').get(planSpace.id).title, 'Untitled Space');
  assert.equal(app.store.db.prepare('SELECT count(*) count FROM panel_items WHERE panel_id=?').get(planSpace.id).count, 0);
  const bogus = 'Synthetic unrelated sentence.';
  await request('/records', 'POST', { text: bogus });
  reply = () => ({ action: 'create', panel_title: 'Made up', title: 'Made up', quote: 'Absent evidence' });
  await app.panels.processNext();
  assert.equal((await request('/panels')).data.panels.length, 2);
  assert.deepEqual(calls, [bug.text, update, plan, bogus]);

  const report = { title: 'Keyboard covers controls', text: 'Synthetic report entered directly in the Space.' };
  const manualKey = randomUUID();
  const filed = await request(path + '/items', 'POST', report, token, manualKey);
  assert.equal(filed.status, 201);
  assert.deepEqual((await request(path + '/items', 'POST', report, token, manualKey)).data, filed.data);
  board = (await request(path)).data;
  const reported = board.items.find(row => row.id === filed.data.id);
  assert.equal(reported.sources[0].quote, report.text);
  assert.equal((await request('/records/' + reported.sources[0].record_id + '/versions/1')).data.record.text, report.title + '\n\n' + report.text);
  assert.equal((await request('/panels')).data.pending, 0);

  await request('/records', 'POST', { text: 'Synthetic queued before revocation.' });
  app.store.privacy.update(owner, { ai_processing: false, voice_transcription: false });
  assert.equal(await app.panels.processNext(), false);
  assert.equal((await request('/panels')).data.settings.enabled, false);
  assert.equal(calls.length, 4);
  assert.equal((await request('/auth/account', 'DELETE', { confirmation: 'DELETE' })).status, 200);
  for (const table of ['panels', 'panel_items', 'panel_notes', 'panel_status_history', 'panel_jobs', 'panel_settings']) {
    assert.equal(app.store.db.prepare('SELECT count(*) count FROM ' + table + ' WHERE user_id=?').get(owner).count, 0);
  }
});
