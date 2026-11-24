import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureMedia } from '../../apps/web/capture-media.mjs';
import { WorkspaceDrafts } from '../../apps/web/workspace-drafts.mjs';

const account = { origin: 'https://synthetic.example.test', userId: '10000000-0000-4000-8000-000000000001', generation: 1, workspaceKey: 'synthetic-workspace' };

function fixture(t, options = {}) {
  let identity = { ...account };
  const values = new Map(), requests = [], errors = [], changes = [];
  const adapter = {
    async read(key) { return structuredClone(values.get(key) ?? null); },
    async save(key, value) { values.set(key, structuredClone(value)); },
    async remove(key) { values.delete(key); },
  };
  const drafts = new WorkspaceDrafts({ getIdentity: () => identity, adapter });
  const capture = createCaptureMedia({ drafts, getIdentity: () => identity,
    onChange: items => changes.push(items), onError: error => errors.push(error),
    request: async (path, input) => { requests.push({ path, input }); return { asset: { id: '20000000-0000-4000-8000-000000000001' } }; }, ...options });
  t.after(() => capture.dispose());
  return { capture, drafts, adapter, values, requests, errors, changes, setIdentity: next => { identity = next; } };
}

function transferEvent(type, files = [], { text = '', items, types = [] } = {}) {
  const event = new Event(type, { cancelable: true });
  const data = { files, items: items || files.map(file => ({ kind: 'file', type: file.type, getAsFile: () => file })), types,
    getData: name => name === 'text/plain' ? text : '', dropEffect: 'none' };
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data });
  return event;
}

test('selection exposes an original preview before copying its bytes or committing a draft', async t => {
  const { capture, drafts, requests } = fixture(t);
  let release;
  class SlowOriginal extends File { arrayBuffer() { return new Promise(resolve => { release = resolve; }); } }
  const selected = capture.selectFiles([new SlowOriginal(['abc'], 'Synthetic screenshot.png', { type: 'image/png' })]);
  const preview = capture.attachments()[0];
  assert.ok(preview, 'an image must appear while its byte copy is still pending');
  assert.equal(preview.filename, 'Synthetic screenshot.png');
  assert.equal(preview.mime, 'image/png');
  assert.equal(preview.durable, false);
  assert.equal(await preview.blob.text(), 'abc');
  assert.equal(requests.length, 0);
  release(new TextEncoder().encode('abc').buffer);
  await selected;
  const saved = (await drafts.read('capture-media')).attachments[0];
  assert.equal(saved.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await saved.blob.text(), 'abc');
  assert.equal(capture.attachments()[0].durable, true);
});

test('pasted image keeps exact bytes locally and needs no separate upload action', async t => {
  const { capture, drafts, requests } = fixture(t);
  const event = transferEvent('paste', [new File(['abc'], 'Synthetic clipboard.png', { type: 'image/png' })]);
  assert.equal(capture.handlePaste(event), true);
  assert.equal(event.defaultPrevented, true);
  assert.equal(capture.attachments()[0].filename, 'Synthetic clipboard.png');
  await capture.settle();
  const original = (await drafts.read('capture-media')).attachments[0];
  assert.equal(original.mime, 'image/png');
  assert.equal(await original.blob.text(), 'abc');
  assert.equal(requests.length, 0, 'paste grants no sending, ASR or model authority');
});

test('clipboard item fallback admits a file once and preserves ordinary and mixed text paste', async t => {
  const { capture } = fixture(t);
  const file = new File(['abc'], 'Synthetic fallback.png', { type: 'image/png' });
  const item = { kind: 'file', type: 'image/png', getAsFile: () => file };
  const event = transferEvent('paste', [], { items: [item], text: 'Original caption' });
  assert.equal(capture.handlePaste(event), true);
  assert.equal(capture.handlePaste(event), false, 'nested composer bindings cannot duplicate a single paste');
  assert.equal(event.defaultPrevented, false, 'the browser must retain the original text paste');
  const plain = transferEvent('paste', [], { text: '中文、email@example.test and code' });
  assert.equal(capture.handlePaste(plain), false);
  assert.equal(plain.defaultPrevented, false);
  await capture.settle();
  assert.equal(capture.attachments().length, 1);
});

