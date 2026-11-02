'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

const view = (page, name) => page.locator(`[data-workspace-view="${name}"]`);
const visibleView = page => page.locator('#workspace').getAttribute('data-view');
const waitForView = (page, expected) => page.waitForFunction(value => document.getElementById('workspace')?.dataset.view === value, expected);

test('duplicate viewport notifications do not close a newly opened navigation drawer', async t => {
  const { page } = await workspace(t, { viewport: { width: 390, height: 844 } });
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.locator('[data-card-nav="conversation"]').waitFor({ state: 'visible' });
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
    window.visualViewport?.dispatchEvent(new Event('resize'));
  });
  assert.equal(await page.locator('[data-card-nav="conversation"]').isVisible(), true);
  await page.locator('[data-card-nav="conversation"]').click();
  assert.equal(await visibleView(page), 'chat');
});

test('duplicate media-query notifications preserve a new drawer while queued crossings close it', async t => {
  const { page } = await workspace(t, { viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.syntheticCardQueries = [];
    window.matchMedia = query => {
      const result = original(query);
      if (query === '(min-width: 1200px)') window.syntheticCardQueries.push(result);
      return result;
    };
  });
  await page.reload();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  const conversation = page.locator('[data-card-nav="conversation"]');
  await conversation.waitFor({ state: 'visible' });
  await page.evaluate(() => {
    const query = window.syntheticCardQueries[0];
    query.dispatchEvent(new MediaQueryListEvent('change', { media: query.media, matches: query.matches }));
  });
  assert.equal(await conversation.isVisible(), true, 'an already-applied media state cannot undo the new open intent');
  await page.evaluate(() => {
    const query = window.syntheticCardQueries[0];
    query.dispatchEvent(new MediaQueryListEvent('change', { media: query.media, matches: !query.matches }));
    query.dispatchEvent(new MediaQueryListEvent('change', { media: query.media, matches: query.matches }));
  });
  assert.equal(await conversation.isVisible(), false, 'a real queued breakpoint round trip still closes the drawer');
});

test('records lead on first visit and an intentional reference opens an adjacent conversation', async t => {
  const { page, calls, messages } = await workspace(t, { count: 2 });
  assert.equal(await page.locator('#conversationPane').isVisible(), false, 'conversation is initially closed');
  assert.equal(await page.locator('.records-pane').isVisible(), true);
  await referenceRecord(page);
  assert.equal(await visibleView(page), 'split');
  assert.equal(await page.locator('#conversationPane').isVisible(), true);
  assert.equal(await page.locator('.records-pane').isVisible(), true);
  assert.equal(await page.locator('#chatInput').evaluate(node => node === document.activeElement), true);
  assert.equal(messages.length, 0);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'layout and references do not dispatch');
});

test('view controls preserve both mounted drafts and reading position while moving focus visibly', async t => {
  const { page } = await workspace(t, { count: 35 });
  await page.locator('#captureInput').fill('Synthetic unsaved record.');
  const position = await page.locator('#recordScroller').evaluate(node => { node.scrollTop = 420; return node.scrollTop; });
  await page.evaluate(() => { window.syntheticCaptureNode = document.getElementById('captureInput'); });
  await chooseView(page, 'chat');
  assert.equal(await page.locator('.records-pane').isVisible(), false);
  assert.equal(await page.locator('#chatInput').evaluate(node => node === document.activeElement), true);
  await page.locator('#chatInput').fill('Synthetic unsent question.');
  await chooseView(page, 'split');
  assert.equal(await visibleView(page), 'split');
  await page.locator('#closeConversation').click();
  assert.equal(await visibleView(page), 'records');
  assert.equal(await page.locator('#recordScroller').evaluate(node => node.scrollTop), position);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic unsaved record.');
  assert.equal(await page.evaluate(() => window.syntheticCaptureNode === document.getElementById('captureInput')), true);
  assert.equal(await page.evaluate(() => !!document.activeElement?.getClientRects().length), true, 'closing never leaves focus in a hidden pane');
  await chooseView(page, 'chat');
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic unsent question.');
});

test('pane width has bounded pointer, keyboard and non-drag choices', async t => {
  const { page } = await workspace(t);
  await chooseView(page, 'split');
  const separator = page.getByRole('separator', { name: 'Resize records and conversation' });
  const initial = Number(await separator.getAttribute('aria-valuenow'));
  await separator.focus();
  await page.keyboard.press('ArrowLeft');
  assert.ok(Number(await separator.getAttribute('aria-valuenow')) < initial);
  await openWorkspaceOptions(page); await page.getByLabel('Records width', { exact: true }).selectOption('50');
  const records = await page.locator('.records-pane').boundingBox();
  const conversation = await page.locator('#conversationPane').boundingBox();
  assert.ok(Math.abs(records.width - conversation.width) < 4, 'balanced choice allocates equal pane widths');
  const handle = await separator.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 30);
  await page.mouse.down();
  await page.mouse.move(30, handle.y + 30);
  await page.mouse.up();
  assert.ok((await page.locator('.records-pane').boundingBox()).width >= 439);
  await page.setViewportSize({ width: 1101, height: 960 });
  await separator.focus();
  await page.keyboard.press('End');
  assert.ok((await page.locator('#conversationPane').boundingBox()).width >= 359);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('small windows keep the active surface and a manual close remains closed after expansion', async t => {
  const { page } = await workspace(t, { viewport: { width: 390, height: 844 } });
  await page.locator('#captureInput').fill('Synthetic phone draft.');
  await referenceRecord(page);
  assert.equal(await visibleView(page), 'chat');
  await page.locator('#chatInput').fill('Synthetic phone question.');
  await page.setViewportSize({ width: 1440, height: 960 });
  await waitForView(page, 'split');
  assert.equal(await visibleView(page), 'split', 'reference becomes adjacent when there is room');
  await page.locator('#chatInput').focus();
  await page.setViewportSize({ width: 1099, height: 960 });
  await waitForView(page, 'chat');
  assert.equal(await visibleView(page), 'chat', 'the active conversation remains available');
  await page.locator('#closeConversation').click();
  assert.equal(await visibleView(page), 'records');
  await page.setViewportSize({ width: 1920, height: 960 });
  await waitForView(page, 'records');
  assert.equal(await page.locator('#conversationPane').isVisible(), false);
  await page.setViewportSize({ width: 320, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic phone draft.');
  await chooseView(page, 'chat');
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic phone question.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('session preference remembers only layout and browse records returns to visible search', async t => {
  const { page } = await workspace(t, { count: 0 });
  await chooseView(page, 'split');
  await openWorkspaceOptions(page); await page.getByLabel('Records width', { exact: true }).selectOption('70');
  const chosen = await page.evaluate(() => JSON.parse(sessionStorage.getItem('tormie:workspace-layout:v1')));
  assert.ok(chosen.ratio >= .5 && chosen.ratio <= .7, 'the stored preference respects actual minimum pane widths');
  await page.reload();
  await page.locator('#recordList').waitFor();
  assert.equal(await visibleView(page), 'split');
  const stored = await page.evaluate(() => ({ local: localStorage.length, session: Object.fromEntries(Object.entries(sessionStorage)) }));
  assert.equal(stored.local, 0);
  assert.deepEqual(JSON.parse(stored.session['tormie:workspace-layout:v1']), chosen);
  await chooseView(page, 'chat');
  await page.getByRole('button', { name: 'Browse records', exact: true }).click();
  assert.equal(await visibleView(page), 'records');
  assert.equal(await page.locator('#queryInput').evaluate(node => node === document.activeElement), true);
});
