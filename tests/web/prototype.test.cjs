'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const artifacts = path.resolve(__dirname, '../../.local/web-tests');
const fixtures = path.join(__dirname, 'fixtures');
let server, browser, baseURL;

before(async () => {
  const { createPreviewServer } = await import('../../scripts/serve.mjs');
  server = createPreviewServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseURL = `http://127.0.0.1:${server.address().port}/?demo=1`;
  await mkdir(artifacts, { recursive: true });
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function openPrototype(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 }, acceptDownloads: true, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'browser must not report script errors'));
  await page.goto(baseURL);
  await page.locator('#record-r1').waitFor();
  return { page, context };
}
async function selectExcerpt(page, phrase) {
  await page.locator('#record-r1 .record-body p').evaluate((element, text) => {
    const node = element.firstChild;
    const start = node.textContent.indexOf(text);
    if (start < 0) throw new Error('Synthetic selection text missing');
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  }, phrase);
  await page.getByRole('button', { name: 'Reference selected text', exact: true }).click();
}

// These are fresh acceptance checks against migrated source, not historical counts.
test('fresh namespace and synthetic English interface', async t => {
  const { page } = await openPrototype(t);
  await page.evaluate(() => localStorage.setItem('mori-web-v3', JSON.stringify({ records: [{ id: 'old-private', text: 'LEGACY_SENTINEL' }] })));
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  assert.equal(await page.title(), 'Tormie · Records');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.locator('[data-record]').count(), 9);
  assert.ok(!(await page.locator('body').innerText()).includes('LEGACY_SENTINEL'));
  assert.equal(await page.locator('#storageLabel').innerText(), 'Sample data · simulated AI');
  assert.equal(await page.getByText('Sample data · simulated AI', { exact: true }).count(), 1);
  assert.equal(await page.locator('.prototype-footer').isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Open menu', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Open Tormie profile', exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), /page-pal companion/);
  assert.match(await page.locator('#dialogBody').innerText(), /No model or microphone is connected/);
});

test('references do not send and reuse existing version context', async t => {
  const { page } = await openPrototype(t);
  await page.locator('#record-r1').click();
  assert.equal(await page.locator('.message.user').count(), 1);
  assert.equal(await page.locator('.context-item').count(), 1);
  await page.locator('#record-r1').click();
  assert.equal(await page.locator('.context-item').count(), 1);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  assert.equal(await page.locator('.message.user').count(), 2);
  assert.equal(await page.locator('.context-item').count(), 0);
  await page.locator('#record-r1').click();
  assert.equal(await page.locator('.message.user').count(), 2);
  assert.equal(await page.locator('.context-item').count(), 0);
  assert.match(await page.locator('#toast').innerText(), /existing reference/);
});

