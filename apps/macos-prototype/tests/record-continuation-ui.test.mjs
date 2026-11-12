import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium, webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

const notes = (start, count, prefix = 'reading') => Array.from({length: count}, (_, index) => ({
  id: `${prefix}-${start + index}`, version: 1,
  text: `Synthetic ${prefix} note ${start + index}.\n\nAn original thought to read without interruption.`,
  createdAt: '2026-11-11T00:00:00Z', synthetic: true
}));
const tick = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const nearEnd = page => page.locator('#saved-notes').evaluate(node => {node.scrollTop = node.scrollHeight - node.clientHeight - 250;});
const anchor = page => page.locator('#saved-notes').evaluate(node => {
  const top = node.getBoundingClientRect().top;
  const row = [...node.querySelectorAll('[data-record]')].find(row => row.getBoundingClientRect().bottom > top + 1);
  return {id: row.dataset.record, y: row.getBoundingClientRect().top, top: node.scrollTop};
});
async function readingFixture(t, engine) {
  const f = await fixture(t, engine);
  Object.assign(f.state, {records: notes(0, 80), recordsTotal: 205, hasMoreRecords: true, recordsRevision: 'reading'});
  await f.page.route('**/api/records/view', route => route.fulfill({json: {revision: f.state.recordsRevision, records: null, earlier: [], nextOffset: 60, selected: null}}));
  await f.page.evaluate(state => window.emitSyntheticState(state), f.state);
  await f.page.locator('[data-record="reading-79"]').waitFor({state: 'attached'});
  await f.page.waitForLoadState('networkidle');
  return f;
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: scrolling prefetches successive pages once and retains the actual reading anchor`, async t => {
    const {page, state, errors, mutations} = await readingFixture(t, engine);
    const calls = [];
    let release;
    const pending = new Promise(resolve => {release = resolve;});
    await page.route('**/api/records/page?**', async route => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
      calls.push(offset);
      if (offset === 80) await pending;
      await route.fulfill({json: {revision: state.recordsRevision, records: notes(offset, Math.min(60, 205 - offset)), nextOffset: offset + 60 < 205 ? offset + 60 : null}});
    });
    await page.getByRole('textbox', {name: 'New record', exact: true}).fill('Synthetic unsent draft.');
    const request = page.waitForRequest('**/api/records/page?**');
    await nearEnd(page);await request;
    const before = await anchor(page);
    await page.locator('#saved-notes').evaluate(node => {window.retainedReader = node;window.retainedNote = node.querySelector('[data-record="reading-79"]');for (let i = 0; i < 12; i++) node.dispatchEvent(new Event('scroll'));});
    await tick(page);
    assert.deepEqual(calls, [80], 'one in-flight request even during repeated scrolling');
    release();
    await page.locator('[data-record="reading-139"]').waitFor({state: 'attached'});
    const after = await anchor(page);
    assert.equal(after.id, before.id);
    assert.ok(Math.abs(after.y - before.y) < 2, 'the visible original stays at the same pixel position');
    assert.ok(Math.abs(after.top - before.top) < 2);
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#saved-notes') === window.retainedReader, document.querySelector('[data-record="reading-79"]') === window.retainedNote]), [true, true]);
    await nearEnd(page);
    await page.locator('[data-record="reading-199"]').waitFor({state: 'attached'});
    await nearEnd(page);
    await page.locator('[data-record="reading-204"]').waitFor({state: 'attached'});
    await nearEnd(page);await tick(page);
    assert.deepEqual(calls, [80, 140, 200]);
    assert.equal(await page.locator('.record').count(), 205);
    assert.equal(await page.locator('[data-action="load-records"]').count(), 0);
    assert.equal(await page.getByRole('textbox', {name: 'New record', exact: true}).innerText(), 'Synthetic unsent draft.');
    assert.deepEqual(errors, []);assert.deepEqual(mutations, []);
  });

  test(`${engine.name()}: a failed continuation keeps originals and waits for explicit retry`, async t => {
    const {page, state, errors} = await readingFixture(t, engine);
    let calls = 0;
    await page.route('**/api/records/page?**', route => {
      calls++;
      return calls === 1 ? route.fulfill({status: 503, json: {error: 'Synthetic connection unavailable.'}}) : route.fulfill({json: {revision: state.recordsRevision, records: notes(80, 60), nextOffset: 140}});
    });
    await nearEnd(page);
    const retry = page.getByRole('button', {name: 'Retry earlier notes', exact: true});
    await retry.waitFor();
    await page.locator('#saved-notes').evaluate(node => {for (let i = 0; i < 12; i++) node.dispatchEvent(new Event('scroll'));});
    await tick(page);
    assert.equal(calls, 1, 'failure must not create an automatic retry loop');
    assert.equal(await page.locator('.record').count(), 80);
    await retry.click();
    await page.locator('[data-record="reading-139"]').waitFor({state: 'attached'});
    assert.equal(calls, 2);
    assert.equal(await retry.count(), 0);
    assert.deepEqual(errors, []);
  });

  test(`${engine.name()}: search continuation rejects a late page after the query changes`, async t => {
    const {page, state, errors} = await readingFixture(t, engine);
    let release;
    const pending = new Promise(resolve => {release = resolve;});
    const calls = [];
    await page.route('**/api/records/page?**', async route => {
      const params = new URL(route.request().url()).searchParams, q = params.get('q'), offset = Number(params.get('offset'));
      calls.push([q, offset]);
      if (q === 'first' && offset === 60) await pending;
      await route.fulfill({json: {revision: state.recordsRevision, records: q === 'second' ? notes(0, 2, 'second') : notes(offset, 60, 'first'), nextOffset: q === 'first' && offset === 0 ? 60 : null}});
    });
    const search = page.getByRole('textbox', {name: 'Search your records', exact: true});
    await search.fill('first');
    await page.locator('[data-record="first-59"]').waitFor({state: 'attached'});
    const request = page.waitForRequest(url => url.url().includes('/api/records/page?') && url.url().includes('offset=60'));
    await nearEnd(page);await request;
    await search.fill('second');
    await page.locator('[data-record="second-1"]').waitFor({state: 'attached'});
    release();await tick(page);
    assert.deepEqual(calls, [['first', 0], ['first', 60], ['second', 0]]);
    assert.equal(await page.locator('.record').count(), 2);
    assert.equal(await page.locator('[data-record="first-60"]').count(), 0);
    assert.deepEqual(errors, []);
  });
}
