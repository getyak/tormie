import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCreativePackage, creativeSources, creativeCaptions } from '../src/creative-package.mjs';

const photographs = Object.fromEntries(['light','cafe','river'].map(key => [key, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB']));

test('the handoff package keeps exact originals and produces a standalone gallery from the same captions', () => {
  const before = structuredClone(creativeSources);
  const result = buildCreativePackage(undefined, undefined, photographs);
  assert.deepEqual(result.context.originals.map(item => [item.id, item.version, item.text]), creativeSources.map(item => [item.id, item.version, item.text]));
  for (const caption of creativeCaptions) assert.ok(result.html.includes(caption.text));
  assert.match(result.html, /<!doctype html>/);
  assert.equal((result.html.match(/<figure>/g) || []).length, 3);
  assert.ok(!/<script\b|https?:\/\/|<iframe\b/i.test(result.html));
  assert.deepEqual(creativeSources, before);
});

test('originals and captions remain inert in the exported gallery', () => {
  const sources = creativeSources.map(source => ({ ...source, text: source.text + '<script>alert(1)</script>' }));
  const captions = creativeCaptions.map(caption => ({ ...caption, text: '<img src=x onerror=alert(1)>' }));
  const result = buildCreativePackage(sources, captions, photographs);
  assert.ok(!/<script\b|<img src=x/i.test(result.html));
  assert.match(result.html, /&lt;script&gt;/);
  assert.match(result.html, /&lt;img/);
  assert.ok(result.context.originals[0].text.endsWith('<script>alert(1)</script>'));
});


test('gallery export embeds three photographs and rejects network or active image payloads', () => {
  const result = buildCreativePackage(undefined, undefined, photographs);
  assert.equal((result.html.match(/src="data:image/g) || []).length, 3);
  assert.ok(!result.html.includes('/assets/photo-essay/'));
  assert.throws(() => buildCreativePackage(), /photographs are required/);
  assert.throws(() => buildCreativePackage(undefined, undefined, {...photographs, light:'javascript:alert(1)'}), /photographs are required/);
});
