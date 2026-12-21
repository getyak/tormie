'use strict';

async function openWorkspaceOptions(page) {
  const options = page.locator('#workspaceOptions');
  if (!await options.evaluate(node => node.open)) await options.locator('summary').click();
}
async function chooseView(page, view) {
  await openWorkspaceOptions(page);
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
  await page.getByRole('menuitem', { name: 'Reference in conversation', exact: true }).click();
  await page.locator('#conversationPane').waitFor({ state: 'visible' });
}
async function openOriginal(page, index = 0) {
  if (!await page.locator('#recordsPane').isVisible()) await chooseView(page, 'records');
  await page.locator('[data-record]').nth(index).locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'visible' });
}
async function showAgentReplies(page) {
  await page.locator('[data-note-filter-toggle]').click();
  const replies = page.getByRole('checkbox', { name: 'Show Agent replies' });
  await replies.check();
  await replies.press('Escape');
}
module.exports = { showAgentReplies, openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal };
