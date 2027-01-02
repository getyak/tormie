import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSnippet, searchHitExcerpt } from '../../apps/web/note-filter-terms.mjs';

test('search snippets center the matched passage and preserve the full-text count', () => {
  const text = '开头是一段很长的铺垫。'.repeat(12) + '这里提到咖啡的烘焙方法，后面还有更多细节。'.repeat(6) + '结尾。'.repeat(12);
  const snippet = searchSnippet(text, '咖啡');
  assert.ok(snippet);
  assert.equal(snippet.truncated, true);
  assert.match(snippet.text, /咖啡/);
  assert.ok(snippet.text.length < text.length / 2);
  assert.ok(snippet.count >= 1);
  assert.ok(snippet.text.startsWith('…') && snippet.text.endsWith('…'));
});

test('short notes keep their complete text and need no expand action', () => {
  const snippet = searchSnippet('今天在咖啡馆写了一下想法 #想法', '咖啡');
  assert.deepEqual(snippet, { text: '今天在咖啡馆写了一下想法 #想法', count: 1, index: 0, currentOffset: 3, hitStart: 3, fromStart: true, truncated: false });
});

test('multiple query terms count matches and prefer the earliest mention', () => {
  const text = 'Alpha first paragraph. '.repeat(30) + 'beta appears here and Beta again';
  const snippet = searchSnippet(text, 'beta');
  assert.equal(snippet.count, 2);
  assert.match(snippet.text, /beta appears here/);
});

test('hitIndex cycles between matched passages in the same note', () => {
  const text = '甲段提到咖啡。' + '铺垫内容。'.repeat(80) + '乙段再次提到咖啡，并讲烘豆。' + '结尾内容。'.repeat(80) + '丙段最后一次咖啡。';
  const first = searchSnippet(text, '咖啡', { hitIndex: 0 });
  const second = searchSnippet(text, '咖啡', { hitIndex: 1 });
  const wrapped = searchSnippet(text, '咖啡', { hitIndex: 3 });
  assert.equal(first.count, 3);
  assert.equal(first.index, 0);
  assert.match(first.text, /甲段/);
  assert.equal(second.index, 1);
  assert.match(second.text, /烘豆/);
  assert.equal(wrapped.index, 0);
});

test('notes without the term have no snippet and keep the ordinary renderer', () => {
  assert.equal(searchSnippet('No matching words here', '咖啡'), null);
});

test('search excerpts lead with the hit sentence and continue with following text', () => {
  const text = '开头是别的事情。原生咖啡，然后这边我觉得特别有意思。就是我发现他的咖啡馆审美都很不错。';
  const excerpt = searchHitExcerpt(text, text.indexOf('咖啡'), { limit: 20, after: 36 });
  assert.equal(excerpt.title, '原生咖啡，然后这边我觉得特别有意思');
  assert.match(excerpt.continuation, /就是我发现他的咖啡馆审美/);
  assert.equal(excerpt.full, false);
});

test('short complete hits need no continuation and report full coverage', () => {
  const excerpt = searchHitExcerpt('这家咖啡，环境真棒', 2, { limit: 20, after: 36 });
  assert.deepEqual(excerpt, { title: '这家咖啡，环境真棒', hitOffset: 2, start: 0, end: 9, continuation: '', full: true });
});

test('long single-sentence notes break titles at word boundaries and keep the hit', () => {
  const text = 'Synthetic coastal field notes revised #Trips/Coast';
  const excerpt = searchHitExcerpt(text, text.indexOf('coastal'), { limit: 20, after: 36 });
  assert.equal(excerpt.title, 'Synthetic coastal…');
  assert.match(excerpt.continuation, /^field notes revised/);
  assert.equal(excerpt.full, false);
});
