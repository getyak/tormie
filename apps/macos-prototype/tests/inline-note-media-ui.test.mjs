import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { fixture } from './helpers/mac-surface.mjs';

const output = process.env.TORMIE_FLOW_AUDIT_OUTPUT;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function mediaRoutes(f) {
  const local = new Map(), shared = new Map(), operations = [], delivered = [];
  let explicitSave = false;
  // WebKit's intercepted request omits Blob postData. Observe that same real
  // Blob before fetch without replacing or converting its outgoing body.
  const observeBinaryRequests = () => {
    const fetch = window.fetch.bind(window); window.syntheticBinaryBodies = new Map();
    window.fetch = async (input, options) => {
      if (options?.body instanceof Blob) window.syntheticBinaryBodies.set(new URL(input, location.href).pathname, [...new Uint8Array(await options.body.arrayBuffer())]);
      return fetch(input, options);
    };
  };
  await f.page.addInitScript(observeBinaryRequests);
  await f.page.evaluate(observeBinaryRequests);
  const binaryBody = async request => request.postDataBuffer() || Buffer.from(await f.page.evaluate(path => window.syntheticBinaryBodies.get(path), new URL(request.url()).pathname));
  await f.page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const method = request.method(), headers = request.headers();
    operations.push({ path, method, headers, explicitSave });
    const localMatch = path.match(/^\/api\/client-drafts\/assets\/([^/]+)$/);
    if (localMatch) {
      const id = localMatch[1];
      if (method === 'PUT') {
        const bytes = await binaryBody(request), type = headers['content-type'];
        local.set(id, { bytes, type });
        return route.fulfill({ json: { id, type, size: bytes.length, sha256: digest(bytes) } });
      }
      if (local.has(id)) return route.fulfill({ body: local.get(id).bytes, contentType: local.get(id).type });
      return route.fulfill({ status: 404, json: { error: 'Synthetic original unavailable.' } });
    }
    if (path === '/api/shared/assets' && method === 'POST') {
      const bytes = await binaryBody(request), id = `20000000-0000-4000-8000-${String(shared.size + 1).padStart(12, '0')}`;
      const asset = { id, filename: decodeURIComponent(headers['x-filename']), mime_type: headers['content-type'], size_bytes: bytes.length, sha256: digest(bytes), url: `/api/v1/assets/${id}` };
      shared.set(id, { bytes, asset });
      return route.fulfill({ json: { asset } });
    }
    if (path === '/api/records/note/queue-edit' && method === 'POST') {
      const edit = request.postDataJSON();
      assert.ok(explicitSave);
      assert.match(edit.receipt, /^[\da-f-]{36}$/i);
      const body = { expected_version: edit.expectedVersion };
      if (edit.files.length) body.append_asset_ids = edit.files.map((file, index) => {
        const original = [...local.values()].find(value => digest(value.bytes) === file.sha256);
        assert.ok(original, 'Mac saved the original before submitting the edit');
        assert.equal(original.bytes.length, file.size);
        const id = `20000000-0000-4000-8000-${String(index+1).padStart(12, '0')}`;
        const asset = { id, filename:file.filename, mime_type:file.type, size_bytes:file.size, sha256:file.sha256, url:`/api/v1/assets/${id}` };
        shared.set(id,{bytes:original.bytes,asset});
        return id;
      });
      if (edit.removed.length) body.remove_image_asset_ids = edit.removed;
      delivered.push({ body, headers });
      const record = f.state.records.find(note => note.id === 'note');
      record.text = edit.text; record.version++;
      record.assets = [
        ...(record.assets || []).filter(asset => !body.remove_image_asset_ids?.includes(asset.id)),
        ...(body.append_asset_ids || []).map(id => shared.get(id).asset)
      ];
      f.state.recordsRevision = 'synthetic-inline-edit-saved';
      return route.fulfill({ json: { record } });
    }
    if (path === '/api/shared/records' && method === 'POST') {
      const body = request.postDataJSON(); delivered.push({ body, headers });
      const record = { ...body, user_id: f.state.account.userId, version: 1, created_at: body.captured_at };
      f.state.records.unshift({ ...record, createdAt: record.created_at, synthetic: true, cloud: true }); f.state.recordsTotal++; f.state.recordsRevision = 'synthetic-inline-saved';
      return route.fulfill({ json: { record } });
    }
    const assetMatch = path.match(/^\/api\/(?:account|shared)\/assets\/([^/]+)$/);
    if (assetMatch && shared.has(assetMatch[1])) {
      const value = shared.get(assetMatch[1]); return route.fulfill({ body: value.bytes, contentType: value.asset.mime_type });
    }
    if (path === '/api/account/sync') return route.fulfill({ json: f.state });
    if (path === '/api/shared/records' && method === 'GET' && f.state.account.capabilities?.desktop_application) return route.fallback();
    if (path.startsWith('/api/shared/')) return route.fulfill({ status: 400, json: { error: 'Unexpected synthetic shared action.' } });
    return route.fallback();
  });
  return { local, shared, operations, delivered, markSave: () => { explicitSave = true; } };
}

