import assert from 'node:assert/strict';
import test from 'node:test';
import {localizeVditorToolbar} from '../../apps/web/writing-editor.mjs';
import {translator} from '../../apps/web/interface-language.mjs';

const fakeButton = attrs => ({
  getAttribute(name) { return attrs[name] ?? null; },
  setAttribute(name, value) { attrs[name] = value; }
});

test('Vditor toolbar labels follow the interface language without dropping shortcut hints', () => {
  const bold = fakeButton({'data-type': 'bold', 'aria-label': 'Bold <⌘B>'});
  const quote = fakeButton({'data-type': 'quote', 'aria-label': 'Quote <⌘Q>'});
  const unknown = fakeButton({'data-type': 'fullscreen', 'aria-label': 'Fullscreen'});
  const host = {querySelector: selector => selector === '.vditor-toolbar' ? {
    querySelectorAll: selector => selector === '[data-type]' ? [bold, quote, unknown] : []
  } : null};
  localizeVditorToolbar(host, translator('zh-Hans'));
  assert.equal(bold.getAttribute('aria-label'), '加粗 <⌘B>');
  assert.equal(quote.getAttribute('aria-label'), '引用 <⌘Q>');
  assert.equal(unknown.getAttribute('aria-label'), 'Fullscreen');
  // Repeated relabelling keeps the shortcut suffix while returning to English.
  localizeVditorToolbar(host, translator('en'));
  assert.equal(bold.getAttribute('aria-label'), 'Bold <⌘B>');
  assert.equal(quote.getAttribute('aria-label'), 'Quote <⌘Q>');
  localizeVditorToolbar(null, translator('zh-Hans'));
});
