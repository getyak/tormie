import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, deflateRawSync } from 'node:zlib';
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
  const brokenPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot-zlib\nendstream\nendobj');
  assert.equal(extractAttachmentText({ filename: 'broken.pdf', mimeType: 'application/pdf', bytes: brokenPdf }), null);
  const brokenZip = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(48, 0xff)]);
  assert.equal(extractAttachmentText({ filename: 'broken.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: brokenZip }), null);
});


function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name), data = Buffer.from(text), compressed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12); local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0, 14);
    central.writeUInt32LE(0, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(entries).length, 8); eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralSize, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('extractAttachmentText reads Office Open XML documents', () => {
  const docx = makeZip({ 'word/document.xml': '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>青柠罗勒</w:t></w:r></w:p><w:p><w:r><w:t>意面 &amp; 酸奶</w:t></w:r></w:p></w:body></w:document>' });
  assert.deepEqual(extractAttachmentText({ filename: 'plan.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docx }), { provider: 'office-xml', text: '青柠罗勒 意面 & 酸奶' });
  const xlsx = makeZip({ 'xl/sharedStrings.xml': '<sst><si><t>蓝莓</t></si><si><t>预算表</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c><is><t>酸奶</t></is></c></row></sheetData></worksheet>' });
  const sheet = extractAttachmentText({ filename: 'book.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: xlsx });
  assert.equal(sheet.provider, 'office-xml');
  assert.match(sheet.text, /蓝莓/); assert.match(sheet.text, /预算表/); assert.match(sheet.text, /酸奶/);
  const pptx = makeZip({ 'ppt/slides/slide1.xml': '<p:sld><a:t>发布会提纲</a:t></p:sld>' });
  assert.deepEqual(extractAttachmentText({ filename: 'deck.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes: pptx }), { provider: 'office-xml', text: '发布会提纲' });
});

test('PDF attachment text is searchable and scoped like other attachments', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-pdf-text-'));
  const store = new Store(directory), tools = new CardTools(store);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('pdf-text@example.invalid', 'synthetic-password').id;
  const broken = store.createAsset(user, { filename: 'broken.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot-zlib\nendstream\nendobj') });
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM asset_texts WHERE asset_id=?').get(broken.id).count, 0);
  const asset = store.createAsset(user, { filename: 'report.pdf', mimeType: 'application/pdf', bytes: pdfWithContent('BT /F1 12 Tf (Synthetic mangrove PDF report) Tj ET', true) });
  const note = store.createRecord(user, { text: '报告归档', kind: 'file', assets: [asset] }, 'pdf-note');
  assert.equal(store.db.prepare('SELECT provider FROM asset_texts WHERE asset_id=?').get(asset.id).provider, 'pdf-text');
  const keyword = query => store.listRecords(user, { q: query, match: 'keywords' }).records.map(record => record.id);
  assert.deepEqual(keyword('mangrove'), [note.id]);
  const found = tools.execute(user, 'tormie_notes_search', { query: 'mangrove', mode: 'auto' }, { scope: { kind: 'library' } });
  const match = found.items.find(item => item.ref.record_id === note.id);
  assert.equal(match?.match_kind, 'attachment');
  assert.match(match.attachment_excerpt, /mangrove/);
  const excluded = tools.execute(user, 'tormie_notes_search', { query: 'mangrove', mode: 'auto' }, { scope: { kind: 'library', includeAttachments: false } });
  assert.equal(excluded.items.some(item => item.ref.record_id === note.id), false);
});
