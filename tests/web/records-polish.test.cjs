'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');

// Browser transport acceptance with synthetic records only; no private records or provider calls.
test('card timestamps use the displayed local day and original text preserves whitespace', async t => {
  const f = await workspace(t, { count: 3, timezoneId: 'America/Los_Angeles' });
  f.records[0].captured_at = '2026-10-31T00:15:00Z'; // Oct 30, 17:15 locally.
  f.records[1].captured_at = '2026-10-30T23:45:00Z'; // Same local day, different UTC day.
  f.records[2].captured_at = '2026-10-30T01:00:00Z'; // Oct 29, 18:00 locally.
  f.records[0].text = '\n  Synthetic first line.\n\n    Indented second line.  \n';
  await f.page.reload();
  await f.page.locator('[data-record]').first().waitFor();
  assert.equal(await f.page.locator('.connected-date').count(), 0, 'dates belong inside cards rather than an external rail');
  assert.deepEqual(await f.page.locator('.card-record-time').allTextContents(), ['Oct 30 · 17:15', 'Oct 30 · 16:45', 'Oct 29 · 18:00']);
  const row = f.page.locator('[data-record]').first();
  await row.locator('[data-card-menu]').click();await f.page.getByRole('menuitem',{name:'Edit',exact:true}).click();assert.equal(await row.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),f.records[0].text);await row.getByRole('button',{name:'Cancel editing',exact:true}).click();
  await row.locator('.record-body').waitFor();assert.match(await row.locator('.record-body').innerText(),/Synthetic first line/);
  assert.equal(await row.locator('time').textContent(), 'Oct 30 · 17:15');
  assert.equal(await row.locator('time').getAttribute('datetime'), '2026-10-31T00:15:00Z');
  assert.match(await row.locator('time').getAttribute('title'), /October 30, 2026/);
  assert.equal(await row.evaluate(node => !!(node.querySelector('.record-body').compareDocumentPosition(node.querySelector('time')) & Node.DOCUMENT_POSITION_PRECEDING)), true);
  assert.doesNotMatch(await row.innerText(), /version 1|Imported from flomo/);
});