async function imageTransfer(page, mode, filename, clipboard = {}, writerName = 'New record') {
  return page.getByRole('textbox', { name: writerName, exact: true }).evaluate(async (writer, { mode, filename, clipboard }) => {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 160;
    const context = canvas.getContext('2d'); context.fillStyle = '#e8eee2'; context.fillRect(0, 0, 320, 160);
    context.fillStyle = '#42533d'; context.font = '20px sans-serif'; context.fillText('Synthetic image', 24, 56);
    context.font = '14px sans-serif'; context.fillText(mode === 'paste' ? 'Clipboard original' : 'Dropped original', 24, 88);
    context.fillStyle = '#93a985'; context.fillRect(24, 112, 88, 8); context.fillRect(122, 112, 54, 8);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const bytes = [...new Uint8Array(await blob.arrayBuffer())];
    const data = new DataTransfer(); data.items.add(new File([blob], filename, { type: 'image/png' }));
    if (clipboard.text) data.setData('text/plain', clipboard.text);
    if (clipboard.html) data.setData('text/html', clipboard.html);
    const event = mode === 'paste' ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true });
    writer.dispatchEvent(event);
    const images = [...document.querySelectorAll('#inline-note-media img')];
    return { bytes, prevented: event.defaultPrevented, immediateCount: images.length, local: images.every(image => image.src.startsWith('blob:')) };
  }, { mode, filename, clipboard });
}