test('drop admits files in order while text and HTML URL drops stay native', async t => {
  const { capture, requests } = fixture(t);
  const drag = transferEvent('dragover', [], { types: ['Files'] });
  assert.equal(capture.handleDragOver(drag), true);
  assert.equal(drag.defaultPrevented, true);
  assert.equal(drag.dataTransfer.dropEffect, 'copy');
  const drop = transferEvent('drop', [new File(['abc'], 'Synthetic one.png', { type: 'image/png' }), new File(['def'], 'Synthetic two.jpg', { type: 'image/jpeg' })]);
  assert.equal(capture.handleDrop(drop), true);
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(capture.attachments().map(item => item.filename), ['Synthetic one.png', 'Synthetic two.jpg']);
  const text = transferEvent('drop', [], { text: 'https://synthetic.example.test/image.png', types: ['text/html', 'text/plain'] });
  assert.equal(capture.handleDrop(text), false);
  assert.equal(text.defaultPrevented, false);
  await capture.settle();
  assert.equal(requests.length, 0);
});

test('bound composer preserves active IME composition and releases transfer listeners', async t => {
  const { capture } = fixture(t);
  const composer = new EventTarget(), unbind = capture.bindInput(composer);
  const image = () => transferEvent('paste', [new File(['abc'], 'Synthetic IME.png', { type: 'image/png' })]);
  composer.dispatchEvent(new Event('compositionstart'));
  const composing = image(); composer.dispatchEvent(composing);
  assert.equal(composing.defaultPrevented, false);
  assert.equal(capture.attachments().length, 0);
  composer.dispatchEvent(new Event('compositionend'));
  composer.dispatchEvent(image()); await capture.settle();
  assert.equal(capture.attachments().length, 1);
  unbind(); unbind(); const detached = image(); composer.dispatchEvent(detached);
  assert.equal(detached.defaultPrevented, false);
  const detachedDrop = transferEvent('drop', [new File(['def'], 'Synthetic detached.png', { type: 'image/png' })]);
  composer.dispatchEvent(detachedDrop); assert.equal(detachedDrop.defaultPrevented, false);
  assert.equal(capture.attachments().length, 1);
});

test('removing an immediately visible image cannot resurrect it after the byte copy resolves', async t => {
  const { capture, drafts, requests } = fixture(t);
  let release;
  class SlowOriginal extends File { arrayBuffer() { return new Promise(resolve => { release = resolve; }); } }
  const pending = capture.selectFiles([new SlowOriginal(['abc'], 'Synthetic removed.png', { type: 'image/png' })]);
  assert.equal(capture.attachments().length, 1);
  await capture.remove(capture.attachments()[0].id);
  release(new TextEncoder().encode('abc').buffer); await pending;
  assert.equal(capture.attachments().length, 0);
  assert.equal((await drafts.read('capture-media')).attachments.length, 0);
  assert.equal(requests.length, 0);
});

test('simultaneous pastes enforce the total attachment limit before byte copies finish', async t => {
  const { capture, errors } = fixture(t);
  const pending = capture.selectFiles(Array.from({ length: 20 }, (_, i) => new File(['abc'], `Synthetic ${i}.png`, { type: 'image/png' })));
  capture.handlePaste(transferEvent('paste', [new File(['extra'], 'Synthetic excess.png', { type: 'image/png' })]));
  await pending; await capture.settle();
  assert.equal(capture.attachments().length, 20);
  assert.ok(errors.some(error => error.code === 'capture_limit'));
});

