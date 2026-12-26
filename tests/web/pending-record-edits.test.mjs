import assert from 'node:assert/strict';
import test from 'node:test';
import { createPendingRecordEdits } from '../../apps/web/pending-record-edits.mjs';

const user = '11111111-1111-4111-8111-111111111111';
const otherUser = '33333333-3333-4333-8333-333333333333';
const owner = { origin: 'https://notes.example.test', userId: user, generation: 1 };
const recordID = '22222222-2222-4222-8222-222222222222';
const KEY = 'record-pending-edits-v1';

function memoryDrafts() {
  const data = new Map();
  return {
    data,
    async read(key) { return data.has(key) ? structuredClone(data.get(key)) : null; },
    async save(key, value) { data.set(key, structuredClone(value)); return value; },
  };
}

function server({ offline = () => false, conflict = () => false } = {}) {
  let version = 1, text = 'Original';
  const calls = [];
  return {
    calls,
    get version() { return version; },
    get text() { return text; },
    async request(path, options) {
      calls.push({ path, ...options });
      if (offline()) throw Object.assign(new Error('Synthetic connection unavailable'), { status: 503 });
      if (conflict()) throw Object.assign(new Error('This original has a newer version. Review it before saving.'), { status: 409, code: 'version_conflict' });
      if (options.body.expected_version !== version) throw Object.assign(new Error('This original has a newer version.'), { status: 409, code: 'version_conflict' });
      version++; text = options.body.text;
      return { record: { id: path.split('/').pop(), version, text, assets: [] } };
    },
  };
}

test('repeated offline edits replace one pending draft and sync the latest text once', async t => {
  const drafts = memoryDrafts();
  let online = false;
  const remote = server({ offline: () => !online });
  const events = [];
  const manager = createPendingRecordEdits({ drafts, request: remote.request, getIdentity: () => owner, onChange: event => events.push(event) });
  t.after(() => manager.dispose());
  await manager.hydrate();
  const record = { id: recordID, version: 1, text: 'Original', assets: [] };
  const first = await manager.saveLocalEdit(recordID, { text: 'Offline one', expectedVersion: 1, receipt: 'receipt-one', record });
  assert.equal(first.queued, true);
  assert.equal(first.record.id, recordID);
  assert.equal(first.record.pendingEdit.text, 'Offline one');
  assert.equal(manager.pendingEdit(recordID).text, 'Offline one');
  const second = await manager.saveLocalEdit(recordID, { text: 'Offline two', expectedVersion: 1, receipt: 'receipt-two', record });
  assert.equal(second.queued, true);
  assert.equal(second.record.pendingEdit.text, 'Offline two');
  assert.equal(manager.pendingEdit(recordID).text, 'Offline two');
  assert.equal(remote.calls.length, 2);
  assert.equal(drafts.data.get(KEY).edits[recordID].text, 'Offline two');
  manager.dispose();

  // A reload keeps the durable pending text and syncs only the latest draft.
  const reloaded = createPendingRecordEdits({ drafts, request: remote.request, getIdentity: () => owner, onChange: event => events.push(event) });
  t.after(() => reloaded.dispose());
  await reloaded.hydrate();
  assert.equal(reloaded.pendingEdit(recordID).text, 'Offline two');
  online = true;
  await reloaded.flush({ force: true });
  assert.equal(reloaded.pendingEdit(recordID), undefined);
  assert.equal(remote.version, 2);
  assert.equal(remote.text, 'Offline two');
  assert.equal(remote.calls.at(-1).idempotencyKey, 'receipt-two');
  assert.equal(drafts.data.get(KEY).edits[recordID], undefined);
  assert.ok(events.some(event => event.type === 'synced' && event.id === recordID && event.record.text === 'Offline two'));
});