test('excerpt provenance survives editing the original', async t => {
  const { page } = await openPrototype(t);
  const excerpt = 'I want to leave some time unplanned.';
  await selectExcerpt(page, excerpt);
  assert.equal(await page.locator('.context-item p').innerText(), excerpt);
  assert.equal(await page.locator('.message.user').count(), 1);
  await page.getByRole('textbox', { name: 'Conversation input', exact: true }).fill('Return to this sentence.');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  assert.match(await page.locator('.sent-source').innerText(), /version 1 · excerpt/);
  await page.getByRole('button', { name: 'Manage record at 09:41', exact: true }).click();
  await page.getByRole('button', { name: 'Edit original', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Edit original', exact: true });
  const original = await editor.inputValue();
  await editor.fill(original + '\nA synthetic revision.');
  await page.getByRole('button', { name: 'Save new version', exact: true }).click();
  await page.locator('.sent-source').click();
  assert.equal(await page.locator('#dialogTitle').innerText(), 'Referenced original · version 1');
  assert.match(await page.locator('#dialogBody').innerText(), /Current original · version 2/);
  assert.equal(await page.locator('#dialogBody .original-content').first().innerText(), original);
  await page.screenshot({ path: path.join(artifacts, 'version-provenance.png') });
});

test('capture and conversation drafts stay independent across reload', async t => {
  const { page } = await openPrototype(t);
  await page.getByRole('button', { name: 'Write a note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Record text', exact: true }).fill('Synthetic capture draft.');
  await page.getByRole('button', { name: 'Close record input', exact: true }).click();
  await page.getByRole('button', { name: 'Voice note', exact: true }).click();
  await page.getByRole('button', { name: 'Stop voice demo', exact: true }).click();
  const capture = page.getByRole('textbox', { name: 'Record text', exact: true });
  assert.match(await capture.inputValue(), /^Synthetic capture draft\.\n\[Synthetic transcript\]/);
  await page.getByRole('textbox', { name: 'Conversation input', exact: true }).fill('Synthetic conversation draft.');
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  await page.locator('#recordList [data-record]').first().waitFor();
  assert.match(await capture.inputValue(), /^Synthetic capture draft\./);
  assert.equal(await page.getByRole('textbox', { name: 'Conversation input', exact: true }).inputValue(), 'Synthetic conversation draft.');
  await capture.fill('Synthetic record saved on purpose.');
  await capture.press('Control+Enter');
  assert.match(await page.locator('#recordList').innerText(), /Synthetic record saved on purpose/);
  assert.equal(await page.locator('.message.user').count(), 1);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  await page.getByText('Synthetic record saved on purpose.', { exact: true }).waitFor();
  assert.match(await page.locator('#recordList').innerText(), /Synthetic record saved on purpose/);
  assert.equal(await page.getByRole('textbox', { name: 'Conversation input', exact: true }).inputValue(), 'Synthetic conversation draft.');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).records.length), 10);
});

test('capture and explicit edits preserve original whitespace and previous versions', async t => {
  const { page } = await openPrototype(t);
  const original = '\n  Synthetic words with deliberate spaces.  \n\n';
  await page.getByRole('button', { name: 'Write a note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Record text', exact: true }).fill(original);
  await page.getByRole('textbox', { name: 'Record text', exact: true }).press('Control+Enter');
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  const record = page.locator('[data-record]').filter({ hasText: 'Synthetic words with deliberate spaces.' });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).records[0]);
  assert.equal(saved.text, original);
  await record.getByRole('button', { name: /^Manage record at/ }).click();
  await page.getByRole('button', { name: 'Edit original', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Edit original', exact: true });
  assert.equal(await editor.inputValue(), original, 'opening the editor must preserve a leading newline');
  const revision = '\n  Explicit synthetic edit.  \n';
  await editor.fill(revision);
  await page.getByRole('button', { name: 'Save new version', exact: true }).click();
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  const updated = await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).records[0]);
  assert.equal(updated.text, revision);
  assert.equal(updated.history[0].text, original);
  assert.equal(updated.version, 2);
});

