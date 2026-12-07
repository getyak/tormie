'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

const noWrites = calls => calls.filter(call => call.method === 'POST' || call.method === 'PATCH');

test('scrolling the independent conversation preserves a note menu and its original version', async t => {
  const { page, records, calls } = await workspace(t, { count: 2 });
  await require('./helpers/ui.cjs').chooseView(page, 'split');
  await page.locator('#messageScroller').evaluate(node => {
    const content = document.createElement('p');
    content.textContent = 'Synthetic conversation content.';
    content.style.height = '3000px';
    node.replaceChildren(content);
  });
  await page.locator('[data-card-menu]').first().click();
  const menu = page.getByRole('menu', { name: 'Note actions', exact: true });
  await menu.waitFor({ state: 'visible' });
  await page.locator('#messageScroller').evaluate(node => new Promise(resolve => {
    node.addEventListener('scroll', () => requestAnimationFrame(resolve), { once: true });
    node.scrollTop = 120;
  }));
  assert.equal(await menu.isVisible(), true, 'a reply scrolling in another pane cannot dismiss note actions');
  await menu.getByRole('menuitem', { name: 'More', exact: true }).click();
  await page.locator('#messageScroller').evaluate(node => new Promise(resolve => {
    node.addEventListener('scroll', () => requestAnimationFrame(resolve), { once: true });
    node.scrollTop = 240;
  }));
  await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.locator('#accountDialog .original-content').waitFor();
  assert.equal(await page.locator('#accountDialog .original-content').innerText(), records[0].text);
  assert.equal(noWrites(calls).length, 0);
});

