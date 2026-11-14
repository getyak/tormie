'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');
const { refreshRecords } = require('./helpers/ui.cjs');

const count = (page, expected) => page.waitForFunction(n => document.querySelectorAll('[data-record]').length === n, expected);
const approachEnd = page => page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; });

test('scrolling prefetches and appends without replacing cards, selection or the reading position', async t => {
  const f = await workspace(t, { count: 120 });
  const { page } = f;
  await page.locator('#captureInput').fill('Synthetic unsent capture.');
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  let requests = 0;
  await f.context.route('**/api/v1/records?*', async route => {
    if (new URL(route.request().url()).searchParams.get('cursor') !== '50') return route.fallback();
    requests++; started(); await gate; return route.fallback();
  });
  await approachEnd(page);
  await Promise.race([waiting, new Promise((_, reject) => setTimeout(() => reject(new Error('No automatic continuation request')), 3000))]);
  const before = await page.evaluate(() => {
    const scroller = document.querySelector('#recordScroller');
    const card = [...document.querySelectorAll('[data-record]')].find(node => node.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top);
    window.syntheticReadingCard = card;
    const words = card.querySelector('.record-body p').firstChild, selection = getSelection(), range = document.createRange();
    range.setStart(words, 0); range.setEnd(words, 9); selection.removeAllRanges(); selection.addRange(range);
    return { top: scroller.scrollTop, y: card.getBoundingClientRect().top, selection: selection.toString() };
  });
  assert.equal(await page.locator('[data-record]').count(), 50);
  assert.equal(await page.locator('#recordList').getAttribute('aria-busy'), null);
  release(); await count(page, 100);
  const after = await page.evaluate(() => ({ connected: window.syntheticReadingCard.isConnected, top: document.querySelector('#recordScroller').scrollTop, y: window.syntheticReadingCard.getBoundingClientRect().top, selection: getSelection().toString() }));
  assert.equal(after.connected, true); assert.equal(after.selection, before.selection);
  assert.ok(Math.abs(after.top - before.top) < 2); assert.ok(Math.abs(after.y - before.y) < 2);
  assert.equal(requests, 1);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic unsent capture.');
  assert.equal(await page.getByRole('button', { name: 'Older →', exact: true }).count(), 0);
  await approachEnd(page); await count(page, 120);
  const anchor = await page.locator('[data-record]').nth(110).evaluate(node => { window.syntheticRefreshAnchor = node; return node.getBoundingClientRect().top; });
  f.records.unshift({ ...f.records[0], id: 'synthetic-new-head', text: 'Synthetic new arrival.', captured_at: '2026-11-14T00:00:00Z' });
  await refreshRecords(page); await count(page, 121);
  assert.equal(await page.locator('[data-record]').first().getAttribute('data-record'), f.records[0].id);
  assert.ok(Math.abs(await page.evaluate(() => window.syntheticRefreshAnchor.getBoundingClientRect().top) - anchor) < 2, 'head refresh retains the reading anchor');
  await page.screenshot({ path: path.resolve('.local/web-tests/continuous-records.png') });
});

test('a failed continuation keeps the feed and waits for an explicit footer retry', async t => {
  const f = await workspace(t, { count: 70 }); let requests = 0, fail = true, movedHead = false;
  await f.context.route('**/api/v1/records?*', route => {
    if (!new URL(route.request().url()).searchParams.has('cursor')) return movedHead ? route.fulfill({ json: { records: f.records.slice(0,50), total: 71, next_cursor: 'changed-keyset-cursor' } }) : route.fallback();
    requests++;
    return fail ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic page unavailable.' } }) }) : route.fulfill({ json: { records: f.records.slice(50), total: 71, next_cursor: null } });
  });
  await approachEnd(f.page);
  await f.page.getByRole('button', { name: 'Try loading more notes', exact: true }).waitFor();
  assert.equal(await f.page.locator('[data-record]').count(), 50);
  const before = requests;
  f.records.unshift({ ...f.records[0], id: randomUUID(), captured_at: '2026-11-14T00:00:00Z', text: 'Synthetic new head during an outage.' }); movedHead = true;
  await refreshRecords(f.page);
  await f.page.waitForFunction(() => document.querySelector('#recordCount').textContent === '71 records');
  await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop -= 10; node.dispatchEvent(new Event('scroll')); });
  assert.equal(requests, before, 'refresh and scroll cannot spin on a failed cursor');
  fail = false;
  await f.page.getByRole('button', { name: 'Try loading more notes', exact: true }).click();
  await count(f.page, 71);
  await f.page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.equal(requests, before + 1);
  assert.equal(await f.page.locator('#pageControls').isVisible(), false);
});

