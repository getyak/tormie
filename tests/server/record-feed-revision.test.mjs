import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

test('Notes revision acknowledges only the same owned scope and still returns new pages after an edit', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-notes-revision-'));
  const config = configuration({
    TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: 'synthetic-key', DEEPSEEK_BASE_URL: 'https://model.example.invalid'
  });
  let app = createApplication({ config, startBackgroundWork: false });
  const server = createServer((request, response) => app.handle(request, response));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await app.close(); rmSync(directory, { recursive: true, force: true });
  });
  const user = app.store.createUser('notes-feed@example.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('notes-peer@example.invalid', 'synthetic-password').id;
  const token = app.store.issueSession(user).token, peerToken = app.store.issueSession(peer).token;
  const scopedToken = app.store.issueSession(user, { kind: 'api', scopes: ['records:read'] }).token;
  const first = app.store.createRecord(user, { text: '合成审批决定。', tags: ['#Policy/Approval'], captured_at: '2026-11-01T09:00:00Z' }, 'first');
  app.store.createRecord(user, { text: '合成审批例外。', tags: ['#Policy/Approval'], captured_at: '2026-11-02T10:00:00Z' }, 'second');
  app.store.createRecord(peer, { text: '合成审批，另一个账户。', tags: ['#Policy/Approval'] }, 'peer');
  const read = async (query = {}, authorization = token) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/records?' + new URLSearchParams(query),
      { headers: { Authorization: 'Bearer ' + authorization } });
    return { status: response.status, body: await response.json() };
  };
  const scope = { q: '审批', match: 'keywords', tag: '#Policy', sort: 'oldest', limit: '1', captured_from: '2026-11-01T00:00:00Z' };
  const { body: page } = await read(scope);
  assert.equal(page.records[0].id, first.id);
  assert.match(page.notes_revision, /^[a-f0-9]{64}$/);
  const { body: unchanged } = await read({ ...scope, if_revision: page.notes_revision });
  assert.equal(unchanged.unchanged, true);
  assert.equal(unchanged.notes_revision, page.notes_revision);
  assert.equal(unchanged.records, undefined);
  assert.equal(unchanged.tag_scope, '#Policy');
  assert.equal(unchanged.sort_scope, 'oldest');
  assert.equal(unchanged.capture_scope.from, '2026-11-01T00:00:00.000Z');
  app.store.createMessage(user, { text: 'Unrelated synthetic chat message' }, 'message');
  const run = randomUUID();
  app.store.event(user, 'run', run, { id: run, status: 'running', partial_text: 'A synthetic reply in progress' });
  const { body: afterChat } = await read({ ...scope, if_revision: page.notes_revision });
  assert.equal(afterChat.unchanged, true);
  assert.equal(afterChat.records, undefined);

  const { body: continuation } = await read({ ...scope, if_revision: page.notes_revision, cursor: page.next_cursor });
  assert.equal(continuation.records.length, 1);
  assert.equal(continuation.notes_revision, page.notes_revision);
  const { body: anotherScope } = await read({ ...scope, if_revision: page.notes_revision, sort: 'newest' });
  assert.equal(anotherScope.unchanged, undefined);
  assert.notEqual(anotherScope.notes_revision, page.notes_revision);
  const { body: peerPage } = await read({ ...scope, if_revision: page.notes_revision }, peerToken);
  assert.equal(peerPage.unchanged, undefined);
  assert.notEqual(peerPage.notes_revision, page.notes_revision);
  assert.equal((await read({ ...scope, if_revision: page.notes_revision }, scopedToken)).body.notes_revision, undefined);
  assert.equal((await read({ ...scope, include_replies: 'true', if_revision: page.notes_revision })).body.unchanged, undefined);
  assert.equal((await read({ ...scope, if_revision: 'invalid' })).status, 400);
  const disclosure_version = app.store.privacy.disclosure().version;
  app.store.privacy.update(user, { ai_processing: true, voice_transcription: false, disclosure_version });
  app.library.setSettings(user, { enabled: true, disclosure_version });
  app.library.queue(user, first, app.library.organizationConsent(user));
  const { body: queued } = await read({ ...scope, if_revision: page.notes_revision });
  assert.equal(queued.records[0].library_organization.status, 'queued');
  app.library.claim();
  const { body: processing } = await read({ ...scope, if_revision: queued.notes_revision });
  assert.equal(processing.records[0].library_organization.status, 'processing');
  app.library.setSettings(user, { enabled: false });
  const { body: stopped } = await read({ ...scope, if_revision: processing.notes_revision });
  assert.equal(stopped.records[0].library_organization, undefined);
  assert.notEqual(stopped.notes_revision, processing.notes_revision);
  app.store.updateRecord(user, first.id, { expected_version: 1, text: '合成审批决定变更。' }, 'edit');
  const { body: changed } = await read({ ...scope, if_revision: page.notes_revision });
  assert.equal(changed.records[0].version, 2);
  assert.notEqual(changed.notes_revision, page.notes_revision);
  const deleted = app.store.deleteRecord(user, first.id, { expected_version: 2 }, 'trash');
  const { body: afterTrash } = await read({ ...scope, if_revision: changed.notes_revision });
  assert.notEqual(afterTrash.notes_revision, changed.notes_revision);
  assert.equal(afterTrash.records.some(record => record.id === first.id), false);
  app.store.restoreRecord(user, first.id, { expected_deleted_at: deleted.deleted_at }, 'restore');
  const { body: restored } = await read({ ...scope, if_revision: afterTrash.notes_revision });
  assert.equal(restored.records[0].id, first.id);
  assert.notEqual(restored.notes_revision, afterTrash.notes_revision);
  await app.close();
  app = createApplication({ config, startBackgroundWork: false });
  const { body: restarted } = await read({ ...scope, if_revision: changed.notes_revision });
  assert.equal(restarted.records[0].version, 2);
  assert.notEqual(restarted.notes_revision, changed.notes_revision);
});