test('interpretations require review and preserve their sources', async t => {
  const { page } = await openPrototype(t);
  const original = await page.locator('#record-r1 .record-body p').innerText();
  await page.locator('#record-r1').click();
  await page.getByRole('button', { name: 'Draft an interpretation', exact: true }).click();
  assert.equal(await page.locator('.proposal').count(), 1);
  assert.equal(await page.locator('.message.user').count(), 1);
  await page.getByRole('button', { name: 'Review draft', exact: true }).click();
  await page.getByRole('textbox', { name: 'Interpretation draft', exact: true }).fill('A synthetic interpretation I chose to edit.');
  await page.getByRole('button', { name: 'Review later', exact: true }).click();
  await page.locator('#dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Review draft', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Interpretation draft', exact: true }).inputValue(), 'A synthetic interpretation I chose to edit.');
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  assert.equal(await page.locator('.memory-card').count(), 2);
  assert.match(await page.locator('.memory-card').first().innerText(), /Reviewed by you · local/);
  assert.match(await page.locator('.memory-card').last().innerText(), /Sample interpretation · unconfirmed/);
  await page.locator('.memory-card').first().getByRole('button', { name: 'Correct interpretation', exact: true }).click();
  await page.getByRole('textbox', { name: 'Corrected interpretation', exact: true }).fill('A corrected synthetic interpretation.');
  await page.getByRole('button', { name: 'Save correction', exact: true }).click();
  assert.equal(await page.locator('#record-r1 .record-body p').innerText(), original);
  await page.locator('.memory-card').first().getByRole('button', { name: 'Edit history', exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), /A synthetic interpretation I chose to edit/);
});

test('local attachments retain separate identities and original bytes', async t => {
  const { page } = await openPrototype(t);
  await page.locator('#fileInput').setInputFiles([path.join(fixtures, 'original-one.txt'), path.join(fixtures, 'original-two.txt')]);
  await page.waitForFunction(() => document.querySelectorAll('.file-tile').length === 4);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  const record = page.locator('[data-record]').filter({ hasText: 'original-one.txt' });
  await record.click();
  assert.match(await page.locator('#contextTray').innerText(), /Attachment: original-one.txt · content not read/);
  await record.getByRole('button', { name: /^Manage record at/ }).click();
  await page.getByRole('button', { name: 'View original and versions', exact: true }).click();
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download original file', exact: true }).click();
  const download = await waiting;
  const output = path.join(artifacts, 'downloaded-original.txt');
  await download.saveAs(output);
  assert.equal(download.suggestedFilename(), 'original-one.txt');
  assert.deepEqual(await readFile(output), await readFile(path.join(fixtures, 'original-one.txt')));
  assert.equal(await page.evaluate(async () => (await indexedDB.databases()).some(db => db.name === 'tormie-web-v1-files')), true);
});

test('a cached page reopens and saves records while actually offline', async t => {
  const { page, context } = await openPrototype(t);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.getByRole('button', { name: 'Sample data · simulated AI', exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), /This page is cached for offline reopening/);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const cacheNames = await page.evaluate(() => caches.keys());
  assert.ok(cacheNames.some(name => name.startsWith('tormie-web-v1:')));
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  assert.equal(await page.title(), 'Tormie · Records');
  await page.getByRole('button', { name: 'Write a note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Record text', exact: true }).fill('Synthetic note saved while offline.');
  await page.getByRole('textbox', { name: 'Record text', exact: true }).press('Control+Enter');
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  assert.match(await page.locator('#recordList').innerText(), /Synthetic note saved while offline/);
  assert.equal(await page.locator('#storageLabel').innerText(), 'Sample data · simulated AI · offline');
  await context.setOffline(false);
});

test('English layouts fit narrow and wide windows with usable inputs', async t => {
  const { page } = await openPrototype(t);
  for (const width of [1512, 390, 320, 1920]) {
    await page.setViewportSize({ width, height: width < 900 ? 844 : 982 });
    await page.screenshot({ path: path.join(artifacts, `records-${width}.png`) });
    const dimensions = await page.evaluate(() => ({
      actual: document.documentElement.scrollWidth,
      available: innerWidth,
      overflow: [...document.querySelectorAll('body *')].filter(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.width > 0 && bounds.right > innerWidth + 1;
      }).map(element => element.id || element.className).slice(0, 12)
    }));
    assert.ok(dimensions.actual <= dimensions.available, `${width}px record layout overflow: ${JSON.stringify(dimensions)}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open conversation', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Conversation input', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Send message', exact: true }).isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(artifacts, 'conversation-390.png') });
  await page.getByRole('button', { name: 'Close conversation', exact: true }).last().click();
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.locator('.memory-source').first().click();
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Return to interpretation', exact: true }).isVisible(), true);
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).click();
  assert.equal(await page.locator('#memoryView').isVisible(), true);
});