test('overlapping pages deduplicate and a repeated cursor stops automatic requests', async t => {
  const f = await workspace(t, { count: 120 }); let requests = 0;
  await f.context.route('**/api/v1/records?*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    if (!cursor) return route.fallback();
    requests++;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: f.records.slice(45, 95), total: 120, next_cursor: '50' }) });
  });
  await approachEnd(f.page);
  await f.page.getByRole('button', { name: 'Try loading more notes', exact: true }).waitFor();
  assert.equal(requests, 1);
  assert.equal(await f.page.locator('[data-record]').count(), 50, 'invalid page is not committed');
});

test('overlapping pages keep each original once and continue to the end on a narrow viewport', async t => {
  const f = await workspace(t, { count: 120, viewport: { width: 390, height: 844 } });
  await f.context.route('**/api/v1/records?*', route => {
    if (new URL(route.request().url()).searchParams.get('cursor') !== '50') return route.fallback();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records: f.records.slice(45, 95), total: 120, next_cursor: '95' }) });
  });
  await approachEnd(f.page); await count(f.page, 95);
  await approachEnd(f.page); await count(f.page, 120);
  assert.equal(await f.page.locator('[data-record]').evaluateAll(nodes => new Set(nodes.map(node => node.dataset.record)).size), 120);
  assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await f.page.screenshot({ path: path.resolve('.local/web-tests/continuous-records-phone.png') });
});

test('explicit refresh reconciles edits and deletions throughout the loaded range', async t => {
  const f = await workspace(t, { count: 120 });
  await approachEnd(f.page); await count(f.page, 100);
  await approachEnd(f.page); await count(f.page, 120);
  const changed = f.records[60]; changed.text = 'Synthetic older note revised elsewhere.'; changed.version++;
  await refreshRecords(f.page);
  await f.page.getByText(changed.text, { exact: true }).waitFor();
  f.records.splice(60, 1);
  await refreshRecords(f.page); await count(f.page, 119);
  assert.equal(await f.page.getByText(changed.text, { exact: true }).count(), 0);
  assert.ok(f.calls.filter(call => call.endpoint === '/records').every(call => call.query.limit === '50'));
});

test('a bounded refresh keeps a continuation when a large backdated import fills the middle', async t => {
  const f = await workspace(t, { count: 120 });
  await approachEnd(f.page); await count(f.page, 100);
  await approachEnd(f.page); await count(f.page, 120);
  const before = f.records[59];
  f.records.splice(60, 0, ...Array.from({ length: 200 }, (_, i) => ({ ...before, id: randomUUID(), text: `Synthetic middle import ${i}.`, captured_at: new Date(Date.parse(before.captured_at) - i - 1).toISOString() })));
  await refreshRecords(f.page);
  await count(f.page, 260);
  assert.equal(await f.page.locator('#pageControls').isVisible(), true, 'a bounded refill must retain its fresh continuation');
  await approachEnd(f.page);
  await count(f.page, 320);
  assert.equal(await f.page.locator('[data-record]').evaluateAll(nodes => new Set(nodes.map(node => node.dataset.record)).size), 320);
});

test('expanded feeds poll visible older work in batches within both API limits', async t => {
  const f = await workspace(t, { count: 120 }); let phase = 1;
  const requests = [], target = f.records[110];
  await f.context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { mode: 'server', providers: { email: true } }, capabilities: { record_activity: true, conversation_contexts: true } } }));
  await f.context.route('**/api/v1/record-activity?*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids').split(','); requests.push({ kind: 'activity', ids });
    return route.fulfill({ status: ids.length > 50 ? 400 : 200, json: { activity: [] } });
  });
  await f.context.route('**/api/v1/record-work?*', route => {
    const ids = new URL(route.request().url()).searchParams.get('record_ids').split(','); requests.push({ kind: 'work', ids });
    const work = ids.includes(target.id) ? [{ record_id: target.id, run_id: 'synthetic-work', agent_id: 'tormie', kind: 'feedback', status: 'complete', version: 1, text: `Synthetic older work phase ${phase}.` }] : [];
    return route.fulfill({ status: ids.length > 50 ? 400 : 200, json: { work } });
  });
  await f.page.reload(); await count(f.page, 50);
  await approachEnd(f.page); await count(f.page, 100);
  await approachEnd(f.page); await count(f.page, 120);
  await f.page.getByText('Synthetic older work phase 1.', { exact: true }).waitFor({ state: 'attached' });
  phase = 2;
  await f.page.getByText('Synthetic older work phase 2.', { exact: true }).waitFor({ state: 'attached' });
  assert.ok(requests.some(call => call.kind === 'activity' && call.ids.includes(target.id)));
  assert.ok(requests.every(call => call.ids.length <= 50));
  assert.equal(await f.page.getByRole('button', { name: 'Work status unavailable · Retry', exact: true }).isVisible(), false);
});

