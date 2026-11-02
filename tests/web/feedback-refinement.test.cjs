'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');
const { refreshRecords } = require('./helpers/ui.cjs');

test('record failure retains the reading flow and offers a local recovery surface', async t => {
  const { page } = await workspace(t, { count: 2 });
  // Keep the synthetic outage until the user retries. A one-request failure can
  // heal through normal background polling before Playwright clicks the button.
  await page.route('**/api/v1/records?**', async route => {
    if (await page.evaluate(() => window.syntheticRecordsRetry === true)) return route.fallback();
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic records temporarily unavailable.' } }) });
  });
  await page.evaluate(() => document.addEventListener('click', event => {
    if (event.target.closest('#retryRecords')) window.syntheticRecordsRetry = true;
  }, true));
  await refreshRecords(page);
  await page.getByText('Your records are still here.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-record]').count(), 2);
  assert.equal(await page.locator('#recordsError .recovery-feedback-icon').count(), 1);
  assert.equal(await page.locator('#connectionAlert').isVisible(), false, 'one read failure is not repeated in a global banner');
  await page.getByRole('button', { name: 'Try records again', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#recordsError').hidden);
});

test('device save failure retains typed words and offers a real retry without a saved pose', async t => {
  const { page, calls, records } = await workspace(t, { count: 0 });
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    window.syntheticOriginalTransaction = original;
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[1] === 'readwrite') throw new DOMException('Synthetic device quota', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  const original = 'Synthetic words retained on a failed device commit.';
  await page.getByLabel('Record text', { exact: true }).fill(original);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Not saved yet.', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Record text', { exact: true }).inputValue(), original);
  assert.equal(await page.getByRole('button', { name: 'Try saving again', exact: true }).isVisible(), true);
  assert.notEqual(await page.locator('#liveCaptureCompanion').getAttribute('state'), 'saved');
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  await page.evaluate(() => { IDBDatabase.prototype.transaction = window.syntheticOriginalTransaction; });
  await page.getByRole('button', { name: 'Try saving again', exact: true }).click();
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  assert.equal(records.filter(record => record.text === original).length, 1, 'retry delivers exactly one retained original');
});
