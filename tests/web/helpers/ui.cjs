'use strict';

async function openWorkspaceOptions(page) {
  const options = page.locator('#workspaceOptions');
  if (!await options.evaluate(node => node.open)) await options.locator('summary').click();
}
async function chooseView(page, view) {
  if (view === 'chat' && await page.locator('.card-workspace').count()) {
    const toggle = page.locator('.card-navigation-toggle');
    // CSS adopts the viewport before queued resize handlers update the sidebar.
    // Use the compact control's state, not a stale desktop-sidebar snapshot.
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') {
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    }
    await page.locator('[data-card-nav="conversation"]').click();
    return;
  }
  if (view !== 'chat') await openWorkspaceOptions(page);
  await page.locator(`[data-workspace-view="${view}"]`).click();
}
async function refreshRecords(page) {
  await openWorkspaceOptions(page);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
}
async function openSearch(page) {
  if (await page.locator('.card-workspace').count()) {
    if (!await page.locator('#recordsPane').isVisible()) await chooseView(page, 'records');
    await page.locator('#queryInput').focus();
    return;
  }
  if (!await page.locator('#recordSearch').isVisible()) await page.getByRole('button', { name: 'Search records', exact: true }).click();
}
async function referenceRecord(page, index = 0) {
  if (!await page.locator('#recordsPane').isVisible()) await chooseView(page, 'records');
  await page.locator('[data-record]').nth(index).locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Reference', exact: true }).click();
  await page.locator('#conversationPane').waitFor({ state: 'visible' });
}
async function openOriginal(page, index = 0) {
  if (!await page.locator('#recordsPane').isVisible()) await chooseView(page, 'records');
  await page.locator('[data-record]').nth(index).locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Open original', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'visible' });
}
module.exports = { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal };
