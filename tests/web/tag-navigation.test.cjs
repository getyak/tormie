'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');

const tagLink = (page, tag) => page.getByRole('button', { name: 'Filter by ' + tag, exact: true });
const noWrites = calls => calls.filter(call => ['POST', 'PATCH', 'DELETE'].includes(call.method));
async function reload(fixture) { await fixture.page.reload(); await fixture.page.locator('[data-record]').first().waitFor(); }
async function waitCount(page, count) { await page.waitForFunction(expected => document.querySelectorAll('[data-record]').length === expected, count); }
async function proof(page, label) {
  const directory = path.resolve('.private/tag-filter-20261101');
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${process.env.TORMIE_TEST_BROWSER || 'chromium'}-${label}.png`) });
}

test('inline tags preserve original text and filter complete server pages without opening or editing a note', async t => {
  const f = await workspace(t, { count: 70 });
  f.records.forEach((record, index) => { record.text = `Synthetic entry ${index}. #Work${index === 1 ? 'book' : index > 1 ? '/Project' : ''}`; record.tags = [index === 1 ? '#Workbook' : index > 1 ? '#Work/Project' : '#Work']; });
  await reload(f);
  assert.equal(await f.page.locator('[data-record]').first().locator('.record-body p').textContent(), f.records[0].text);
  await tagLink(f.page, '#Work').click();
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  await f.page.waitForFunction(() => document.getElementById('recordCount').textContent === '69 records');
  assert.equal(await f.page.locator('[data-record]').count(), 50);
  assert.equal(await f.page.locator('#accountDialog').isVisible(), false);
  assert.equal(await f.page.locator('#contextTray').isVisible(), false);
  assert.equal(noWrites(f.calls).length, 0);
  assert.ok(f.calls.some(call => call.endpoint === '/records' && call.query.tag === '#Work'));
  assert.equal(await f.page.getByText('Synthetic entry 1. #Workbook', { exact: true }).count(), 0);
  await proof(f.page, 'desktop');
  await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; });
  await waitCount(f.page, 69);
  assert.ok(f.calls.some(call => call.query.tag === '#Work' && call.query.cursor === '50'));
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await f.page.locator('#tagScope').waitFor({ state: 'hidden' });
  await f.page.waitForFunction(() => document.getElementById('recordCount').textContent === '70 records');
});

test('known longest tags and source punctuation do not turn URL fragments, headings or incomplete paths into links', async t => {
  const f = await workspace(t, { count: 1 });
  const original = '  #Work/Project #C++ #With space #旅行/计划，#未知🙂 https://example.test/?#Fragment mailto:person(#MailFragment www.example.test/?#WebFragment word#Joined # title #Work/ #Work//Bad <img src=x onerror=unsafe()>  ';
  f.records[0].text = original;
  f.records[0].tags = ['#Work', '#Work/Project', '#C++', '#With space', '#旅行/计划'];
  await reload(f);
  assert.deepEqual(await f.page.locator('.record-tag').allTextContents(), ['#Work/Project', '#C++', '#With space', '#旅行/计划', '#未知🙂']);
  await f.page.locator('.record-body').dblclick();assert.equal(await f.page.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),original);await f.page.getByRole('button',{name:'Cancel editing',exact:true}).click();
  assert.equal(await f.page.locator('.record-body img').count(), 0);
  await tagLink(f.page, '#C++').focus();
  await f.page.keyboard.press('Enter');
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  assert.ok(f.calls.some(call => call.query.tag === '#C++'));
  assert.equal(await f.page.locator('#accountDialog').isVisible(), false);
});

test('tag search intersects q and Clear restores the prior query and reading position', async t => {
  const f = await workspace(t, { count: 30, viewport: { width: 1280, height: 720 } });
  f.records.forEach((record, index) => { record.text = `Synthetic entry ${index}. #Work ${index % 2 ? 'cedar' : 'harbor'}`; record.tags = ['#Work']; });
  await reload(f);
  await f.page.locator('#queryInput').fill('Synthetic');
  await f.page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='Synthetic');
  await tagLink(f.page, '#Work').nth(8).scrollIntoViewIfNeeded();
  const oldScroll = await f.page.locator('#recordScroller').evaluate(node => node.scrollTop);
  await tagLink(f.page, '#Work').nth(8).click();
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  await f.page.locator('#queryInput').fill('cedar');
  await waitCount(f.page, 15);
  assert.ok(f.calls.some(call => call.query.tag === '#Work' && call.query.q === 'cedar'));
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await waitCount(f.page, 30);
  assert.equal(await f.page.locator('#queryInput').inputValue(), 'Synthetic');
  // Cached rows render before the refresh finishes restoring the reading position.
  await f.page.waitForFunction(expected => Math.abs(document.getElementById('recordScroller').scrollTop - expected) < 3, oldScroll);
  assert.ok(Math.abs(await f.page.locator('#recordScroller').evaluate(node => node.scrollTop) - oldScroll) < 3);
});

