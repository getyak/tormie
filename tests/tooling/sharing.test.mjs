import { test } from 'node:test';
import assert from 'node:assert/strict';

const module = await import('../../apps/web/share-core.mjs').catch(() => ({}));
test('shared conversation cards retain the actual historical assistant author', () => {
  const doc=module.conversationDocument([{id:'a',role:'assistant',agent_id:'synthetic-pi',agent_name:'Pi',text:'Synthetic Pi reply'},{id:'b',role:'assistant',agent_id:'synthetic-codex',agent_name:'Codex',text:'Synthetic Codex reply'},{id:'c',role:'assistant',agent_id:'unknown',text:'Synthetic unnamed reply'}],new Set(['a','b','c']));
  assert.deepEqual(doc.blocks.map(block=>block.author),['Pi','Codex','Agent']);
});
test('sharing selects only requested saved message bodies in display order', () => {
  assert.equal(typeof module.conversationDocument, 'function');
  const messages = [
    { id: 'a', role: 'user', text: '  Synthetic original\n👩🏽‍🚀 中文  ' },
    { id: 'b', role: 'assistant', text: '**Synthetic reply**', sources: [{ quote: 'PRIVATE', assets: [{ filename: 'PRIVATE.png' }] }] },
    { id: 'c', role: 'user', text: 'PRIVATE' },
  ];
  const doc = module.conversationDocument(messages, new Set(['b', 'a']));
  assert.deepEqual(doc.blocks.map(b => b.text), [messages[0].text, messages[1].text]);
  assert.deepEqual(doc.blocks.map(b => b.author), ['You', 'Tormie']);
  assert.ok(!JSON.stringify(doc).includes('PRIVATE'));
  assert.equal(module.conversationDocument(messages, new Set()).blocks.length, 0);
});
test('measured pagination preserves every grapheme, blank line and long token', () => {
  assert.equal(typeof module.layoutCards, 'function');
  const text = '  Synthetic 中文\n\n' + '👩🏽‍🚀é长'.repeat(300) + '\n' + 'unbrokentoken'.repeat(150) + '\n  ';
  const blocks = [{ text, author: 'You' }, { text: 'Second message', author: 'Tormie' }];
  const pages = module.layoutCards({ kind: 'conversation', blocks }, { format: 'square', textSize: 48 }, s => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length * 24);
  assert.ok(pages.length > 2);
  for (const [i, block] of blocks.entries()) {
    assert.equal(pages.flatMap(p => p.lines).filter(l => l.block === i).map(l => l.raw).join(''), block.text);
  }
  assert.ok(pages.every(p => p.lines.length > 0 && p.lines.every(l => l.y + l.height <= 1080 - 140)));
  assert.equal(module.SHARE_STYLES.length, 6);
  assert.equal(module.SHARE_FORMATS.length, 3);
});
test('a short note uses the card space as a composition', () => {
  const document = module.noteDocument('A synthetic short thought.');
  const pages = module.layoutCards(document, { format: 'portrait', textSize: 44 }, value => value.length * 22);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].lines[0].y > 400, 'short words sit within the composition instead of leaving an unused page below them');
});

test('the shared synthetic contract excludes internal roles and keeps exact selected words', async () => {
  const { readFile } = await import('node:fs/promises');
  const fixture = JSON.parse(await readFile(new URL('../fixtures/share-contract.json', import.meta.url)));
  const document = module.conversationDocument(fixture.messages, new Set(fixture.selected));
  assert.equal(module.documentText(document), fixture.expectedText);
  for (const format of fixture.formats) for (const style of fixture.styles) {
    const geometry = module.cardSettings({ format: format.id, style });
    assert.equal(geometry.width, 1080); assert.equal(geometry.height, format.height);
    const pages = module.layoutCards(document, { format: format.id, style }, text => text.length * 22);
    assert.equal(pages.flatMap(page => page.lines).filter(line => line.block === 0).map(line => line.raw).join(''), fixture.messages[0].text);
  }
});
