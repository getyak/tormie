import test from 'node:test';
import assert from 'node:assert/strict';
import { createInlineNoteMedia } from '../../apps/web/inline-note-media.mjs';
import { WorkspaceDrafts } from '../../apps/web/workspace-drafts.mjs';
import { WorkspaceDelivery } from '../../apps/web/workspace-delivery.mjs';

const account = { origin: 'https://synthetic.example.test', userId: '10000000-0000-4000-8000-000000000001', generation: 1, workspaceKey: 'synthetic-inline-workspace' };
function fixture(t, options = {}) {
  let identity = { ...account }, flushes = 0;
  const values = new Map(), requests = [], queued = [], errors = [];
  const adapter = { read: async key => structuredClone(values.get(key) ?? null), save: async (key, value) => { values.set(key, structuredClone(value)); }, remove: async key => { values.delete(key); } };
  const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter });
  const request = async (...args) => { requests.push(args); throw new Error('No implicit remote request'); };
  const durableDelivery = WorkspaceDelivery({ drafts, request, getIdentity: () => identity });
  const delivery = { enqueueRecord: durableDelivery.enqueueRecord, list: durableDelivery.list, flush: async () => { flushes++; }, ...options.delivery };
  const create = () => createInlineNoteMedia({ drafts, delivery, request, getIdentity: () => identity, onQueued: (receipt, item) => { queued.push({ receipt, item }); options.onQueued?.(receipt, item); }, onError: error => errors.push(error) });
  const media = create(); t.after(() => { media.dispose(); durableDelivery.dispose(); });
  return { media, create, drafts, adapter, delivery, durableDelivery, values, requests, queued, errors, flushes: () => flushes, setIdentity: value => { identity = value; } };
}
function paste(media, name = 'Synthetic inline.png', text = 'abc') {
  const composer = new EventTarget(), unbind = media.bindInput(composer);
  const event = new Event('paste', { cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { files: [new File([text], name, { type: 'image/png' })], getData: () => '' } });
  composer.dispatchEvent(event); unbind(); return event;
}