test('known imported tags retain significant spaces in their canonical filter path', async t => {
  const f = await workspace(t, { count: 1 });
  f.records[0].text = 'Synthetic #work  #work /child'; f.records[0].tags = ['#work ', '#work /child'];
  await reload(f);
  assert.deepEqual(await f.page.locator('.record-tag').evaluateAll(nodes => nodes.map(node => node.dataset.recordTag)), ['#work ', '#work /child']);
  await f.page.locator('.record-tag').first().click();
  await f.page.waitForFunction(() => document.getElementById('recordCount').textContent === '1 record');
  assert.ok(f.calls.some(call => call.query.tag === '#work '));
});

test('long Unicode tag scopes wrap on phones and a no-match result remains clearable', async t => {
  const f = await workspace(t, { count: 1, viewport: { width: 320, height: 844 } });
  const tag = '#旅行/一个很长但完整的合成标签用于检查窄屏阅读和键盘焦点🙂';
  f.records[0].text = `Synthetic quiet note. ${tag}`; f.records[0].tags = [tag];
  await reload(f);
  await tagLink(f.page, tag).click();
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  await f.page.waitForFunction(() => document.getElementById('recordCount').textContent === '1 record');
  assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await proof(f.page, 'phone');
  await f.page.locator('#queryInput').fill('no synthetic match');
  await f.page.getByText('No matching records.', { exact: true }).waitFor();
  assert.match(await f.page.locator('#recordList').innerText(), /No matching records/);
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await waitCount(f.page, 1);
});

test('a failed tag request never presents the previous unfiltered cards as tagged results', async t => {
  const f = await workspace(t, { count: 2 });
  f.records[0].text = 'Synthetic #Work'; f.records[0].tags = ['#Work'];
  await reload(f);
  await f.context.route('**/api/v1/records?*', async route => new URL(route.request().url()).searchParams.has('tag') ? route.abort('failed') : route.fallback());
  await tagLink(f.page, '#Work').click();
  await f.page.locator('#recordsError').waitFor({ state: 'visible' });
  assert.equal(await f.page.locator('[data-record]').count(), 0);
  assert.equal(await f.page.locator('#tagScope').isVisible(), true);
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await waitCount(f.page, 2);
});

test('an empty tag scope completes loading and a preview never invents a truncated tag', async t => {
  const f = await workspace(t, { count: 2 });
  f.records[0].text = 'Synthetic #Unindexed'; f.records[0].tags = [];
  f.records[1].text = 'x'.repeat(590) + ' #Complete/LongPath'; f.records[1].tags = ['#Complete/LongPath'];
  await reload(f);
  assert.deepEqual(await f.page.locator('.record-tag').allTextContents(), ['#Unindexed','#Complete/LongPath']);
  await tagLink(f.page, '#Unindexed').click();
  await f.page.getByText('No matching records.', { exact: true }).waitFor();
  assert.equal(await f.page.getByText('Loading records…', { exact: true }).count(), 0);
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await waitCount(f.page, 2);
  assert.equal(await f.page.locator('[data-record]').nth(1).locator('.record-body').innerText(),f.records[1].text);
  await tagLink(f.page, '#Complete/LongPath').click();
  await waitCount(f.page, 1);
  assert.equal(await f.page.locator('#accountDialog').isVisible(), false);
});

test('an older server that ignores the tag parameter cannot label all records as filtered', async t => {
  const f = await workspace(t, { count: 3 });
  f.records[0].text = 'Synthetic #Work'; f.records[0].tags = ['#Work'];
  await reload(f);
  await f.context.route('**/api/v1/records?*', async route => {
    if (!new URL(route.request().url()).searchParams.has('tag')) return route.fallback();
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: f.records, total: 3, next_cursor: null }) });
  });
  await tagLink(f.page, '#Work').click();
  await f.page.locator('#recordsError').waitFor({ state: 'visible' });
  assert.equal(await f.page.locator('[data-record]').count(), 0);
  assert.match(await f.page.locator('#recordsError').innerText(), /Tag filtering is not available/);
});

