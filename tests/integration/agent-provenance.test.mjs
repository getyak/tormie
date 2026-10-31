import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteSummary, noteChunk, boundedResult, adaptivePage, notesPage } from '../../packages/mcp/output.mjs';

test('Agent projections retain the original-versus-transcript boundary without leaking markup', () => {
  const record = { id: '00000000-0000-4000-8000-000000000001', version: 1, kind: 'audio', text: 'Synthetic derived words.', meta: { source: 'ios', text_layer: 'derived_transcript', original_html: '<script>untrusted synthetic markup</script>', transcript: { derived: true, provider: 'doubao', original_asset_id: '00000000-0000-4000-8000-000000000002' } } };
  const page = noteSummary(record);
  assert.equal(page.meta.text_layer, 'derived_transcript');
  assert.equal(page.meta.transcript.original_asset_id, record.meta.transcript.original_asset_id);
  assert.ok(!JSON.stringify(page).includes('<script>'));
  const detail = noteChunk({ record, versions: [record] }, { offset: 0, max_chars: 100 });
  assert.equal(detail.record.text, record.text);
  assert.equal(detail.record.meta.text_layer, 'derived_transcript');
  boundedResult(detail);
  assert.equal(noteSummary({ ...record, meta: { ...record.meta, source: 'web', text_layer: 'original_text' } }).meta.text_layer, 'original_text');
});

test('long CJK previews shrink the actual page while preserving its real cursor', async () => {
  const calls = [];
  const result = await adaptivePage(async ({ limit, cursor }) => {
    calls.push({ limit, cursor });
    return { records: Array.from({ length: limit }, (_, index) => ({ id: String(index), version: 1, text: '合成中文长记录。'.repeat(200), tags: ['合成测试标签'.repeat(8)], meta: { source: 'flomo', source_id: 's'.repeat(100), source_hash: 'a'.repeat(64), text_sha256: 'b'.repeat(64), timezone: 'Asia/Shanghai' } })), next_cursor: 'actual-api-cursor:' + limit, total: 4515 };
  }, notesPage, { limit: 60, cursor: 'previous-real-cursor' }, 20);
  assert.ok(calls.length > 1);
  assert.ok(result.effective_limit < 20);
  assert.equal(result.next_cursor, 'actual-api-cursor:' + result.effective_limit);
  assert.equal(calls.at(-1).cursor, 'previous-real-cursor');
  assert.ok(Buffer.byteLength(JSON.stringify(boundedResult(result))) <= 32768);
});
