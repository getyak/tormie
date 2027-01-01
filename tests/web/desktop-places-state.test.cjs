'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');

async function openPlaces(page) {
  if (!(await page.locator('#sidebar-more-toggle').isVisible().catch(() => false))) await page.locator('#sidebar-toggle').click();
  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem', { name: 'Places', exact: true }).click();
  await page.locator('.desktop-places:not([hidden])').waitFor();
}

async function placesFixture(t) {
  const places = Array.from({ length: 24 }, (_, index) => {
    const label = 'Synthetic Cafe ' + String(index + 1).padStart(2, '0');
    return {
      id: 'place-' + (index + 1), label, category: 'Cafe', detail: 'Synthetic district', latitude: null, longitude: null, precision: 'exact',
      notes: [{ id: randomUUID(), title: 'Synthetic note at ' + label, kind: 'text', role: 'captured', captured_at: '2026-10-30T12:00:00Z' }]
    };
  });
  const fixture = await workspace(t, { count: 2, viewport: { width: 1280, height: 800 } });
  const { context, page } = fixture;
  await context.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true }, identity_policy: 'email-scoped-v1' },
    capabilities: { desktop_application: true, shared_workspace: true, record_tags: true, ai: false, note_places: true }
  } }));
  await context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: { agents: [] } }));
  await context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  await context.route('**/api/v1/places', route => route.fulfill({ json: { places, unlocated: [] } }));
  await context.route('**/api/v1/places/search*', route => {
    const query = new URL(route.request().url()).searchParams.get('q') || '';
    const needle = query.toLowerCase();
    return route.fulfill({ json: { places: places.filter(place => place.label.toLowerCase().includes(needle)) } });
  });
  await page.reload();
  await page.locator('.note-card').first().waitFor();
  return fixture;
}

test('Places keeps the search query, scroll and selected place after visiting Notes', async t => {
  const { page } = await placesFixture(t);
  await openPlaces(page);
  const root = page.locator('.desktop-places');
  const input = page.getByRole('searchbox', { name: 'Search saved places' });
  await input.waitFor();
  await input.fill('Cafe');
  await page.locator('.desktop-places .places-panel .places-rows .places-row').first().waitFor();
  await page.waitForFunction(() => {
    const node = document.querySelector('.desktop-places .places-panel');
    return node && node.scrollHeight > node.clientHeight + 80 && node.querySelectorAll('.places-row').length === 24;
  });
  const panel = page.locator('.desktop-places .places-panel');
  await panel.evaluate(node => { node.scrollTop = 180; });
  const savedScroll = await panel.evaluate(node => node.scrollTop);
  assert.ok(savedScroll > 100, 'Places list should scroll: ' + savedScroll);
  await page.locator('#sidebar-nav-records').click();
  await page.locator('.desktop-notes').or(page.locator('.records-pane')).waitFor({ state: 'visible' }).catch(() => {});
  await openPlaces(page);
  await page.locator('.desktop-places:not([hidden]) input[type=search]').waitFor();
  assert.equal(await input.inputValue(), 'Cafe', 'Places search query is restored');
  await page.waitForFunction(expected => Math.abs(document.querySelector('.desktop-places .places-panel').scrollTop - expected) <= 2, savedScroll);
  assert.equal(await page.locator('.desktop-places .places-panel .places-row').count(), 24);

  await page.locator('.desktop-places .places-panel .places-row').first().click();
  await page.locator('.desktop-places .places-back').waitFor();
  assert.match(await page.locator('.desktop-places .places-panel h2').innerText(), /Synthetic Cafe/);
  await page.locator('#sidebar-nav-records').click();
  await openPlaces(page);
  await page.locator('.desktop-places .places-back').waitFor();
  assert.match(await page.locator('.desktop-places .places-panel h2').innerText(), /Synthetic Cafe/, 'Selected place detail is restored');
  assert.equal(await page.locator('.desktop-places input[type=search]').inputValue(), 'Cafe');
});