test('a late tag response cannot replace cleared results or survive sign-out', async t => {
  const f = await workspace(t, { count: 3 });
  f.records[0].text = 'Synthetic #Work'; f.records[0].tags = ['#Work'];
  await reload(f);
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  await f.context.route('**/api/v1/records?*', async route => {
    if (!new URL(route.request().url()).searchParams.has('tag')) return route.fallback();
    started(); await gate;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: [f.records[0]], total: 1, tag_scope: '#Work', next_cursor: null }) }).catch(() => {});
  });
  await tagLink(f.page, '#Work').click(); await waiting;
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await waitCount(f.page, 3);
  release();
  await f.page.waitForTimeout(100);
  assert.equal(await f.page.locator('#tagScope').isVisible(), false);
  assert.equal(await f.page.locator('[data-record]').count(), 3);
  await tagLink(f.page, '#Work').click();
  await waitCount(f.page, 1);
  assert.equal(await f.page.locator('#tagScope').isVisible(), true);
  await f.page.locator('#accountButton').click();
  await f.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await f.page.locator('#authForm').waitFor();
  await f.page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await f.page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await f.page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await waitCount(f.page, 3);
  assert.equal(await f.page.locator('#tagScope').isVisible(), false);
  await proof(f.page, 'desktop-cleared');
});

test('a pending search becomes the return scope when a tag is clicked before debounce', async t => {
  const f = await workspace(t, { count: 3 });
  f.records.forEach((record, index) => { record.text = `Synthetic ${index < 2 ? 'cedar' : 'harbor'} #Work`; record.tags = ['#Work']; });
  await reload(f);
  await f.page.locator('#queryInput').fill('cedar');
  await tagLink(f.page, '#Work').first().click();
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await f.page.locator('#tagScope').waitFor({ state: 'hidden' });
  assert.equal(await f.page.locator('#queryInput').inputValue(), 'cedar');
  await waitCount(f.page, 2);
});

test('a tag scope keeps the capture card while preserving its unsaved draft for Clear', async t => {
  const f = await workspace(t, { count: 1 });
  f.records[0].text = 'Synthetic #Work'; f.records[0].tags = ['#Work'];
  await reload(f);
  await f.page.locator('#captureInput').fill('Synthetic unsaved draft.');
  await f.page.locator('#captureInput').evaluate(node => { window.syntheticTagDraftNode = node; });
  await tagLink(f.page, '#Work').click();
  await f.page.locator('#tagScope').waitFor({ state: 'visible' });
  assert.equal(await f.page.locator('.capture').isVisible(), true);
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await f.page.locator('#tagScope').waitFor({ state: 'hidden' });
  assert.equal(await f.page.locator('.capture').isVisible(), true);
  assert.equal(await f.page.locator('#captureInput').inputValue(), 'Synthetic unsaved draft.');
  assert.equal(await f.page.locator('#captureInput').evaluate(node => node === window.syntheticTagDraftNode), true);
});

async function supersededPage(t, destination) {
  const f = await workspace(t, { count: 70 });
  f.records.forEach((record, index) => { record.text = `Synthetic ${index} #Work`; record.tags = ['#Work']; });
  await reload(f);
  await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; }); await waitCount(f.page, 70);
  await tagLink(f.page, '#Work').first().click(); await waitCount(f.page, 50);
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  await f.context.route('**/api/v1/records?*', async route => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has('tag') || !url.searchParams.has('cursor')) return route.fallback();
    started(); await gate;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: f.records.slice(50).map(record => ({ ...record, text: 'Stale forbidden page', version: 2 })), total: 70, tag_scope: '#Work', next_cursor: null }) }).catch(() => {});
  });
  await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; }); await waiting;
  if (destination === 'sign-out') {
    await f.page.locator('#accountButton').click(); await f.page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await f.page.locator('#authForm').waitFor();
    await f.page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
    await f.page.getByLabel('Password', { exact: true }).fill('synthetic-password');
    await f.page.getByRole('button', { name: 'Sign in', exact: true }).click(); await waitCount(f.page, 50);
    await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; }); await waitCount(f.page, 70);
  } else if (destination === 'search') {
    await f.page.locator('#queryInput').fill('Synthetic 3 #Work'); await waitCount(f.page, 1);
  } else {
    await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click(); await waitCount(f.page, 70);
  }
  release(); await f.page.waitForTimeout(150);
  assert.equal(await f.page.locator('[data-record]').count(), destination === 'search' ? 1 : 70);
  assert.equal(await f.page.getByText('Stale forbidden page', { exact: true }).count(), 0);
}
test('a retired continuation cannot roll back the restored unfiltered feed', t => supersededPage(t, 'clear'));
test('a retired continuation cannot enter a new search', t => supersededPage(t, 'search'));
test('a continuation from before sign-out cannot change the new session feed', t => supersededPage(t, 'sign-out'));
