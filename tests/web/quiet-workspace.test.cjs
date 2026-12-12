'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');
const { chooseView, openSearch, openOriginal } = require('./helpers/ui.cjs');

test('reading starts with records and keeps optional controls behind deliberate entrances', async t => {
  const { page, calls } = await workspace(t, { count: 3 });
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#recordCount').isVisible(), false);
  assert.equal(await page.locator('#syncState').isVisible(), false);
  assert.equal(await page.locator('#refreshButton').isVisible(), false);
  assert.equal(await page.locator('#connectionAlert').isVisible(), false);
  assert.equal(await page.locator('#outboxSummary').isVisible(), false);
  assert.equal(await page.getByRole('heading', { name: 'All records', exact: true }).count(), 0);
  assert.equal(await page.locator('[data-record] [data-reference]').count(), 0);
  await openOriginal(page);
  await page.getByRole('button', { name: 'Reference this version', exact: true }).waitFor();
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'inspecting an original does not send or write');
});

test('Escape clears the always-visible search without leaving a delayed active filter', async t => {
  const { page } = await workspace(t, { count: 12 });
  await openSearch(page);
  assert.equal(await page.locator('#searchRecordsButton').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  await page.locator('#queryInput').fill('note 12.');
  await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 1);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 12);
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#queryInput').inputValue(), '');
  assert.equal(await page.locator('#searchRecordsButton').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);

  await openSearch(page);
  await page.locator('#queryInput').fill('note 8.');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350); // A dismissed delayed query must not reapply an invisible filter.
  assert.equal(await page.locator('[data-record]').count(), 12);
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
});

test('search shortcuts respect editing, composition and open dialogs', async t => {
  const { page } = await workspace(t, { count: 2 });
  await page.locator('#sidebar-toggle').focus();
  await page.keyboard.press('/');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');

  await page.locator('#captureInput').fill('Synthetic draft');
  await page.keyboard.press('/');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#captureInput').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic draft/');
  await page.locator('#sidebar-toggle').focus();
  await page.locator('#sidebar-toggle').evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, isComposing: true })));
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#sidebar-toggle').evaluate(node => node === document.activeElement), true);
  await page.locator('#sidebar-toggle').evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: '/', keyCode: 229, bubbles: true })));
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#sidebar-toggle').evaluate(node => node === document.activeElement), true);
  await page.locator('#accountButton').click();
  await page.keyboard.press('/');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#accountDialog').evaluate(node => node.open), true);
});

test('view options dismiss after action and keep focus on a usable surface', async t => {
  const { page } = await workspace(t, { count: 3 });
  const summary = page.locator('#workspaceOptions > summary');
  await summary.click();
  assert.equal(await page.locator('#recordCount').isVisible(), true);
  await page.locator('#refreshButton').click();
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
  assert.equal(await summary.evaluate(node => node === document.activeElement), true);

  await summary.click();
  await page.locator('[data-workspace-view="split"]').click();
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'split');
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
  assert.equal(await page.locator('#recordsPane').evaluate(node => node.contains(document.activeElement) && document.activeElement.getClientRects().length > 0), true);

  await summary.click();
  await page.locator('#recordsWidth').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
  assert.equal(await summary.evaluate(node => node === document.activeElement), true);

  await summary.click();
  await page.locator('.record-body p').first().click();
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
  assert.equal(await page.evaluate(() => {
    const node = document.activeElement;
    return !node.closest('#workspaceOptions') || node.matches('summary');
  }), true);
});

test('browsing records from conversation deliberately reveals search without a message', async t => {
  const { page, messages } = await workspace(t, { count: 0 });
  await chooseView(page, 'chat');
  await page.getByRole('button', { name: 'Browse records', exact: true }).click();
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  assert.equal(messages.length, 0);
});

test('search entrance reflects resize-driven visibility of a mounted split pane', async t => {
  const { page } = await workspace(t, { count: 2 });
  await openSearch(page);
  await page.locator('#queryInput').fill('Synthetic');
  await page.locator('#workspaceOptions > summary').click();
  await page.locator('[data-workspace-view="split"]').click();
  await page.locator('#chatInput').focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('#recordsPane').hidden);
  assert.equal(await page.locator('#searchRecordsButton').getAttribute('aria-expanded'), 'false');
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForFunction(() => !document.querySelector('#recordsPane').hidden);
  assert.equal(await page.locator('#searchRecordsButton').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#queryInput').inputValue(), 'Synthetic');
});

test('phone navigation stays compact and top capture precedes readable cards', async t => {
  const { page } = await workspace(t, { count: 4, viewport: { width: 320, height: 720 } });
  const bounds = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { toolbar: box('.toolbar').toJSON(), capture: box('.capture').toJSON(), content: box('.record-body p').toJSON(), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.ok(bounds.toolbar.height <= 64, 'the header is a single compact row');
  assert.ok(bounds.capture.bottom < bounds.content.top && bounds.content.top - bounds.capture.bottom < 120, 'the first card follows the top capture without a repeated date rail');
  assert.equal(bounds.overflow, false);
  const typography = await page.locator('.record-body p').first().evaluate(node => {
    const style = getComputedStyle(node);
    return { text: style.fontSize, sharedCard: style.getPropertyValue('--note-card-type-size').trim() };
  });
  assert.equal(typography.text, typography.sharedCard);
  assert.ok(parseFloat(typography.text) >= 15, 'note text remains readable at phone width');
  await page.locator('#workspaceOptions > summary').click();
  const panel = await page.locator('.workspace-options-panel').boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 320, 'the disclosed choices fit a narrow viewport');
  assert.equal(await page.locator('#refreshButton').isVisible(), true);
  await page.locator('#refreshButton').click();
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
});

test('short keyboard-width navigation has distinct non-overlapping primary targets', async t => {
  const { page } = await workspace(t, { count: 2, viewport: { width: 280, height: 280 } });
  const targets = await page.evaluate(() => ['#sidebar-toggle', '#workspaceOptions > summary'].map(selector => {
    const box = document.querySelector(selector).getBoundingClientRect(); return { selector, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  }));
  assert.ok(targets.every(target => target.left >= 0 && target.right <= 280));
  assert.ok(targets.slice(1).every((target, index) => target.left >= targets[index].right - 1), JSON.stringify(targets));
});

test('offline obligations stay visible outside the quiet options panel', async t => {
  const { page, context } = await workspace(t, { count: 2 });
  await context.setOffline(true);
  await page.locator('#connectionAlert').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#workspaceOptions').evaluate(node => node.open), false);
  assert.match(await page.locator('#connectionAlert').innerText(), /offline/i);
  await page.locator('#captureInput').fill('Synthetic offline note.');
  await page.locator('#askAfterSave').uncheck();
  await page.locator('#saveCapture').click();
  await page.locator('#outboxSummary').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#outboxSummary').evaluate(node => !node.closest('#workspaceOptions')), true);
});

test('sign-out removes document shortcuts owned by the replaced workspace', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.locator('#accountButton').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.locator('#authForm').waitFor();
  assert.equal(await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }), false, 'a disposed reading surface cannot intercept signed-out keyboard use');
});
