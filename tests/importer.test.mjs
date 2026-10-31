import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every ZIP and note in this suite is synthetic. No personal export is read.
function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tormie-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'synthetic.zip');
  const result = spawnSync('python3', ['-c', `
import sys,json,zipfile
o=json.loads(sys.stdin.read())
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
 for name, value in o['entries']:
  z.writestr(name,bytes(value) if isinstance(value,list) else value.encode('utf-8'))
`, path], { input: JSON.stringify({ entries: options.entries ?? [['export/notes.html', options.html ?? html(memo())]] }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return path;
}
const memo = (body = '<p>Synthetic 你好 &amp; #parent/child</p>', files = '', extra = '') => `<div class="memo" ${extra}><div class="time">2026-09-03 18:42:33</div><div class="content">${body}</div><div class="files">${files}</div></div>`;
const html = (body) => `<html><head><script>ignored()</script></head><body><select><option value="parent/child">parent/child</option></select>${body}</body></html>`;
function parse(path, ...args) {
  const r = spawnSync('python3', ['packages/importer/flomo.py', '--input', path, ...args], { cwd: process.cwd(), encoding: 'utf8' });
  return { ...r, data: r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean).map(JSON.parse) : undefined };
}
test('preserves original markup, unicode text, tags, timezone, stable identity and duplicates', t => {
  const path = fixture(t, { html: html(memo() + memo()) });
  const { status, data, stderr } = parse(path, '--records');
  assert.equal(status, 0, stderr);
  const [a, b] = data;
  assert.equal(a.original.html, '<p>Synthetic 你好 &amp; #parent/child</p>');
  assert.equal(a.original.text, 'Synthetic 你好 & #parent/child');
  assert.equal(a.createdAt, '2026-09-03T18:42:33+08:00');
  assert.equal(a.source.timezone, 'Asia/Shanghai');
  assert.deepEqual(a.tags, ['#parent/child']);
  assert.notEqual(a.source.sourceId, b.source.sourceId);
  assert.equal(a.source.sourceHash, b.source.sourceHash);
  assert.deepEqual(parse(path, '--records').data, data);
  assert.equal(parse(path).data[0].duplicateRecords, 1);
  assert.ok(!parse(path).stdout.includes('Synthetic'));
});
test('all media are hashed and preserved as metadata without executing HTML', t => {
  const markup = '<img src="files/a.png"><audio src="files/a.m4a"></audio><a href="files/a.mov">file</a>';
  const path = fixture(t, { entries: [['x/export.html', html(memo('<p>synthetic</p>', markup))], ['x/files/a.png', [1,2]], ['x/files/a.m4a', [3,4]], ['x/files/a.mov', [5,6]]] });
  const r = parse(path, '--records');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.data[0].attachments.map(a => a.kind), ['photo', 'audio', 'video']);
  assert.ok(r.data[0].attachments.every(a => /^[a-f0-9]{64}$/.test(a.sha256)));
  assert.ok(r.data[0].attachments.every(a => !('transcript' in a)));
});
test('rejects traversal including encoded paths, missing media and invalid UTF-8 with content-free errors', t => {
  for (const entry of ['../secret.txt', 'x/%2e%2e/secret.txt', 'C:\\secret.txt', '/secret.txt']) {
    const path = fixture(t, { entries: [['x/export.html', html(memo())], [entry, 'synthetic']] });
    assert.notEqual(parse(path).status, 0);
  }
  const missing = fixture(t, { html: html(memo('<p>PRIVATE_SENTINEL</p>', '<img src="files/missing.png">')) });
  const r = parse(missing);
  assert.notEqual(r.status, 0);
  assert.ok(!r.stderr.includes('PRIVATE_SENTINEL'));
  const bad = fixture(t, { entries: [['x/export.html', [255, 254, 0]]] });
  assert.notEqual(parse(bad).status, 0);
});
test('limits decompression and rejects conflicting normalized ZIP names', t => {
  const bomb = fixture(t, { html: html(memo('<p>' + 'a'.repeat(20000) + '</p>')) });
  assert.notEqual(parse(bomb, '--max-entry-bytes', '1000').status, 0);
  const dup = fixture(t, { entries: [['x/export.html', html(memo())], ['x/./export.html', html(memo())]] });
  assert.notEqual(parse(dup).status, 0);
});
test('nested formatting and literal source IDs survive import', t => {
  const path = fixture(t, { html: html(memo('<p>first<br>second <strong>bold</strong></p><ul><li>one</li><li>two</li></ul>', '', 'data-id="synthetic-id"')) });
  const r = parse(path, '--records');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.data[0].source.originalId, 'synthetic-id');
  assert.match(r.data[0].original.text, /first\nsecond bold/);
  assert.match(r.data[0].original.text, /one\ntwo/);
});
test('taxonomy uses longest match without inferring parents and source identity ignores export root/order', t => {
  const body = '<select id="tag-filter"><option value="parent">parent</option><option value="parent/child">child</option><option value="C++">C++</option></select>';
  const one = memo('<p>Synthetic #parent/child #C++ https://example.invalid/#fragment</p>');
  const two = memo('<p>Other synthetic note</p>');
  const path = fixture(t, { entries: [['first/export.html', html(body + one + two)]] });
  const reordered = fixture(t, { entries: [['second/export.html', html(body + two + one)]] });
  const a = parse(path, '--records').data[0];
  const b = parse(reordered, '--records').data[1];
  assert.deepEqual(a.tags, ['#C++', '#parent/child']);
  assert.equal(a.source.sourceId, b.source.sourceId);
});
test('retains exact markup across read boundaries and excludes active content from derived plain text', t => {
  const body = '<p>' + 'synthetic '.repeat(10000) + '<br>你好 &amp; last</p><script>private synthetic script</script>';
  const path = fixture(t, { html: html(memo(body)) });
  const r = parse(path, '--records');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.data[0].original.html, body);
  assert.ok(!r.data[0].original.text.includes('private synthetic script'));
  assert.ok(r.data[0].original.text.includes('你好 & last'));
});
