import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportNotes, importNotes, localTransfer } from '../local-workspace.mjs';

test('local notes export and import preserve OCR derived text and provider', () => {
  const bytes = Buffer.from('synthetic image bytes');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const id = randomUUID();
  const input = {
    format: 'tormie-local-notes-v1',
    notes: [{
      id, text: '图片笔记', createdAt: '2026-12-31T00:00:00Z', tags: [],
      files: [{ id: randomUUID(), filename: 'scan.png', mime_type: 'image/png', sha256, size_bytes: bytes.length,
        base64: bytes.toString('base64'), derived_text: '合成 OCR 文字', derived_provider: 'macos-vision' }],
    }],
  };
  const store = { data: { records: [], localOriginals: {}, cardState: { deleted: {} } }, save() {} };
  assert.equal(importNotes(store, input).added, 1);
  const asset = store.data.records[0].assets[0];
  assert.equal(asset.derived_text, '合成 OCR 文字');
  assert.equal(asset.derived_provider, 'macos-vision');
  const exported = exportNotes(store.data);
  assert.equal(exported.notes[0].files[0].derived_text, '合成 OCR 文字');
  assert.equal(exported.notes[0].files[0].derived_provider, 'macos-vision');
});

test('local transfer uploads OCR derived text after the original asset', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-local-ocr-transfer-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('synthetic image bytes');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const assetId = randomUUID();
  const data = {
    localID: randomUUID(),
    records: [{
      id: randomUUID(), text: '拍照笔记', createdAt: '2026-12-31T00:00:00Z', version: 1, tags: [],
      assets: [{ id: assetId, filename: 'scan.png', mime_type: 'image/png', sha256, size_bytes: bytes.length,
        derived_text: '合成 OCR 文字', derived_provider: 'macos-vision' }],
    }],
    localOriginals: { [assetId]: bytes.toString('base64') },
    cardState: { deleted: {} },
  };
  writeFileSync(join(directory, 'workspace.json'), JSON.stringify(data));
  const calls = [];
  let imported = 0;
  const destination = { data: { owner: { id: 'synthetic-user' } }, save() {} };
  const account = {
    directory, workspaceKey: 'synthetic-workspace', session: {}, store: destination, current: () => true,
    synchronize: async () => {},
    signedInRequest: async (path, options, epoch) => {
      calls.push({ path, options, epoch });
      if (path === 'records/bundle-import') {
        imported++;
        return { results: [{ record_id: 'server-record', status: imported === 1 ? 'originals_required' : 'imported', original_ids: imported === 1 ? [assetId] : [] }] };
      }
      if (path === 'assets') return { asset: { id: 'server-asset', sha256, user_id: 'synthetic-user' } };
      if (path === 'assets/server-asset/derived-text') return { asset_id: 'server-asset' };
      throw new Error('Unexpected transfer request: ' + path);
    },
  };
  const preview = await localTransfer(account, {}, 1);
  assert.equal(preview.count, 1);
  const result = await localTransfer(account, { choice: 'merge', revision: preview.revision }, 1);
  assert.deepEqual(result, { copied: 1, conflicts: 0 });
  assert.deepEqual(calls.map(call => call.path), [
    'records/bundle-import', 'assets', 'records/bundle-import', 'assets/server-asset/derived-text',
  ]);
  assert.deepEqual(calls[3].options, { method: 'PUT', body: { provider: 'macos-vision', text: '合成 OCR 文字' } });
  assert.equal(calls[1].options.sha256, sha256);
  assert.equal(calls[1].options.body.equals(bytes), true);
});

test('local transfer uploads OCR derived text for already-present server assets', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-local-ocr-existing-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('synthetic existing image');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const assetId = randomUUID();
  const data = {
    localID: randomUUID(),
    records: [{
      id: randomUUID(), text: '已存在附件笔记', createdAt: '2026-12-31T00:00:00Z', version: 1, tags: [],
      assets: [{ id: assetId, filename: 'existing.png', mime_type: 'image/png', sha256, size_bytes: bytes.length,
        derived_text: '既有 OCR 文字', derived_provider: 'macos-vision' }],
    }],
    localOriginals: { [assetId]: bytes.toString('base64') },
    cardState: { deleted: {} },
  };
  writeFileSync(join(directory, 'workspace.json'), JSON.stringify(data));
  const calls = [];
  const destination = { data: { owner: { id: 'synthetic-user' } }, save() {} };
  const account = {
    directory, workspaceKey: 'synthetic-workspace', session: {}, store: destination, current: () => true,
    synchronize: async () => {},
    signedInRequest: async (path, options, epoch) => {
      calls.push({ path, options, epoch });
      if (path === 'records/bundle-import') return { results: [{ record_id: 'server-record', status: 'already_present' }] };
      if (path === 'records/server-record') return { record: { assets: [{ id: 'existing-server-asset', sha256, filename: 'existing.png' }] } };
      if (path === 'assets/existing-server-asset/derived-text') return { asset_id: 'existing-server-asset' };
      throw new Error('Unexpected transfer request: ' + path);
    },
  };
  const preview = await localTransfer(account, {}, 1);
  assert.equal(preview.count, 1);
  assert.deepEqual(await localTransfer(account, { choice: 'merge', revision: preview.revision }, 1), { copied: 1, conflicts: 0 });
  assert.deepEqual(calls.map(call => call.path), [
    'records/bundle-import', 'records/server-record', 'assets/existing-server-asset/derived-text',
  ]);
  assert.deepEqual(calls[2].options, { method: 'PUT', body: { provider: 'macos-vision', text: '既有 OCR 文字' } });
});
