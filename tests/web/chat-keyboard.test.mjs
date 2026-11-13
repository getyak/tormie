import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatKeyboard } from '../../apps/web/chat-keyboard.mjs';

function key(overrides = {}) {
  return { key: 'Enter', timeStamp: 1000, target: {}, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; }, ...overrides };
}

test('chat Enter sends once; Shift and Alt preserve a newline and existing command shortcuts still send', () => {
  const sent = [];
  const keyboard = createChatKeyboard({ onSend: () => sent.push('Synthetic message') });
  for (const modifiers of [{}, { metaKey: true }, { ctrlKey: true }]) {
    const event = key(modifiers);
    assert.equal(keyboard.keyDown(event), true);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.propagationStopped, true);
  }
  assert.deepEqual(sent, ['Synthetic message', 'Synthetic message', 'Synthetic message']);
  for (const modifiers of [{ shiftKey: true }, { shiftKey: true, metaKey: true }, { altKey: true }, { key: 'a' }]) {
    const event = key(modifiers);
    assert.equal(keyboard.keyDown(event), false);
    assert.equal(event.defaultPrevented, false);
  }
  assert.equal(sent.length, 3);
});

test('held Enter and unavailable input never submit or add an unintended newline', () => {
  let available = true, sends = 0;
  const keyboard = createChatKeyboard({ onSend: () => sends++, canSend: () => available });
  for (const overrides of [{ repeat: true }, { target: { disabled: true } }, { target: { readOnly: true } }, { target: { matches: selector => selector === ':disabled' } }]) {
    const event = key(overrides);
    assert.equal(keyboard.keyDown(event), true);
    assert.equal(event.defaultPrevented, true);
  }
  available = false;
  assert.equal(keyboard.keyDown(key()), true);
  assert.equal(sends, 0);
  available = true;
  keyboard.keyDown(key());
  assert.equal(sends, 1);
});

test('IME confirmation and the trailing Safari Enter preserve the draft until a deliberate send', () => {
  let composing = false, sends = 0;
  const keyboard = createChatKeyboard({ onSend: () => sends++, isComposing: () => composing });
  for (const overrides of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = key(overrides);
    assert.equal(keyboard.keyDown(event), false);
    assert.equal(event.defaultPrevented, false);
  }
  composing = true;
  assert.equal(keyboard.keyDown(key()), false);
  composing = false;
  keyboard.compositionStart();
  assert.equal(keyboard.composing, true);
  assert.equal(keyboard.keyDown(key()), false);
  keyboard.compositionEnd({ timeStamp: 1000 });
  assert.equal(keyboard.composing, false);
  const trailing = key({ timeStamp: 1001 });
  assert.equal(keyboard.keyDown(trailing), false);
  assert.equal(trailing.defaultPrevented, false);
  assert.equal(sends, 0);
  keyboard.keyDown(key({ timeStamp: 1100 }));
  assert.equal(sends, 1);
  keyboard.compositionStart();
  keyboard.reset();
  keyboard.keyDown(key({ timeStamp: 1101 }));
  assert.equal(sends, 2);
});

test('mention selection owns Enter before the chat send shortcut', () => {
  let mentionOpen = true, sends = 0;
  const keyboard = createChatKeyboard({ onSend: () => sends++, ownsEnter: () => mentionOpen });
  const selecting = key();
  assert.equal(keyboard.keyDown(selecting), false);
  assert.equal(selecting.defaultPrevented, false);
  mentionOpen = false;
  assert.equal(keyboard.keyDown(key({ defaultPrevented: true })), false);
  assert.equal(sends, 0);
  keyboard.keyDown(key());
  assert.equal(sends, 1);
});
