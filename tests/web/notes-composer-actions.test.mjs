import test from 'node:test';
import assert from 'node:assert/strict';
import { webkit } from 'playwright';
import { fixture } from '../../apps/macos-prototype/tests/helpers/mac-surface.mjs';

// A signed-in Mac with the AppKit bridge and writing sessions exposes all
// three actions together. Testing either capability alone misses collisions.
function nativeBridge() {
  window.writerRequests = [];
  window.webkit = { messageHandlers: { tormie: { postMessage(message) {
    if (message.kind === 'window') window.writerRequests.push(message.action);
    const detail = { id: message.id, ok: true, shortcuts: [] };
    queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result', { detail })));
  } } } };
}

function measureActions(panel) {
  const card = panel.getBoundingClientRect();
  const documentBox = panel.querySelector('.capture-document').getBoundingClientRect();
  const targets = [...panel.querySelectorAll('[data-draft-chat],.mac-composer-float,.mac-composer-close')]
    .filter(button => button.getClientRects().length);
  const boxes = targets.map(button => button.getBoundingClientRect());
  const problems = [];
  for (const [index, button] of targets.entries()) {
    const box = boxes[index];
    const name = button.getAttribute('aria-label');
    if (!name || box.width < 44 || box.height < 44) problems.push([name, 'small or unnamed']);
    if (box.left < card.left || box.right > card.right || box.top < card.top || box.bottom > card.bottom)
      problems.push([name, 'outside the card']);
    if (index && (boxes[index - 1].right > box.left || boxes[index - 1].top !== box.top))
      problems.push([name, 'overlapping or misaligned']);
    if (documentBox.top < box.bottom && documentBox.right > box.left)
      problems.push([name, 'over the scrolling document']);
    for (const x of [box.left + 4, box.left + box.width / 2, box.right - 4]) {
      if (!button.contains(document.elementFromPoint(x, box.top + box.height / 2)))
        problems.push([name, 'intercepted click']);
    }
  }
  return { problems, count: targets.length, width: documentBox.width, stacked: documentBox.top >= boxes[0]?.bottom };
}

test('Mac Notes keeps distinct draft, float and close targets when the writing column shrinks', async t => {
  const { page, errors } = await fixture(t, webkit, {
    desktop: true, native: true, signedIn: true, initScript: nativeBridge,
    capabilities: { writing_sessions: true, conversation_context_management: true },
  });
  const panel = page.locator('.mac-note-composer');
  const editor = panel.locator('[data-capture-editor] [contenteditable=true]:visible').first();
  const line = 'Synthetic draft. 窗口缩小时，长句和链接应该自然换行。';
  // Changing tracks must also recalculate the natural height in WebKit.
  await page.setViewportSize({ width: 600, height: 820 });
  await editor.fill(line.repeat(8));
  await page.setViewportSize({ width: 480, height: 820 });
  const body = panel.locator('.capture-document');
  assert.ok(await body.evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  const draft = line.repeat(40);
  await editor.fill(draft);
  const star = panel.getByRole('button', { name: 'Draft chat', exact: true });
  await star.waitFor();
  for (const width of [1200, 600, 480, 320, 1200]) {
    await page.setViewportSize({ width, height: 440 });
    const layout = await panel.evaluate(measureActions);
    assert.equal(layout.count, 3);
    assert.deepEqual(layout.problems, [], `window ${width}: ${JSON.stringify(layout.problems)}`);
    if (width === 320) assert.ok(layout.stacked && layout.width > 240);
    if (width === 1200) assert.equal(layout.stacked, false);
  }
  // A companion pane can narrow the column without resizing the window.
  await page.locator('[data-mac-notes-capture]').evaluate(el => { el.style.maxWidth = '390px'; });
  const split = await panel.evaluate(measureActions);
  assert.deepEqual(split.problems, []);
  assert.ok(split.stacked);
  await star.focus();
  // On macOS, plain Tab may skip buttons when full keyboard access is off.
  await page.keyboard.press(process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  assert.ok(await panel.locator('.mac-composer-float').evaluate(el => el === document.activeElement));
  assert.equal(await editor.innerText(), draft);
  await panel.locator('.mac-composer-float').click();
  assert.deepEqual(await page.evaluate(() => window.writerRequests), ['floatWriter']);
  await panel.locator('.mac-composer-close').click();
  await page.locator('[data-capture-rest]').click();
  assert.equal(await editor.innerText(), draft);
  assert.deepEqual(errors, []);
});