test('a connected edit saves immediately and clears the pending draft', async t => {
  const drafts = memoryDrafts();
  let online = false;
  const remote = server({ offline: () => !online });
  const manager = createPendingRecordEdits({ drafts, request: remote.request, getIdentity: () => owner });
  t.after(() => manager.dispose());
  await manager.hydrate();
  const record = { id: recordID, version: 1, text: 'Original', assets: [] };
  await manager.saveLocalEdit(recordID, { text: 'Offline draft', expectedVersion: 1, receipt: 'receipt-offline', record });
  assert.equal(manager.pendingEdit(recordID).text, 'Offline draft');
  online = true;
  const saved = await manager.saveLocalEdit(recordID, { text: 'Connected edit', expectedVersion: 1, receipt: 'receipt-online', record });
  assert.equal(saved.queued, false);
  assert.equal(saved.record.version, 2);
  assert.equal(saved.record.text, 'Connected edit');
  assert.equal(manager.pendingEdit(recordID), undefined);
  assert.equal(drafts.data.get(KEY).edits[recordID], undefined);
  assert.equal(remote.version, 2);
});

test('a definitive server conflict keeps the pending text for review and blocks another edit', async t => {
  const drafts = memoryDrafts();
  let online = false, reject = false;
  const remote = server({ offline: () => !online, conflict: () => reject });
  const events = [];
  const manager = createPendingRecordEdits({ drafts, request: remote.request, getIdentity: () => owner, onChange: event => events.push(event) });
  t.after(() => manager.dispose());
  await manager.hydrate();
  const record = { id: recordID, version: 1, text: 'Original', assets: [] };
  await manager.saveLocalEdit(recordID, { text: 'Offline draft', expectedVersion: 1, receipt: 'receipt-conflict', record });
  online = true; reject = true;
  await manager.flush({ force: true });
  const pending = manager.pendingEdit(recordID);
  assert.equal(pending.status, 'conflict');
  assert.equal(pending.text, 'Offline draft');
  assert.match(pending.error, /newer version/i);
  assert.ok(events.some(event => event.type === 'conflict' && event.id === recordID));
  await assert.rejects(
    manager.saveLocalEdit(recordID, { text: 'Another edit', expectedVersion: 1, receipt: 'receipt-next', record }),
    /newer version/i,
  );
  assert.equal(manager.pendingEdit(recordID).text, 'Offline draft');
});

test('attachment, place and account changes do not write another account draft', async t => {
  const drafts = memoryDrafts();
  const remote = server({ offline: () => true });
  const manager = createPendingRecordEdits({ drafts, request: remote.request, getIdentity: () => owner });
  t.after(() => manager.dispose());
  await manager.hydrate();
  const record = { id: recordID, version: 1, text: 'Original', assets: [] };
  await assert.rejects(manager.saveLocalEdit(recordID, { text: 'Attachment', expectedVersion: 1, receipt: 'receipt-file', record, files: [{ key: 'local' }] }));
  await assert.rejects(manager.saveLocalEdit(recordID, { text: 'Removed image', expectedVersion: 1, receipt: 'receipt-remove', record, removed: ['asset-id'] }));
  await assert.rejects(manager.saveLocalEdit(recordID, { text: 'Place', expectedVersion: 1, receipt: 'receipt-place', record, capturePlace: null }));
  assert.equal(manager.pendingEdit(recordID), undefined);
  assert.equal(drafts.data.has(KEY), false);

  // Another account never reads this account's durable pending draft.
  let identity = owner;
  const switching = createPendingRecordEdits({ drafts, request: async () => { throw Object.assign(new Error('offline'), { status: 503 }); }, getIdentity: () => identity });
  t.after(() => switching.dispose());
  await switching.saveLocalEdit(recordID, { text: 'Owner draft', expectedVersion: 1, receipt: 'receipt-owner', record });
  identity = { ...owner, userId: otherUser };
  const second = createPendingRecordEdits({ drafts, request: async () => { throw Object.assign(new Error('offline'), { status: 503 }); }, getIdentity: () => identity });
  t.after(() => second.dispose());
  await second.hydrate();
  assert.equal(second.pendingEdit(recordID), undefined);

  // A changed account during a save is rejected instead of writing a draft.
  let lateIdentity = owner;
  const late = createPendingRecordEdits({ drafts, request: async () => { lateIdentity = { ...owner, userId: otherUser }; throw Object.assign(new Error('offline'), { status: 503 }); }, getIdentity: () => lateIdentity });
  t.after(() => late.dispose());
  await late.hydrate();
  await assert.rejects(late.saveLocalEdit(recordID, { text: 'Late change', expectedVersion: 2, receipt: 'receipt-late', record: { ...record, version: 2 } }));
});