test('actions on a card brought into view remain open until reading actually scrolls again', async t => {
  const { page } = await workspace(t, { count: 18, viewport: { width: 1280, height: 720 } });
  const trigger = page.locator('[data-card-menu]').nth(14);
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Note actions' });
  await menu.waitFor({ state: 'visible' });
  await menu.getByRole('menuitem', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.locator('#accountDialog .original-content').waitFor();
  assert.match(await page.locator('#accountDialog .original-content').innerText(), /Synthetic imported note 15/);
  await page.locator('#closeDialog').click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await trigger.click();
  await menu.waitFor({ state: 'visible' });
  await page.locator('#recordScroller').evaluate(node => { node.scrollTop -= 60; });
  await menu.waitFor({ state: 'hidden' });
});

// All records and accounts in this suite come from the synthetic transport helper.
test('card workspace gives navigation, search and capture a stable place before saved notes', async t => {
  const { page, calls } = await workspace(t, { count: 8 });
  assert.equal(await page.locator('.card-sidebar').isVisible(), true);
  assert.equal(await page.locator('[data-card-nav="records"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('heading', { name: 'All records', exact: true }).isVisible(), false);
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#searchRecordsButton').isVisible(), true);
  assert.equal(await page.locator('[data-record].card-record').count(), 8);
  assert.equal(await page.locator('[data-record] .record-time-button, [data-record] [data-reference]').count(), 0);
  assert.equal(await page.locator('[data-record] .card-record-time').count(), 8);
  assert.equal(await page.locator('.card-sidebar #recordCount').count(), 0, 'filtered count is not an account-wide statistic');
  const hierarchy = await page.evaluate(() => {
    const search = document.getElementById('recordSearch'), capture = document.querySelector('.capture'), scroller = document.getElementById('recordScroller');
    return { searchWithinCapture: capture.contains(search), captureBeforeNotes: !!(capture.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING), canvas: getComputedStyle(document.getElementById('application')).backgroundColor };
  });
  assert.equal(hierarchy.searchWithinCapture && hierarchy.captureBeforeNotes, true);
  assert.equal(hierarchy.canvas, 'rgb(241, 244, 237)');
  assert.equal(noWrites(calls).length, 0);
});

test('search stays visible when Escape clears the filter and shortcuts only focus it', async t => {
  const { page, calls } = await workspace(t, { count: 12 });
  await page.locator('#queryInput').fill('note 12.');
  await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 1);
  assert.equal(await page.getByRole('heading', { name: 'Search results', exact: true }).isVisible().catch(()=>false), false);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('[data-record]').length === 12);
  assert.equal(await page.getByRole('heading', { name: 'All records', exact: true }).isVisible(), false);
  assert.equal(await page.locator('#recordSearch').isVisible(), true);
  assert.equal(await page.locator('#queryInput').inputValue(), '');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  await page.locator('#accountButton').focus();
  await page.keyboard.press('/');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.locator('#captureInput').fill('Synthetic draft');
  await page.keyboard.press('/');
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic draft/');
  assert.equal(noWrites(calls).length, 0);
});

test('card actions inspect and reference exact originals without sending or replacing mounted drafts', async t => {
  const { page, calls, records, messages } = await workspace(t, { count: 2 });
  await page.locator('#captureInput').fill('Synthetic unsaved thought.');
  await page.evaluate(() => { window.syntheticCaptureNode = document.getElementById('captureInput'); });
  const trigger = page.locator('[data-card-menu]').first();
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Note actions' });
  await menu.waitFor({state:'visible'});assert.equal(await menu.isVisible(), true);
  assert.equal(await menu.getByRole('menuitem').count(), 12);
  await menu.getByRole('menuitem', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.locator('#accountDialog[open] .original-content').waitFor();
  assert.match(await page.locator('#accountDialog .original-content').innerText(), /Synthetic imported note 1/);
  await page.locator('#closeDialog').click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await trigger.click();
  await menu.getByRole('menuitem', { name: 'Reference in conversation', exact: true }).click();
  await page.locator('#contextTray').waitFor({ state: 'visible' });
  assert.equal(await menu.isVisible(), false);
  assert.equal(await page.locator('#contextTray [data-context-source]').count() || await page.locator('#contextTray .context-item').count(), 1);
  assert.equal(messages.length, 0);
  assert.equal(noWrites(calls).length, 0);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic unsaved thought.');
  assert.equal(await page.evaluate(() => window.syntheticCaptureNode === document.getElementById('captureInput')), true);
  assert.ok(calls.some(call => call.endpoint === '/records/' + records[0].id), 'inspection requests the selected original');
});

test('record menu supports keyboard dismissal, edge placement and resize cleanup', async t => {
  const { page } = await workspace(t, { count: 3, viewport: { width: 280, height: 280 } });
  const trigger = page.locator('[data-card-menu]').first();
  await trigger.scrollIntoViewIfNeeded();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Note actions' });
  await menu.waitFor({ state: 'visible' });
  const box = await menu.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 280, JSON.stringify(box));
  assert.ok(box.y >= 0 && box.y + box.height <= 280, JSON.stringify(box));
  assert.equal(await menu.getByRole('menuitem').first().evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('ArrowUp');
  assert.equal(await menu.locator('[role=menuitem]:not(:disabled)').last().evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(), false);
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  await trigger.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('compact navigation preserves account access and closes without leaving hidden focus', async t => {
  const { page, calls } = await workspace(t, { count: 2, viewport: { width: 390, height: 844 } });
  const alignment = await page.evaluate(() => ({ capture: document.querySelector('.capture').getBoundingClientRect().left, record: document.querySelector('[data-record]').getBoundingClientRect().left }));
  assert.ok(Math.abs(alignment.capture - alignment.record) <= 2, 'phone capture and saved cards share a reading edge');
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
  await toggle.click();
  assert.equal(await page.locator('.card-sidebar').isVisible(), true);
  await page.locator('[data-card-nav="conversation"]').click();
  assert.equal(await page.locator('#conversationPane').isVisible(), true);
  assert.equal(await page.locator('.card-sidebar').isVisible(), false);
  assert.equal(await page.evaluate(() => !!document.activeElement?.getClientRects().length), true);
  await toggle.click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.card-sidebar').isVisible(), false);
  assert.equal(await toggle.evaluate(node => node === document.activeElement), true);
  await toggle.click();
  await page.locator('[data-card-nav="records"]').focus();
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarMode==='desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.card-sidebar').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.card-sidebar').isVisible(), false);
  assert.equal(await page.evaluate(() => !!document.activeElement?.getClientRects().length), true);
  assert.equal(noWrites(calls).length, 0);
});

test('Edit as new version opens the selected original and retains an existing exact-version reference', async t => {
  const { page, calls, records } = await workspace(t, { count: 1 });
  const original = records[0].text;
  const trigger = page.locator('[data-card-menu]').first();
  const menu = page.getByRole('menu', { name: 'Note actions' });
  await trigger.click();
  await menu.getByRole('menuitem', { name: 'Reference in conversation', exact: true }).click();
  await page.locator('#contextTray').waitFor({ state: 'visible' });
  await page.locator('[data-card-nav="records"]').click();
  await trigger.click();
  await menu.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.locator('[data-inline-editor] textarea').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-inline-editor] textarea').inputValue(), original);
  assert.equal(noWrites(calls).length, 0, 'opening the editor cannot save an edit');
  await page.locator('[data-inline-editor] textarea').fill('Synthetic explicit new version.');
  await page.getByRole('button',{name:'Save edit',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-inline-editor]'));
  const write = calls.find(call => call.method === 'PATCH');
  assert.equal(write.endpoint, '/records/' + records[0].id);
  assert.equal(write.body.expected_version, 1);
  await page.locator('[data-card-nav="conversation"]').click();
  assert.match(await page.locator('#contextTray .context-source').innerText(), /version 1/);
  assert.equal(await page.locator('#contextTray .reference-excerpt').innerText(), original);
});