test('retrying a failed search cannot retain the previous unfiltered suffix', async t => {
  const f = await workspace(t, { count: 120 });
  f.records.forEach((record, i) => { record.text = `Synthetic ${i < 70 ? 'cedar' : 'oak'} ${i}.`; });
  await f.page.reload(); await count(f.page, 50);
  await approachEnd(f.page); await count(f.page, 100);
  await approachEnd(f.page); await count(f.page, 120);
  let fail = true;
  await f.context.route('**/api/v1/records?*', route => {
    if (new URL(route.request().url()).searchParams.get('q') !== 'cedar' || !fail) return route.fallback();
    fail = false; return route.fulfill({ status: 503, json: { error: { message: 'Synthetic first search failed.' } } });
  });
  await f.page.locator('#queryInput').fill('cedar'); await f.page.locator('#recordsError').waitFor({ state: 'visible' });
  await refreshRecords(f.page);
  await f.page.waitForFunction(() => document.querySelector('#recordCount').textContent === '70 records');
  await approachEnd(f.page); await count(f.page, 70);
  assert.equal(await f.page.locator('[data-record]').filter({ hasText: 'oak' }).count(), 0);
});

test('clearing a tag selected during a pending search restores only that search', async t => {
  const f = await workspace(t, { count: 120 });
  f.records.forEach((record, i) => { record.text = `Synthetic ${i < 70 ? 'cedar' : 'oak'} ${i}. #Work`; record.tags = ['#Work']; });
  await f.page.reload(); await count(f.page, 50);
  await approachEnd(f.page); await count(f.page, 100);
  await approachEnd(f.page); await count(f.page, 120);
  let release, started, hold = true;
  const gate = new Promise(resolve => { release = resolve; }), waiting = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await f.context.route('**/api/v1/records?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('q') !== 'cedar' || query.has('tag') || !hold) return route.fallback();
    hold = false; started(); await gate; return route.fallback();
  });
  await f.page.locator('#queryInput').fill('cedar'); await waiting;
  await f.page.getByRole('button', { name: 'Filter by #Work', exact: true }).first().click();
  await f.page.waitForFunction(() => document.querySelector('#recordCount').textContent === '70 records');
  await f.page.getByRole('button', { name: 'Clear tag filter', exact: true }).click();
  await count(f.page, 50); await approachEnd(f.page); await count(f.page, 70);
  release();
  assert.equal(await f.page.locator('[data-record]').filter({ hasText: 'oak' }).count(), 0);
});

test('clearing a tag cannot briefly restore an acknowledged deletion from its saved feed', async t => {
  const f = await workspace(t, { count: 70 });
  f.records.forEach(record => { record.text += ' #Work'; record.tags = ['#Work']; });
  await f.context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { mode: 'server', providers: { email: true } }, capabilities: { record_trash: true, record_deletion: true, record_tags: true } } }));
  await f.context.route('**/api/v1/records/*', route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').at(-1), index = f.records.findIndex(record => record.id === id);
    f.records.splice(index,1);
    return route.fulfill({ json: { deleted: true, record_id: id, version: 1, deleted_at: '2026-11-14T00:00:00Z', expires_at: '2026-11-21T00:00:00Z' } });
  });
  await f.page.reload(); await count(f.page,50); await approachEnd(f.page); await count(f.page,70);
  await f.page.getByRole('button', { name: 'Filter by #Work', exact: true }).first().click(); await count(f.page,50);
  const card = f.page.locator('[data-record]').first(), id = await card.getAttribute('data-record');
  await card.locator('[data-card-menu]').click(); await f.page.getByRole('menuitem',{ name:'Delete',exact:true }).click();
  await f.page.locator(`[data-record="${id}"]`).waitFor({ state:'detached' });
  let release, started;
  const gate = new Promise(resolve => { release=resolve; }), waiting = new Promise(resolve => { started=resolve; }); t.after(() => release());
  await f.context.route('**/api/v1/records?*', async route => {
    if (new URL(route.request().url()).searchParams.has('tag')) return route.fallback();
    started(); await gate; return route.fallback();
  });
  await f.page.getByRole('button',{ name:'Clear tag filter',exact:true }).click(); await waiting;
  assert.equal(await f.page.locator(`[data-record="${id}"]`).count(),0);
  release();
});
