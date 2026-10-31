'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

test('empty search offers a clear action and restores the original records', async t => {
  const { page } = await workspace(t, { count: 3 });
  await openSearch(page); await page.getByLabel('Search all your records').fill('synthetic missing phrase');
  await page.getByText('No matching records.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Clear search', exact: true }).first().click();
  await page.locator('[data-record]').first().waitFor();
  assert.equal(await page.locator('[data-record]').count(), 3);
  assert.equal(await page.getByLabel('Search all your records').inputValue(), '');
});

test('record read failure can be retried in the affected region', async t => {
  const { page } = await workspace(t, { count: 2 });
  await page.route('**/api/v1/records?**', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic records unavailable.' } }) }), { times: 1 });
  await refreshRecords(page);
  await page.getByText('Synthetic records unavailable.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Try records again', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#recordsError').hidden);
  assert.equal(await page.locator('[data-record]').count(), 2);
});

test('import is honestly described as instructions under account', async t => {
  const { page } = await workspace(t, { count: 1 });
  assert.equal(await page.locator('.pane-heading #importButton').count(), 0);
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Import instructions', exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), /Browser archive upload is not available/);
});

test('offline state tells users that device saving remains available', async t => {
  const { page, context } = await workspace(t, { count: 1 });
  await context.setOffline(true);
  await page.locator('#connectionAlert').waitFor();
  assert.match(await page.locator('#connectionAlert').innerText(), /device/);
  assert.doesNotMatch(await page.locator('#connectionAlert').innerText(), /saves need a connection/);
});

test('optional capture feedback remains visible without opening the conversation', async t => {
  const { page } = await workspace(t, { count: 0 });
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic original with an optional brief response.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Brief response unavailable/).waitFor();
  assert.match(await page.locator('#captureStatus').innerText(), /Saved to your account/);
  assert.equal(await page.locator('#conversationPane').isVisible(), false);
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
});

test('saved capture feedback opens only after choosing View response', async t => {
  const { page, messages } = await workspace(t, { count: 0 });
  await page.route('**/api/v1/records/*/feedback', route => {
    messages.push({ id: 'synthetic-brief-response', role: 'assistant', text: 'Synthetic brief response.', sources: [] });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ run: { id: 'synthetic-run', status: 'complete', message_id: 'synthetic-brief-response' } }) });
  });
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic original for a completed response.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'View response', exact: true }).waitFor();
  assert.equal(await page.locator('#conversationPane').isVisible(), false);
  await page.getByRole('button', { name: 'View response', exact: true }).click();
  await page.getByText('Synthetic brief response.', { exact: true }).waitFor();
  assert.equal(await page.locator('#conversationPane').isVisible(), true);
});
