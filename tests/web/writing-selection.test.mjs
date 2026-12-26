import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {icon} from '../../apps/web/desktop-icons.mjs';
import {anchorRect, blockMarked, inlineWrapped, lineRanges, placeToolbar, selectionTools, sourceFormats, toggleBlock, toggleInline, unionRect} from '../../apps/web/writing-selection.mjs';

test('the bar offers an icon of its own and the icon table defines each one once', async () => {
  const source = await readFile(new URL('../../apps/web/desktop-icons.mjs', import.meta.url), 'utf8');
  const table = source.slice(source.indexOf('const paths = {'), source.indexOf('};', source.indexOf('const paths = {')));
  const keys = [...table.matchAll(/([A-Za-z][A-Za-z0-9]*)\s*:\s*'/g)].map(match => match[1]);
  // A repeated key silently keeps the last definition, so a second icon of the
  // same name would replace the one the rest of the app already draws.
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), [], 'no icon is defined twice');
  const fallback = icon('an-icon-that-does-not-exist', 18);
  for (const [label, symbol] of selectionTools) {
    assert.ok(keys.includes(symbol), `${label} names the ${symbol} icon`);
    assert.notEqual(icon(symbol, 18), fallback, `${label} draws ${symbol}, not the fallback`);
  }
});

test('line ranges cover selected text without the line break', () => {
  const value = 'first\n\nthird';
  assert.deepEqual(lineRanges(value, 0, value.length), [[0, 5], [7, 12]]);
  assert.deepEqual(lineRanges(value, 2, 9), [[2, 5], [7, 9]]);
  assert.deepEqual(lineRanges(value, 6, 6), []);
  assert.deepEqual(lineRanges(value, 5, 7), []);
});

test('a union ignores empty rects and reports nothing for none', () => {
  assert.equal(unionRect([]), null);
  assert.equal(unionRect([{left: 1, top: 2, right: 3, bottom: 4, width: 0, height: 0}]), null);
  assert.deepEqual(
    unionRect([{left: 10, top: 20, right: 30, bottom: 40, width: 20, height: 20}, {left: 5, top: 60, right: 15, bottom: 70, width: 10, height: 10}]),
    {left: 5, top: 20, right: 30, bottom: 70, width: 25, height: 50}
  );
});

test('the bar anchors on the first selected line, not the whole block', () => {
  const rects = [
    {left: 100, top: 200, right: 180, bottom: 220, width: 80, height: 20},
    {left: 100, top: 240, right: 400, bottom: 260, width: 300, height: 20},
    {left: 100, top: 280, right: 320, bottom: 300, width: 220, height: 20}
  ];
  const anchor = anchorRect(rects);
  assert.deepEqual([anchor.left, anchor.right, anchor.top, anchor.bottom], [100, 180, 200, 300]);
  // Two rects on the same visual line are one anchor.
  const wrapped = anchorRect([...rects, {left: 190, top: 201, right: 260, bottom: 219, width: 70, height: 18}]);
  assert.deepEqual([wrapped.left, wrapped.right], [100, 260]);
});

test('the bar sits above the selection and stays inside the viewport and column', () => {
  const viewport = {width: 1000, height: 800};
  const above = placeToolbar({left: 400, top: 300, width: 100, bottom: 340}, {width: 250, height: 40}, viewport);
  assert.deepEqual(above, {left: 325, top: 250, width: 250, placement: 'above'});
  const below = placeToolbar({left: 400, top: 12, width: 100, bottom: 60}, {width: 250, height: 40}, viewport);
  assert.equal(below.placement, 'below');
  assert.equal(below.top, 70);
  const edge = placeToolbar({left: 990, top: 300, width: 10, bottom: 340}, {width: 250, height: 40}, viewport);
  assert.equal(edge.left, 1000 - 250 - 8);
  // A short first line must not push the bar out of the note it formats.
  const column = {left: 300, right: 700};
  const clamped = placeToolbar({left: 300, top: 300, width: 40, bottom: 340}, {width: 250, height: 40}, viewport, 10, 8, column);
  assert.equal(clamped.left, 300);
  const narrow = placeToolbar({left: 320, top: 300, width: 40, bottom: 340}, {width: 250, height: 40}, {width: 1000, height: 800}, 10, 8, {left: 0, right: 200});
  assert.equal(narrow.left, 8);
});

