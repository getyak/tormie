'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

async function openConversation(page) {
  await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
  await page.locator('[data-card-nav="conversation"]').click();
}

// Synthetic route fixtures exercise presentation without provider or private data.
test('phone capture remains an inviting card and opens its same mounted draft on focus', async t => {
  const { page, calls } = await workspace(t, { count: 12, viewport: { width: 390, height: 844 } });
  const capture = page.locator('.capture');
  const input = page.getByLabel('Record text', { exact: true });
  await input.evaluate(node => { window.originalCompactInput = node; });
  const box = await capture.boundingBox();
  assert.ok(box.height >= 128 && box.height <= 260, `idle capture uses ${box.height}px; expected an inviting adaptive writing card`);
  assert.equal(await page.locator('#saveCapture').isVisible(), true, 'the card shows its Save action before typing');
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'empty Save cannot imply a saveable original');
  assert.equal(await page.locator('#askAfterSave').isVisible(), false, 'empty draft has no actionable model preference');
  assert.equal(await page.locator('#aiPreferenceNote').isVisible(), false);
  assert.equal(await capture.locator('tormie-companion:visible').count(), 0);
  assert.equal(await capture.getByText('New note', { exact: true }).isVisible(), false);
  assert.equal(await capture.locator('.composer-shortcut:visible').count(), 0);
  assert.match(await input.getAttribute('aria-keyshortcuts'), /Meta\+Enter/);
  assert.equal(await page.getByRole('button', { name: 'Record voice', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Add files', exact: true }).isVisible(), true);
  await input.focus();
  assert.equal((await capture.boundingBox()).height,box.height,'focus marks the retained writer without moving its actions');
  assert.equal(await input.evaluate(node => node === window.originalCompactInput), true);
  assert.equal(await page.locator('#saveCapture').isDisabled(), true, 'empty focused input still cannot save');
  await page.locator('#sidebar-toggle').focus();
  assert.ok((await capture.boundingBox()).height <= 260, 'an empty blurred input returns to the compact card');
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('typed words keep the feedback choice and its scope visible through blur and view changes', async t => {
  const { page, calls } = await workspace(t, { count: 3, viewport: { width: 390, height: 844 } });
  const input = page.getByLabel('Record text', { exact: true });
  await input.fill('Synthetic words saved with an explicit visible preference.');
  assert.equal(await page.locator('#saveCapture').isVisible(), true);
  assert.equal(await page.locator('#askAfterSave').isVisible(), true);
  assert.equal(await page.locator('#askAfterSave').isChecked(), true, 'the existing visible preference default is retained');
  assert.equal(await page.locator('#aiPreferenceNote').isVisible(), true);
  assert.match(await page.locator('#aiPreferenceNote').innerText(), /typed.*after saving/i);
  await page.locator('#askAfterSave').uncheck();
  await page.locator('#sidebar-toggle').focus();
  assert.equal(await page.locator('#askAfterSave').isVisible(), true, 'blur cannot hide a dispatch preference with a saveable typed draft');
  const saveInView = await page.locator('#saveCapture').evaluate(button => {
    const bounds = button.closest('.capture').getBoundingClientRect(), box = button.getBoundingClientRect();
    return box.top >= bounds.top && box.bottom <= bounds.bottom && box.bottom <= innerHeight;
  });
  assert.equal(saveInView, true, 'ordinary typed capture keeps Save in view');
  await openConversation(page);
  await page.locator('#closeConversation').click();
  assert.equal(await input.inputValue(), 'Synthetic words saved with an explicit visible preference.');
  assert.equal(await page.locator('#askAfterSave').isVisible(), true);
  assert.equal(await page.locator('#askAfterSave').isChecked(), false);
  await input.fill('  \n ');
  await page.locator('#sidebar-toggle').focus();
  assert.equal(await page.locator('#askAfterSave').isVisible(), false);
  assert.equal(await page.locator('#saveCapture').isVisible(), true);
  assert.equal(await page.locator('#saveCapture').isDisabled(), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('media-only capture expands with Save while model preference stays inert', async t => {
  const { page, calls } = await workspace(t, { count: 0, viewport: { width: 390, height: 844 } });
  await page.locator('#attachmentInput').setInputFiles({ name: 'Synthetic original.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic original bytes.') });
  assert.equal(await page.locator('#attachmentPreview').isVisible(), true);
  assert.equal(await page.locator('#saveCapture').isVisible(), true);
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
  assert.equal(await page.locator('#askAfterSave').isVisible(), false);
  assert.equal(await page.locator('#aiPreferenceNote').isVisible(), false);
  await page.locator('#attachmentPreview').getByRole('button', { name: 'Remove', exact: true }).click();
  await page.locator('#sidebar-toggle').focus();
  assert.ok((await page.locator('.capture').boundingBox()).height <= 260);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('idle conversation keeps attachment access and a disabled Send until there is content', async t => {
  const { page, calls } = await workspace(t, { count: 0, viewport: { width: 390, height: 844 } });
  await openConversation(page);
  const composer = page.locator('.chat-input-wrap');
  assert.ok((await composer.boundingBox()).height <= 148, 'focused conversation reserves a short editable line and one attachment/send row');
  assert.equal(await page.locator('#sendButton').isVisible(), true);
  assert.equal(await page.locator('#sendButton').isEnabled(), false);
  assert.equal(await page.getByRole('button', { name: 'Add chat attachments', exact: true }).isVisible(), true);
  assert.equal(await composer.locator('tormie-companion:visible').count(), 0);
  assert.equal(await composer.getByText('Message', { exact: true }).isVisible(), false);
  assert.equal(await composer.locator('.composer-shortcut:visible').count(), 0);
  const input = page.getByLabel('Conversation input', { exact: true });
  await input.fill('Synthetic unsent conversation.');
  assert.equal(await page.locator('#sendButton').isVisible(), true);
  assert.equal(await page.locator('#sendButton').isEnabled(), true);
  await page.locator('#sidebar-toggle').focus();
  assert.equal(await page.locator('#sendButton').isVisible(), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

async function captureVisibility(page) {
  return page.evaluate(() => {
    const visible = node => {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height || box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) return false;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
          const bounds = parent.getBoundingClientRect();
          if (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) return false;
        }
      }
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !!hit && (node === hit || node.contains(hit));
    };
    const preference = document.getElementById('askAfterSave');
    return {
      save: visible(document.getElementById('saveCapture')),
      preference: visible(preference),
      scope: visible(document.getElementById('aiPreferenceNote')),
      input: visible(document.getElementById('captureInput')),
      checked: preference.checked,
    };
  });
}

for (const height of [280, 320]) {
  test(`typed capture keeps feedback scope beside clickable Save in a ${height}px window`, async t => {
    const { page, records } = await workspace(t, { count: 3, viewport: { width: 390, height } });
    const original = `Synthetic short-window note ${height}.`;
    assert.equal(await page.locator('#recordSearch').isVisible(), true, 'the persistent search header shares the short viewport');
    await page.locator('#queryInput').fill('note 2.');
    await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 1);
    await page.getByLabel('Record text', { exact: true }).fill(original);
    assert.deepEqual(await captureVisibility(page), { save: true, preference: true, scope: true, input: true, checked: true }, 'enabled typed Save and its feedback scope must fit together without clipping the field');
    await page.locator('#sidebar-toggle').focus();
    await page.locator('.capture').evaluate(node => { node.scrollTop = node.scrollHeight; });
    const ready = await captureVisibility(page);
    assert.equal(ready.save && ready.preference && ready.scope, true, 'scrolling toward Save cannot remove its feedback choice or scope');
    const save = await page.locator('#saveCapture').boundingBox();
    await page.mouse.click(save.x + save.width / 2, save.y + save.height / 2);
    await page.waitForFunction(() => document.querySelector('#captureInput').value === '' && document.querySelector('#captureStatus').textContent.includes('Saved to your account.'));
    assert.equal(records[0].text, original, 'the tested on-screen Save coordinate saves the original');
  });
}

test('long previews cannot scroll feedback away before keyboard saving in a short window', async t => {
  const { page, records } = await workspace(t, { count: 3, viewport: { width: 390, height: 280 } });
  const original = 'Synthetic keyboard-save note with a long preview.';
  await page.getByLabel('Record text', { exact: true }).fill(original);
  await page.locator('#voicePreview').evaluate(node => {
    node.hidden = false;
    node.textContent = 'Synthetic local preview. '.repeat(200);
  });
  // Try every scroll surface, including the outer capture and the preview.
  await page.locator('.capture').evaluate(node => {
    for (const target of [node, ...node.querySelectorAll('*')]) if (target.scrollHeight > target.clientHeight) target.scrollTop = target.scrollHeight;
  });
  const scrolled = await captureVisibility(page);
  assert.equal(scrolled.save && scrolled.preference && scrolled.scope, true, 'the action and privacy scope remain together after preview scrolling');
  await page.locator('#sidebar-toggle').focus();
  await page.getByLabel('Record text', { exact: true }).focus();
  const keyboardReady = await captureVisibility(page);
  assert.equal(keyboardReady.input && keyboardReady.preference && keyboardReady.scope, true, 'keyboard saving has a visible text field and scope');
  await page.getByLabel('Record text', { exact: true }).press('Control+Enter');
  await page.waitForFunction(() => document.querySelector('#captureInput').value === '');
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  assert.equal(records[0].text, original);
});