test('explicit upload retries keep the selected original, hash, filename and account authority', async t => {
  const attempts = []; let loseAcknowledgement = true;
  const { capture } = fixture(t, { request: async (path, input) => {
    attempts.push({ path, ...input, bytes: [...new Uint8Array(await input.body.arrayBuffer())] });
    if (loseAcknowledgement) throw new Error('Synthetic acknowledgement loss');
    return { asset: { id: '20000000-0000-4000-8000-000000000001', filename: 'Synthetic retry.png', mime_type: 'image/png', size_bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' } };
  } });
  capture.handlePaste(transferEvent('paste', [new File(['abc'], 'Synthetic retry.png', { type: 'image/png' })]));
  await capture.settle(); assert.equal(attempts.length, 0);
  const original = capture.attachments()[0];
  await capture.upload(original.id); loseAcknowledgement = false; await capture.upload(original.id);
  assert.equal(attempts.length, 2);
  for (const attempt of attempts) {
    assert.equal(attempt.path, '/assets');
    assert.equal(attempt.idempotencyKey, original.key);
    assert.equal(attempt.expectedUserID, account.userId);
    assert.equal(attempt.expectedOrigin, account.origin);
    assert.equal(attempt.expectedGeneration, account.generation);
    assert.deepEqual(attempt.bytes, [97, 98, 99]);
    assert.deepEqual(attempt.headers, { 'Content-Type': 'image/png', 'X-Filename': 'Synthetic%20retry.png', 'X-Content-SHA256': 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
  }
});

test('failed durable storage retains the preview and blocks explicit remote work', async t => {
  const { capture, adapter, errors, requests } = fixture(t);
  t.mock.method(adapter, 'save', async () => { throw new Error('Synthetic device storage failure'); });
  capture.handleDrop(transferEvent('drop', [new File(['abc'], 'Synthetic unsaved.png', { type: 'image/png' })]));
  await assert.rejects(capture.settle(), { code: 'draft_storage' });
  await capture.upload(capture.attachments()[0].id);
  assert.equal(requests.length, 0);
  assert.equal(await capture.attachments()[0].blob.text(), 'abc');
  assert.equal(capture.attachments()[0].durable, false);
  assert.ok(errors.some(error => error.code === 'draft_storage'));
});

test('account switch rejects a pending upload result and recovers the original only for its owner', async t => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { capture, setIdentity } = fixture(t, { request: async () => { entered(); await new Promise(resolve => { release = resolve; }); return { asset: { id: '20000000-0000-4000-8000-000000000001' } }; } });
  await capture.selectFiles([new File(['abc'], 'Synthetic owner.png', { type: 'image/png' })]);
  const pending = capture.upload(capture.attachments()[0].id); await started;
  setIdentity({ ...account, userId: '10000000-0000-4000-8000-000000000002' });
  release(); assert.equal(await pending, null); assert.equal(capture.attachments().length, 0);
  await capture.restore(); assert.equal(capture.attachments().length, 0);
  setIdentity({ ...account }); await capture.restore();
  assert.equal(await capture.attachments()[0].blob.text(), 'abc');
  assert.equal(capture.attachments()[0].asset, null);
});

test('merging a delayed local restore keeps originals pasted while recovery was pending', async t => {
  const { capture, adapter, drafts } = fixture(t);
  await capture.selectFiles([new File(['abc'], 'Synthetic recovered.png', { type: 'image/png' })]);
  const read = adapter.read; let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  t.mock.method(adapter, 'read', async key => { const previous = await read(key); entered(); await new Promise(resolve => { release = resolve; }); return previous; });
  const restoring = capture.restore({ merge: true }); await started;
  capture.handlePaste(transferEvent('paste', [new File(['def'], 'Synthetic newer.png', { type: 'image/png' })]));
  await capture.settle(); release(); await restoring;
  assert.deepEqual(capture.attachments().map(item => item.filename), ['Synthetic recovered.png', 'Synthetic newer.png']);
  t.mock.restoreAll();
  assert.deepEqual((await drafts.read('capture-media')).attachments.map(item => item.filename), ['Synthetic recovered.png', 'Synthetic newer.png']);
});

test('a trusted Mac paste of a WeChat path keeps the image local and suppresses the path', async t => {
  const path = '/Users/synthetic/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/synthetic/temp/RWTemp/test image.png';
  let finishRead, reads = 0;
  const { capture, requests, drafts, errors } = fixture(t, {
    readPastedImage(reference) {
      assert.equal(reference, path);
      reads++;
      return new Promise(resolve => { finishRead = resolve; });
    },
  });
  const synthetic = transferEvent('paste', [], { text: path });
  assert.equal(capture.handlePaste(synthetic), false);
  assert.equal(reads, 0);
  const paste = transferEvent('paste', [], { text: path });
  Object.defineProperty(paste, 'isTrusted', { value: true });
  assert.equal(capture.handlePaste(paste), true);
  assert.equal(paste.defaultPrevented, true);
  assert.equal(capture.handlePaste(paste), false);
  assert.equal(reads, 1);
  const pending = capture.settle();
  finishRead(new File(['original image bytes'], 'test image.png', { type: 'image/png' }));
  await pending;
  assert.equal(await (await drafts.read('capture-media')).attachments[0].blob.text(), 'original image bytes');
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test('a WeChat paste prefers native original bytes over an empty WebKit file', async t => {
  let reads = 0;
  const { capture, requests, errors } = fixture(t, {
    async readPastedImage() {
      reads++;
      return new File(['native image bytes'], 'image.jpg', { type: 'image/jpeg' });
    },
  });
  const text = '/Users/synthetic/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/synthetic/temp/RWTemp/image.jpg';
  const paste = transferEvent('paste', [new File([], 'image.jpg', { type: 'image/jpeg' })], { text });
  Object.defineProperty(paste, 'isTrusted', { value: true });
  assert.equal(capture.handlePaste(paste), true);
  await capture.settle();
  assert.equal(paste.defaultPrevented, true);
  assert.equal(reads, 1);
  assert.equal(await capture.attachments()[0].blob.text(), 'native image bytes');
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});