test('inline markers wrap once and unwrap on a second use', () => {
  const applied = toggleInline('a bold word', 2, 6, '**');
  assert.deepEqual(applied, {from: 2, to: 6, text: '**bold**', start: 4, end: 8, applied: true});
  const removed = toggleInline('a **bold** word', 4, 8, '**');
  assert.deepEqual(removed, {from: 2, to: 10, text: 'bold', start: 2, end: 6, applied: false});
  // A longer run of the same character belongs to another marker.
  assert.equal(inlineWrapped('**bold**', 2, 6, '*'), false);
  assert.equal(inlineWrapped('**bold**', 2, 6, '**'), true);
  assert.equal(inlineWrapped('~~gone~~', 2, 6, '~~'), true);
  assert.equal(inlineWrapped('*lean*', 1, 5, '*'), true);
  assert.equal(inlineWrapped('plain', 0, 5, '**'), false);
});

test('block markers convert between list, number and quote', () => {
  const value = '关于 Tormie\n\n1. 完全开源\n2. 可自部署';
  const list = toggleBlock(value, 0, value.length, 'list');
  assert.equal(list.text, '- 关于 Tormie\n- \n- 完全开源\n- 可自部署');
  assert.equal(list.applied, true);
  assert.deepEqual([list.from, list.to, list.start, list.end], [0, value.length, 0, list.text.length]);
  const ordered = toggleBlock(list.text, 0, list.text.length, 'ordered');
  assert.equal(ordered.text, '1. 关于 Tormie\n2. \n3. 完全开源\n4. 可自部署');
  const quote = toggleBlock(ordered.text, 0, ordered.text.length, 'quote');
  assert.equal(quote.text, '> 关于 Tormie\n>\n> 完全开源\n> 可自部署');
  const restored = toggleBlock(quote.text, 0, quote.text.length, 'quote');
  assert.equal(restored.text, '关于 Tormie\n\n完全开源\n可自部署');
  assert.equal(restored.applied, false);
});

test('block markers keep indentation and only touch selected lines', () => {
  const value = 'first\n  second\nthird';
  const next = toggleBlock(value, 8, 14, 'list');
  // The result replaces only the touched block; the caller keeps the rest.
  assert.equal(next.text, '  - second');
  assert.deepEqual([next.from, next.to], [6, 14]);
  assert.equal(value.slice(0, next.from) + next.text + value.slice(next.to), 'first\n  - second\nthird');
  const removed = toggleBlock(next.text, 0, next.text.length, 'list');
  assert.equal(removed.text, '  second');
  const throughLineBreak = toggleBlock('  + first\nsecond', 0, 10, 'list');
  assert.deepEqual([throughLineBreak.text, throughLineBreak.to], ['  first', 9]);
  assert.equal(toggleBlock(value, 0, value.length, 'table'), null);
  assert.equal(blockMarked('- one\n- two', 0, 11, 'list'), true);
  assert.equal(blockMarked('- one\ntwo', 0, 9, 'list'), false);
});

test('the pressed state reads the source around the selection', () => {
  assert.deepEqual(sourceFormats('**bold**', 2, 6), ['bold']);
  assert.deepEqual(sourceFormats('*lean*', 1, 5), ['italic']);
  assert.deepEqual(sourceFormats('~~gone~~', 2, 6), ['strike']);
  assert.deepEqual(sourceFormats('- one\n- two', 0, 11), ['list']);
  assert.deepEqual(sourceFormats('1. one\n2. two', 0, 13), ['ordered']);
  assert.deepEqual(sourceFormats('> quoted', 2, 8), ['quote']);
  assert.deepEqual(sourceFormats('plain text', 0, 10), []);
});
