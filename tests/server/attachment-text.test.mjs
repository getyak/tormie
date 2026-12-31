import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { extractAttachmentText } from '../../server/attachment-text.mjs';

function pdfWithContent(content, compressed = false) {
  const body = compressed ? deflateSync(Buffer.from(content)) : Buffer.from(content);
  const filter = compressed ? ' /Filter /FlateDecode' : '';
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<<' + filter + ' /Length ' + body.length + ' >>\nstream\n'),
    body, Buffer.from('\nendstream\nendobj\n%%EOF')
  ]);
}

test('extractAttachmentText reads text-like files, Flate PDFs and CID ToUnicode maps', () => {
  assert.deepEqual(extractAttachmentText({ filename: 'memo.txt', mimeType: 'text/plain', bytes: Buffer.from(' 青柠 罗勒 ') }), { provider: 'plain-text', text: '青柠 罗勒' });
  assert.deepEqual(extractAttachmentText({ filename: 'page.html', mimeType: 'text/html', bytes: Buffer.from('<script>x</script><p>蓝莓 &amp; 酸奶</p>') }), { provider: 'plain-text', text: '蓝莓 & 酸奶' });
  const ascii = extractAttachmentText({ filename: 'scan.pdf', mimeType: 'application/pdf', bytes: pdfWithContent('BT /F1 12 Tf (Synthetic mangrove report) Tj ET', true) });
  assert.deepEqual(ascii, { provider: 'pdf-text', text: 'Synthetic mangrove report' });
  const cmap = '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n2 beginbfchar\n<0001> <9752>\n<0002> <67E0>\nendbfchar';
  const content = 'BT /F1 12 Tf <00010002> Tj ET';
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream\nendobj\n2 0 obj\n<< /Length ' + Buffer.byteLength(cmap) + ' >>\nstream\n' + cmap + '\nendstream\nendobj\n%%EOF');
  assert.deepEqual(extractAttachmentText({ filename: 'cid.pdf', mimeType: 'application/pdf', bytes: pdf }), { provider: 'pdf-text', text: '青柠' });
  assert.deepEqual(extractAttachmentText({ filename: 'empty.pdf', mimeType: 'application/pdf', bytes: pdfWithContent('BT ( ) Tj ET') }), null);
});

test('PDF attachment text is searchable and scoped like other attachments', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-pdf-text-'));
  const store = new Store(directory), tools = new CardTools(store);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('pdf-text@example.invalid', 'synthetic-password').id;
  const asset = store.createAsset(user, { filename: 'report.pdf', mimeType: 'application/pdf', bytes: pdfWithContent('BT /F1 12 Tf (Synthetic mangrove PDF report) Tj ET', true) });
  const note = store.createRecord(user, { text: '报告归档', kind: 'file', assets: [asset] }, 'pdf-note');
  assert.equal(store.db.prepare('SELECT provider FROM asset_texts WHERE asset_id=?').get(asset.id).provider, 'pdf-text');
  const keyword = query => store.listRecords(user, { q: query, match: 'keywords' }).records.map(record => record.id);
  assert.deepEqual(keyword('mangrove'), [note.id]);
  const found = tools.execute(user, 'tormie_notes_search', { query: 'mangrove', mode: 'auto' }, { scope: { kind: 'library' } });
  assert.equal(found.items.find(item => item.ref.record_id === note.id)?.match_kind, 'attachment');
  const excluded = tools.execute(user, 'tormie_notes_search', { query: 'mangrove', mode: 'auto' }, { scope: { kind: 'library', includeAttachments: false } });
  assert.equal(excluded.items.some(item => item.ref.record_id === note.id), false);
});