test('Mac Notes keeps pasted photos in one quiet row and previews the unsent original', async t => {
  const f = await fixture(t, webkit, { signedIn: true, native: true, desktop: true });
  const { page, errors } = f, routes = await mediaRoutes(f);
  const writer = page.locator('#captureForm'), media = writer.locator('[data-capture-media]');
  const editor = writer.getByRole('textbox', { name: 'New record', exact: true });
  await editor.focus();
  const metrics = await editor.evaluate(field => {
    // The native composer overrides the page default. Its inline editor
    // shares the writing metrics of the capture surface, not the document.
    const writer = getComputedStyle(field.closest('.capture')), style = getComputedStyle(field);
    const size = parseFloat(writer.getPropertyValue('--writing-size'));
    return { size, leading: size * parseFloat(writer.getPropertyValue('--writing-leading')),
      actualSize: parseFloat(style.fontSize), actualLeading: parseFloat(style.lineHeight) };
  });
  assert.equal(metrics.size, 16, 'native Notes keeps the Mac composer size');
  assert.equal(metrics.actualSize, metrics.size, 'the editor uses the composer type size');
  assert.ok(Math.abs(metrics.actualLeading - metrics.leading) < 0.1, 'native Notes uses the shared line height');
  const initial = (await writer.boundingBox()).height;
  const pasted = await imageTransfer(page, 'paste', 'image.png');
  const preview = media.getByRole('button', { name: 'Preview image.png', exact: true });
  await preview.locator('img').evaluate(image => image.decode());
  await media.locator('.capture-status-sr').getByText('Draft kept on this device · not sent.', { exact: true }).waitFor();
  assert.equal(await media.locator('ul').innerText(), '');
  const growth = (await writer.boundingBox()).height - initial;
  assert.ok(growth > 0 && growth <= 64, 'the tray reuses the spare line below the editor');
  assert.deepEqual([...routes.local.values()][0].bytes, Buffer.from(pasted.bytes));
  if (output) {
    await mkdir(output, { recursive: true });
    await writer.screenshot({ path: join(output, 'mac-notes-photo.png'), animations: 'disabled' });
  }
  await preview.click();
  const dialog = page.getByRole('dialog', { name: 'Preview image.png' });
  await dialog.getByRole('button', { name: 'Download original' }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await editor.fill('Synthetic caption');
  await page.setViewportSize({ width: 390, height: 580 });
  await imageTransfer(page, 'drop', 'Second.png');
  await media.getByRole('button', { name: 'Preview Second.png' }).waitFor();
  if (output) await writer.screenshot({ path: join(output, 'mac-notes-photos-narrow.png'), animations: 'disabled' });
  await media.getByRole('button', { name: 'Remove image.png' }).click();
  assert.equal(await preview.count(), 0);
  assert.equal(await media.locator('img').count(), 1);
  assert.equal(await editor.innerText(), 'Synthetic caption');
  assert.equal(routes.shared.size, 0);
  assert.deepEqual(errors, []);
});

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: mixed rich clipboard keeps caption formatting and one original without fetching its duplicate image URL`, async t => {
    const f = await fixture(t, engine, { signedIn: true, timeout: 15000 }), routes = await mediaRoutes(f), fetched = [];
    await f.page.route('https://clipboard-image.example.invalid/**', async route => { fetched.push(route.request().url()); await route.abort(); });
    await f.page.waitForLoadState('networkidle');
    const writer = f.page.getByRole('textbox', { name:'New record', exact:true });
    await writer.fill('Synthetic existing caption.'); await writer.press('End');
    const original = await imageTransfer(f.page, 'paste', 'Synthetic mixed.png', {
      text: 'Synthetic mixed caption with @Pi as literal text. Reference. Synthetic attachment.',
      html: '<p>Synthetic <strong>mixed caption</strong> with @Pi as literal text. <a href="https://caption.example.invalid/reference">Reference</a>.</p><img src="https://clipboard-image.example.invalid/duplicate.png" alt="Synthetic attachment">',
    });
    await f.page.locator('#inline-note-media img').evaluate(image => image.decode());
    await waitForDraft(f, 1); await f.page.waitForLoadState('networkidle');
    assert.deepEqual(fetched, [], 'the captured original must not be fetched again through its clipboard HTML');
    assert.equal(await f.page.locator('.capture-editor img').count(), 0, 'image previews belong to the retained originals');
    assert.equal(await f.page.locator('#capture-routing [data-action="remove-mention"]').count(), 0, 'pasted mentions cannot select an Agent');
    if (output) { await mkdir(output, {recursive:true}); await f.page.screenshot({path:join(output, `mixed-rich-clipboard-${engine.name()}.png`)}); }
    await f.page.getByRole('button', {name:'Markdown source', exact:true}).click();
    const text = await f.page.locator('#capture').inputValue();
    assert.ok(text.includes('Synthetic existing caption.'));
    assert.ok(text.includes('**mixed caption**'));
    assert.ok(text.includes('@Pi as literal text.'));
    assert.ok(text.includes('[Reference](https://caption.example.invalid/reference)'));
    assert.ok(text.includes('Synthetic attachment'));
    assert.ok(!text.includes('clipboard-image.example.invalid'));
    assert.equal(retainedMedia(f.drafts).length, 1); assert.equal(routes.shared.size, 0);
    routes.markSave();
    const saved = f.page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/shared/records');
    await f.page.locator('[data-action="save-record"]').click(); await saved;
    const record = routes.delivered[0].body;
    assert.equal(record.text, text); assert.equal(record.assets.length, 1);
    assert.deepEqual([...routes.shared.values()][0].bytes, Buffer.from(original.bytes));
    assert.equal(record.assets[0].sha256, digest(Buffer.from(original.bytes)));
    assert.deepEqual(f.errors, []);
  });
}

function retainedMedia(drafts) {
  return [...drafts.entries()].find(([key]) => JSON.parse(key)[3] === 'mac-inline-note-media')?.[1]?.attachments || [];
}

async function waitForDraft(f, count) {
  if (retainedMedia(f.drafts).length === count) return;
  await f.page.waitForResponse(response => response.request().method() === 'PUT' && decodeURIComponent(response.url()).includes('mac-inline-note-media') && retainedMedia(f.drafts).length === count);
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: inline clipboard and drop preview without a dialog or processing and survive shell refresh`, async t => {
    const f = await fixture(t, engine, { signedIn: true, timeout: 15000 }), routes = await mediaRoutes(f);
    await f.page.waitForLoadState('networkidle');
    const writer = f.page.getByRole('textbox', { name: 'New record', exact: true }), text = 'Synthetic unsent caption. Keep these exact words.';
    await writer.fill(text);
    const media = f.page.locator('#inline-note-media');
    const selectionError = f.page.getByText('This file is empty. Choose another original.', { exact:true });
    await media.locator('input[type=file]').first().setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
    await media.getByText('This file is empty. Choose another original.', {exact:true}).waitFor();
    assert.equal(await selectionError.count(), 1);
    const clipboard = await imageTransfer(f.page, 'paste', 'Synthetic clipboard.png');
    assert.deepEqual({ prevented: clipboard.prevented, count: clipboard.immediateCount, local: clipboard.local }, { prevented: true, count: 1, local: true });
    await f.page.locator('#inline-note-media img').evaluate(image => image.decode());
    assert.equal(await selectionError.count(), 0);
    await media.getByRole('button',{name:'Preview Synthetic clipboard.png'}).waitFor();
    assert.equal(await media.locator('.chat-attachment-list').innerText(), '');
    const dropped = await imageTransfer(f.page, 'drop', 'Synthetic drop.png');
    assert.deepEqual({ prevented: dropped.prevented, count: dropped.immediateCount, local: dropped.local }, { prevented: true, count: 2, local: true });
    await f.page.waitForFunction(() => [...document.querySelectorAll('#inline-note-media img')].every(image => image.complete && image.naturalWidth === 320));
    await waitForDraft(f, 2);
    assert.equal(routes.local.size, 2); assert.equal(routes.shared.size, 0); assert.equal(routes.delivered.length, 0);
    assert.equal(retainedMedia(f.drafts).length, 2);
    for (const [index, original] of retainedMedia(f.drafts).entries()) {
      const bytes = index === 0 ? Buffer.from(clipboard.bytes) : Buffer.from(dropped.bytes);
      assert.equal(original.filename, index === 0 ? 'Synthetic clipboard.png' : 'Synthetic drop.png'); assert.equal(original.mime, 'image/png'); assert.equal(original.sha256, digest(bytes));
      assert.deepEqual(routes.local.get(original.blob.id).bytes, bytes);
    }
    assert.equal(await f.page.getByRole('dialog').count(), 0);
    assert.equal(await f.page.locator('#inline-note-media button').filter({ hasText: /upload|record|transcrib/i }).count(), 0);
    assert.equal(await f.page.locator('#inline-note-media .capture-media-controls').count(), 0);
    await f.page.evaluate(() => { window.syntheticInlinePreview = document.querySelector('#inline-note-media img'); });
    f.state.recordsRevision = 'synthetic-inline-refresh'; f.state.runs[1].text = 'Synthetic background refresh.';
    await f.page.evaluate(state => window.emitSyntheticState(state), f.state);
    await f.page.waitForFunction(() => document.querySelector('#inline-note-media img') === window.syntheticInlinePreview);
    assert.equal(await writer.evaluate(node => node.value ?? node.innerText), text);
    if (output) {
      await mkdir(output, { recursive: true });
      await f.page.screenshot({ path: join(output, `inline-note-media-${engine.name()}-wide.png`) });
    }
    await f.page.setViewportSize({ width: 640, height: 600 });
    assert.equal(await f.page.locator('#inline-note-media img').first().evaluate(image => image === window.syntheticInlinePreview), true);
    assert.equal(await writer.evaluate(node => node.value ?? node.innerText), text);
    if (output) await f.page.screenshot({ path: join(output, `inline-note-media-${engine.name()}-narrow.png`) });
    await f.page.getByRole('button', { name: 'Remove Synthetic drop.png', exact: true }).click();
    assert.equal(await f.page.locator('#inline-note-media img').count(), 1);
    assert.equal(await writer.evaluate(node => node.value ?? node.innerText), text);
    assert.equal(routes.operations.some(operation => operation.path.startsWith('/api/shared/')), false);
    assert.deepEqual(f.errors, []);
  });

  test(`${engine.name()}: image-only Save uses durable local drafts and only then delivers original bytes without model work`, async t => {
    const f = await fixture(t, engine, { signedIn: true, timeout: 15000 }), routes = await mediaRoutes(f);
    await f.page.waitForLoadState('networkidle');
    const original = await imageTransfer(f.page, 'paste', 'Synthetic image-only.png');
    await f.page.locator('#inline-note-media img').evaluate(image => image.decode());
    await waitForDraft(f, 1);
    assert.equal(routes.local.size, 1); assert.equal(routes.shared.size, 0); assert.equal(routes.delivered.length, 0);
    const button = f.page.locator('[data-action="save-record"]'); assert.equal(await button.isEnabled(), true);
    const saved = f.page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/shared/records');
    routes.markSave(); await button.click(); await saved;
    await f.page.waitForFunction(() => document.querySelectorAll('#inline-note-media img').length === 0);
    assert.equal(routes.shared.size, 1); assert.equal(routes.delivered.length, 1);
    const { body, headers } = routes.delivered[0], [asset] = [...routes.shared.values()];
    assert.equal(body.text.trim(), ''); assert.equal(body.kind, 'image'); assert.equal(body.meta.source, 'macos'); assert.equal(body.assets.length, 1);
    assert.equal(body.assets[0].filename, 'Synthetic image-only.png'); assert.equal(body.assets[0].sha256, digest(Buffer.from(original.bytes)));
    assert.deepEqual(asset.bytes, Buffer.from(original.bytes)); assert.ok(headers['idempotency-key']);
    const remote = routes.operations.filter(operation => operation.path.startsWith('/api/shared/'));
    assert.deepEqual(remote.map(operation => [operation.method, operation.path]), [['POST', '/api/shared/assets'], ['POST', '/api/shared/records']]);
    assert.ok(remote.every(operation => operation.explicitSave));
    assert.ok(routes.operations.filter(operation => operation.path.startsWith('/api/client-drafts/')).every(operation => operation.headers['x-tormie-workspace'] === f.state.account.workspaceKey && operation.headers['x-tormie-epoch'] === String(f.state.account.generation)));
    assert.equal(await f.page.getByRole('dialog').count(), 0); assert.deepEqual(f.errors, []);
  });
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: paste a WeChat image into an existing note and save its original`, async t => {
    const f = await fixture(t, engine, { signedIn: true, timeout: 12000, desktop: engine === webkit, capabilities: { note_attachment_edits: true } });
    const routes = await mediaRoutes(f);
    const card = f.page.locator('[data-record="note"]');
    await card.locator('.record-body').dblclick();
    const editName = await card.getByRole('textbox', { name: 'Edit note', exact: true }).count() ? 'Edit note' : 'Edit note Markdown source';
    const edit = card.getByRole('textbox', { name: editName, exact: true });
    const original = await edit.evaluate(node=>node.value??node.textContent);
    const pasted = await imageTransfer(f.page, 'paste', 'Synthetic WeChat.png', {
      text: '/Users/synthetic/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/synthetic/temp/RWTemp/2026-11/transfer/image.png'
    }, editName);
    assert.equal(pasted.prevented, true, 'the temporary path must not fall through to text paste');
    await card.locator('[data-inline-media] img').evaluate(image => image.decode());
    assert.equal(await edit.evaluate(node=>node.value??node.textContent), original);
    assert.equal(routes.shared.size, 0);
    routes.markSave();
    await card.getByRole('button', { name: /^Save (?:edit|changes)$/ }).click();
    await card.locator('[data-inline-editor]').waitFor({ state: 'detached' });
    assert.equal(routes.delivered.length, 1);
    assert.deepEqual(routes.delivered[0].body, { expected_version: 2, append_asset_ids: [...routes.shared.keys()] });
    assert.deepEqual([...routes.shared.values()][0].bytes, Buffer.from(pasted.bytes));
    assert.equal(f.state.records[0].text, original);
    assert.equal(f.state.records[0].version, 3);
    assert.deepEqual(f.errors, []);
  });
}

test('webkit: restored attachment-only edit preserves newer synced words', async t => {
  const f = await fixture(t, webkit, { signedIn: true, timeout: 12000, capabilities: { note_attachment_edits: true } });
  const routes = await mediaRoutes(f);
  const card = f.page.locator('[data-record="note"]'), edit = card.getByRole('textbox', { name: 'Edit note' });
  await card.locator('.record-body').dblclick();
  await edit.waitFor();
  const retained = f.page.waitForResponse(response => response.request().method() === 'PUT' &&
    decodeURIComponent(response.url()).includes('account-record-edit:note:media'));
  await imageTransfer(f.page, 'paste', 'Synthetic recovered.png', {}, 'Edit note');
  await retained;
  await f.page.waitForFunction(() => !document.querySelector('[data-inline-save]').disabled);
  await f.page.waitForLoadState('networkidle');
  f.state.records[0].text = 'Newer words from the other device.';
  f.state.records[0].version = 3; f.state.recordsRevision = 'synthetic-other-device';
  await f.page.reload();
  await card.locator('.record-body').dblclick();
  await card.locator('[data-inline-media] img').evaluate(image => image.decode());
  assert.equal(routes.shared.size, 0);
  routes.markSave();
  await card.getByRole('button', { name: 'Save my edit as a new version' }).click();
  await card.locator('[data-inline-editor]').waitFor({ state: 'detached' });
  assert.deepEqual(routes.delivered[0].body, { expected_version: 3, append_asset_ids: [...routes.shared.keys()] });
  assert.equal(f.state.records[0].text, 'Newer words from the other device.');
  assert.equal(f.state.records[0].version, 4);
  assert.deepEqual(f.errors, []);
});

test('webkit: remove one saved photo, cancel, then restore and save a removal-only draft', async t => {
  const f = await fixture(t, webkit, { signedIn: true, timeout: 12000, desktop: true,
    capabilities: { note_attachment_edits: true, note_image_removal: true } });
  const routes = await mediaRoutes(f);
  const record = f.state.records[0];
  const first = { id: '20000000-0000-4000-8000-000000000021', filename: 'First photo.png', mime_type: 'image/png' };
  const second = { id: '20000000-0000-4000-8000-000000000022', filename: 'Second photo.png', mime_type: 'image/png' };
  record.assets = [first, second];
  const photoBytes = await f.page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 160;
    const context = canvas.getContext('2d');
    context.fillStyle = '#d6e8df';
    context.fillRect(0, 0, 120, 160);
    context.fillStyle = '#46604e';
    context.font = '15px sans-serif';
    context.fillText('Synthetic photo', 6, 80);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await f.page.route('**/api/account/assets/**', route => route.fulfill({
    contentType: 'image/png', body: Buffer.from(photoBytes, 'base64')
  }));
  await f.page.waitForLoadState('networkidle');
  await f.page.reload();
  const card = f.page.locator('[data-record="note"]');
  const remove = card.getByRole('button', { name: 'Remove First photo.png', exact: true });
  const photos = card.locator('.record-media img');
  await photos.last().waitFor({ state: 'attached' });
  assert.equal(await photos.count(), 2);
  assert.equal(await remove.count(), 0);
  await card.getByText(record.text, { exact: true }).dblclick();
  await remove.waitFor();
  await photos.first().evaluate(image => image.decode());
  if (output) {
    await mkdir(output, { recursive: true });
    await card.screenshot({ path: join(output, 'saved-photo-removal-webkit.png') });
  }
  await remove.click();
  assert.deepEqual(await photos.evaluateAll(images => images.map(image => image.alt)), [second.filename]);
  assert.equal(routes.delivered.length, 0);
  await card.getByRole('button', { name: 'Cancel editing' }).click();
  await card.locator('[data-inline-editor]').waitFor({ state: 'detached' });
  assert.equal(await photos.count(), 2);

  await card.getByText(record.text, { exact: true }).dblclick();
  const retained = f.page.waitForResponse(response => response.request().method() === 'PUT' &&
    decodeURIComponent(response.url()).includes('account-record-edit:note'));
  await remove.click();
  const savedDraft = await retained;
  assert.equal(await savedDraft.finished(), null);
  await f.page.reload();
  await card.getByText(record.text, { exact: true }).dblclick();
  routes.markSave();
  await card.getByRole('button', { name: /^Save (?:edit|changes)$/ }).click();
  await card.locator('[data-inline-editor]').waitFor({ state: 'detached' });
  assert.deepEqual(routes.delivered.map(({ body }) => body), [
    { expected_version: 2, remove_image_asset_ids: [first.id] }
  ]);
  assert.deepEqual(record.assets, [second]);
  assert.deepEqual(await photos.evaluateAll(images => images.map(image => image.alt)), [second.filename]);
  const portrait=card.locator('[data-photo-portrait] .desktop-photo-tile');
  await portrait.waitFor();
  const copy=card.locator('.note-card-writing');
  const [widePhoto,wideCopy]=await Promise.all([portrait.boundingBox(),copy.boundingBox()]);
  assert.ok(wideCopy.x>=widePhoto.x+widePhoto.width);
  await f.page.setViewportSize({width:430,height:640});
  const [narrowPhoto,narrowCopy]=await Promise.all([portrait.boundingBox(),copy.boundingBox()]);
  assert.ok(narrowCopy.y>=narrowPhoto.y+narrowPhoto.height);
  await f.page.setViewportSize({width:1200,height:820});
  record.text = [
    '河边的冬日',
    ...Array.from({ length: 9 }, () => '沿着结了薄冰的河走，树影映在石桥旁边，远处的光缓慢地穿过云。')
  ].join('\n\n');
  await f.page.reload();
  await portrait.waitFor();
  const article = card.locator('[data-note-photo-copy="long"]');
  await article.waitFor();
  const [longCopy, longPhoto] = await Promise.all([copy.boundingBox(), portrait.boundingBox()]);
  assert.ok(longPhoto.y >= longCopy.y + longCopy.height);
  assert.ok(Math.abs(longCopy.x - longPhoto.x) < 2, 'Long CJK prose and the photo share a single reading column.');
  assert.equal(await article.evaluate(node => getComputedStyle(node).display), 'block');
  if (output) await card.screenshot({ path: join(output, 'long-portrait-note-mac.png') });

  record.text='';
  await f.page.reload();
  await portrait.waitFor();
  assert.equal(await copy.count(),0,'The shared template omits a blank writing column.');
  assert.equal(await card.locator('.record-body').evaluate(node=>getComputedStyle(node).display),'block');

  assert.equal(routes.shared.size, 0);
  assert.deepEqual(f.errors, []);
});