test('inline paste is local until Save, which durably queues exact text and original bytes without AI or ASR', async t => {
  const f = fixture(t);
  paste(f.media);
  assert.equal(f.media.hasMedia(), true); assert.equal(f.media.attachments()[0].filename, 'Synthetic inline.png');
  await f.media.settle(); assert.equal(f.requests.length, 0); assert.equal(f.flushes(), 0);
  const receipt = await f.media.save('  Exact original\n\ncaption  ');
  assert.ok(receipt?.id);
  const [item] = await f.delivery.list();
  assert.equal(item.body.text, '  Exact original\n\ncaption  ');
  assert.equal(item.media.length, 1); assert.equal(await item.media[0].blob.text(), 'abc');
  assert.equal(item.media[0].filename, 'Synthetic inline.png'); assert.equal(item.media[0].mime, 'image/png');
  assert.equal(item.media[0].sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(item.askFeedback, false); assert.equal(item.media[0].transcriptionRequested, false);
  assert.equal(f.media.hasMedia(), false); assert.equal(f.queued.length, 1); assert.equal(f.flushes(), 1); assert.equal(f.requests.length, 0);
});

test('uncertain enqueue after durable commit reuses the same frozen note after helper recreation', async t => {
  const f = fixture(t); let loseAcknowledgement = true;
  const enqueue = f.delivery.enqueueRecord;
  f.delivery.enqueueRecord = async input => { const receipt = await enqueue(input); if (loseAcknowledgement) throw new Error('Synthetic lost enqueue acknowledgement'); return receipt; };
  paste(f.media); await f.media.settle();
  assert.equal(await f.media.save('Synthetic first words'), null);
  const [first] = await f.delivery.list(); assert.ok(first);
  f.media.dispose(); const recovered = f.create(); t.after(() => recovered.dispose());
  await recovered.restore(); loseAcknowledgement = false;
  const receipt = await recovered.save('Synthetic newer words');
  const items = await f.delivery.list(); assert.equal(items.length, 1);
  assert.equal(receipt.id, first.id); assert.equal(receipt.key, first.key);
  assert.equal(f.queued[0].item.body.text, 'Synthetic first words');
  assert.equal(items[0].media[0].key, first.media[0].key); assert.equal(await items[0].media[0].blob.text(), 'abc');
});

test('only the frozen selection is cleared while newer attachments and typing survive enqueue', async t => {
  let currentText = 'Synthetic original caption';
  const f = fixture(t, { onQueued: (_receipt, item) => { if (currentText === item.body.text) currentText = ''; } });
  const enqueue = f.delivery.enqueueRecord; let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  f.delivery.enqueueRecord = async input => { entered(); await new Promise(resolve => { release = resolve; }); return enqueue(input); };
  paste(f.media); await f.media.settle();
  const pending = f.media.save(currentText); await started;
  currentText = 'Synthetic newer typing'; paste(f.media, 'Synthetic newer.png', 'def'); await f.media.settle();
  release(); await pending;
  assert.equal(currentText, 'Synthetic newer typing');
  assert.deepEqual(f.media.attachments().map(item => item.filename), ['Synthetic newer.png']);
  const [item] = await f.delivery.list(); assert.equal(item.body.text, 'Synthetic original caption'); assert.equal(item.media.length, 1);
  assert.equal(await item.media[0].blob.text(), 'abc');
});

test('failed submission checkpoint retains originals and never enters the delivery queue', async t => {
  const f = fixture(t); paste(f.media); await f.media.settle();
  const save = f.adapter.save;
  f.adapter.save = async (key, value) => { if (JSON.parse(key)[3].endsWith('-submission')) throw new Error('Synthetic checkpoint storage unavailable'); return save(key, value); };
  assert.equal(await f.media.save('Synthetic retained caption'), null);
  assert.equal((await f.delivery.list()).length, 0); assert.equal(f.media.hasMedia(), true);
  assert.equal(await f.media.attachments()[0].blob.text(), 'abc'); assert.equal(f.flushes(), 0); assert.equal(f.requests.length, 0);
  await assert.rejects(f.media.prepareClose(), { code: 'draft_storage' });
});

test('inline draft recovery remains account scoped and a stale enqueue cannot clear the new account', async t => {
  const f = fixture(t); paste(f.media); await f.media.settle();
  const enqueue = f.delivery.enqueueRecord; let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  f.delivery.enqueueRecord = async input => { const receipt = await enqueue(input); entered(); await new Promise(resolve => { release = resolve; }); return receipt; };
  const pending = f.media.save('Synthetic owner A'); await started;
  f.setIdentity({ ...account, userId: '10000000-0000-4000-8000-000000000002' });
  assert.equal(f.media.hasMedia(), false); release(); assert.equal(await pending, null);
  assert.equal(f.queued.length, 0); await f.media.restore(); assert.equal(f.media.hasMedia(), false);
  f.setIdentity({ ...account }); await f.media.restore();
  assert.equal(await f.media.attachments()[0].blob.text(), 'abc');
});

test('uncertain attachment cleanup keeps the frozen Save available for an idempotent retry', async t => {
  const f = fixture(t); paste(f.media); await f.media.settle();
  const save = f.adapter.save; let failCleanup = true;
  f.adapter.save = async (key, value) => {
    if (failCleanup && JSON.parse(key)[3] === 'mac-inline-note-media' && !value.attachments.length) throw new Error('Synthetic cleanup storage unavailable');
    return save(key, value);
  };
  assert.equal(await f.media.save('Synthetic already queued words'), null);
  const [queued] = await f.delivery.list(); assert.ok(queued);
  f.media.dispose(); const recovered = f.create(); t.after(() => recovered.dispose());
  await recovered.restore(); failCleanup = false;
  const receipt = await recovered.save('Synthetic newer words');
  assert.equal(receipt.id, queued.id); assert.equal((await f.delivery.list()).length, 1);
  assert.equal(f.queued[0].item.body.text, 'Synthetic already queued words');
});