test('long notes have full original access and attachment-only records identify files without fetching media', async t => {
  const f = await workspace(t, { count: 2, viewport: { width: 320, height: 844 } });
  f.records[0].text = 'Synthetic long note.\n' + 'A quiet original line. '.repeat(120) + '\nExact ending.';
  f.records[1].text = '';
  f.records[1].kind = 'image';
  const filename = 'Synthetic original ' + 'wide-name-'.repeat(18) + '.png';
  f.records[1].assets = [{ filename, mime_type: 'image/png', url: 'https://invalid.example/synthetic-original.png' }];
  const external = [];
  f.page.on('request', request => { if (request.url().includes('invalid.example')) external.push(request.url()); });
  await f.page.reload();
  await openOriginal(f.page);
  assert.equal(await f.page.locator('#dialogBody .original-content').first().textContent(), f.records[0].text);
  await f.page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await f.page.locator('#accountDialog').waitFor({ state: 'hidden' });
  const attachment = f.page.locator('[data-record]').nth(1);
  assert.match(await attachment.innerText(), /Synthetic original/);
  assert.match(await attachment.innerText(), /Image/);
  await attachment.getByRole('button', { name: /^Inspect attachment:/ }).click();
  await f.page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.equal(await f.page.locator('#dialogBody img, #dialogBody video, #dialogBody audio').count(), 0);
  assert.ok((await f.page.locator('#dialogBody').innerText()).includes(filename));
  assert.match(await f.page.locator('#dialogBody').innerText(), /original file unavailable/i);
  assert.deepEqual(external, []);
  assert.equal(await f.page.locator('#accountDialog').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await f.page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await f.page.locator('#accountDialog').waitFor({ state: 'hidden' });
  assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('compact unsent references retain immutable complete quotes through expansion, source opening and sending', async t => {
  const f = await workspace(t, { count: 1 });
  const original = 'Synthetic reference beginning.\n' + 'Full immutable source words. '.repeat(100) + '\nSnapshot ending.';
  f.records[0].text = original;
  await f.page.reload();
  await referenceRecord(f.page);
  const reference = f.page.locator('.context-item');
  assert.ok((await reference.locator('.reference-excerpt').textContent()).length < 400);
  assert.match(await f.page.locator('#contextTray').innerText(), /not sent/);
  assert.equal(f.messages.length, 0);
  await reference.getByRole('button', { name: 'Read full reference', exact: true }).click();
  await f.page.waitForFunction(() => document.querySelector('[data-toggle-reference]')?.getAttribute('aria-expanded') === 'true');
  assert.equal(await reference.locator('.reference-excerpt').textContent(), original);
  await reference.getByRole('button', { name: 'Show less', exact: true }).click();
  await reference.getByRole('button', { name: /^Open source(?: ·|$)/ }).click();
  await f.page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.equal(await f.page.locator('#dialogBody .original-content').first().textContent(), original);
  await f.page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await f.page.locator('#accountDialog').waitFor({ state: 'hidden' });
  f.records[0].text = 'A later server-side edit.';
  f.records[0].version = 2;
  await f.page.locator('#chatInput').fill('Synthetic question about the selected snapshot.');
  await f.page.getByRole('button', { name: 'Send', exact: true }).click();
  await f.page.locator('.message.user').waitFor();
  const sent = f.calls.find(call => call.endpoint === '/messages' && call.method === 'POST');
  assert.equal(sent.body.sources[0].quote, original);
  assert.equal(sent.body.sources[0].version, 1);
  assert.equal(sent.body.sources[0].coordinate, 'original_text');
});

test('sent sources expose distinguishable snapshots and reopen the cited version after edits', async t => {
  const f = await workspace(t, { count: 2, viewport: { width: 900, height: 960 } });
  const [first, second] = f.records;
  const firstSnapshot = 'Synthetic cedar walk.\nEarlier exact source.';
  first.text = firstSnapshot;
  second.text = 'Synthetic harbor morning.';
  f.messages.push({ id: randomUUID(), role: 'assistant', text: 'Synthetic source-based reply.\nA separate line.', sources: [
    { record_id: first.id, version: 1, quote: firstSnapshot },
    { record_id: second.id, version: 1, quote: second.text }
  ] });
  await f.page.reload();
  await openOriginal(f.page);
  await f.page.getByRole('button', { name: 'Edit as new version', exact: true }).click();
  await f.page.getByLabel('Original words', { exact: true }).fill('Synthetic newer revision.');
  await f.page.getByRole('button', { name: 'Save new version', exact: true }).click();
  await f.page.getByRole('heading', { name: 'Original · version 2', exact: true }).waitFor();
  await f.page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await f.page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await chooseView(f.page, 'chat');
  const trigger = f.page.locator('.message.assistant').getByRole('button', { name: '2 sources', exact: true });
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await trigger.click();
  const preview = f.page.getByRole('dialog', { name: 'Sources', exact: true });
  const sources = preview.locator('.source-preview-entry');
  assert.match(await sources.nth(0).innerText(), /Synthetic cedar walk/);
  assert.match(await sources.nth(1).innerText(), /Synthetic harbor morning/);
  // Each grouped entry names the layer and the exact version it previews.
  assert.equal(await sources.nth(0).locator('.source-preview-kind').textContent(), 'Original');
  assert.equal(await sources.nth(0).locator('.source-preview-version').textContent(), 'v1');
  assert.equal(await sources.nth(1).locator('.source-preview-version').textContent(), 'v1');
  await sources.nth(0).getByRole('button', { name: 'Open original' }).click();
  await f.page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.equal(await f.page.locator('#dialogBody .original-content').first().textContent(), firstSnapshot);
});

test('original detail announces loading and recovers in place, then reference moves focus outside the closed dialog', async t => {
  const f = await workspace(t, { count: 1 });
  let completeFirstRead;
  await f.page.route('**/api/v1/records/' + f.records[0].id, route => new Promise(resolve => {
    completeFirstRead = async () => { await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic source temporarily unavailable.' } }) }); resolve(); };
  }), { times: 1 });
  await openOriginal(f.page);
  await f.page.getByRole('dialog').getByRole('status').waitFor({ timeout: 2500 });
  await completeFirstRead();
  await f.page.getByRole('dialog').getByText('Synthetic source temporarily unavailable.', { exact: true }).waitFor();
  await f.page.getByRole('button', { name: 'Try again', exact: true }).click();
  await f.page.getByRole('button', { name: 'Reference this version', exact: true }).click();
  await f.page.locator('#accountDialog').waitFor({ state: 'hidden' });
  assert.equal(await f.page.locator('#accountDialog').evaluate(node => node.open), false);
  assert.equal(await f.page.evaluate(() => document.activeElement.id), 'chatInput');
  assert.equal(f.messages.length, 0);
  await f.page.getByRole('button', { name: 'Remove reference 1', exact: true }).click();
  await f.page.locator('.context-item').waitFor({ state: 'detached' });
  assert.equal(await f.page.locator('.context-item').count(), 0);
});

test('empty conversation has a concrete browse-records action without sending the draft', async t => {
  const f = await workspace(t, { count: 0, viewport: { width: 390, height: 844 } });
  await chooseView(f.page, 'chat');
  await f.page.locator('#chatInput').fill('Synthetic unsent draft.');
  await f.page.evaluate(() => { window.browseEvents = 0; document.addEventListener('tormie:browse-records', () => window.browseEvents++); });
  await f.page.getByRole('button', { name: 'Browse records', exact: true }).click({ timeout: 2500 });
  assert.equal(await f.page.evaluate(() => window.browseEvents), 1);
  assert.equal(await f.page.locator('#chatInput').inputValue(), 'Synthetic unsent draft.');
  assert.equal(f.calls.filter(call => call.endpoint === '/messages' && call.method === 'POST').length, 0);
  assert.equal(await f.page.locator('#pageControls button').count(), 0);
});
