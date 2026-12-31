import test from 'node:test';
import assert from 'node:assert/strict';
import { Converter } from 'opencc-js/t2cn';
import TSPhrases from 'opencc-js/dict/TSPhrases';
import TSCharacters from 'opencc-js/dict/TSCharacters';
import { simplifyChinese } from '../../apps/web/retrieval-simplified.mjs';

const converter = Converter({ from: 't', to: 'cn' });
const parse = raw => raw.split('|').map(entry => {
  const space = entry.indexOf(' ');
  return space < 0 ? null : [entry.slice(0, space), entry.slice(space + 1)];
}).filter(Boolean);

test('simplified folding matches OpenCC equivalence samples and stays idempotent', () => {
  const samples = ['繁體字', '著名', '頭髮', '後來', '皇后', '乾杯', '乾隆', '瞭解', '不瞭解', '音樂', '快樂',
    '說明書', '隻身', '著手', '裡面', '台灣', '軟體', '餐廳', '開發', '資料夾', '週末', '學習', '記憶', '體驗',
    '一目瞭然', '上鍊', '万锺', '萬鍾', '整理預算表', '記憶卡'];
  for (const sample of samples) {
    const folded = simplifyChinese(sample);
    assert.equal(folded, simplifyChinese(converter(sample)), sample);
    assert.equal(simplifyChinese(folded), folded, sample);
  }
  assert.equal(simplifyChinese('繁體字'), '繁体字');
  assert.equal(simplifyChinese('整理預算表'), '整理预算表');
  assert.equal(simplifyChinese('不瞭解'), '不了解');
  assert.equal(simplifyChinese('記憶卡'), '记忆卡');
  assert.equal(simplifyChinese('ABC 123 😀'), 'ABC 123 😀');
  assert.equal(simplifyChinese(''), '');
  assert.equal(simplifyChinese(null), '');
});

test('OpenCC phrase and character dictionaries fold symmetrically', () => {
  for (const [source, target] of parse(TSPhrases)) {
    assert.equal(simplifyChinese(source), simplifyChinese(target), source);
    assert.equal(simplifyChinese(converter(source)), simplifyChinese(source), source);
  }
  for (const [source, target] of parse(TSCharacters)) {
    assert.equal(simplifyChinese(source), simplifyChinese(target), source);
    assert.equal(simplifyChinese(converter(source)), simplifyChinese(source), source);
  }
});
