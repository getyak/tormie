'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

async function desktop(t, options = {}) {
  const fixture = await workspace(t, { count: 3, ...options });
  await fixture.context.route('**/api/v1/config', route => route.fulfill({
    json: {
      auth: { providers: { email: true }, identity_policy: 'email-scoped-v1' },
      capabilities: { desktop_application: true, shared_workspace: true, record_tags: true, record_trash: true, ai: false, ...(options.capabilities || {}) },
    },
  }));
  await fixture.context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: { agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }] } }));
  await fixture.context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  await fixture.page.reload();
  await fixture.page.locator('.note-card').first().waitFor();
  return fixture;
}

function contrast(foreground, background) {
  const channels = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  const luminance = color => channels(color).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

test('Shared desktop follows the system appearance with contrast-safe paper and ink', async t => {
  const { page } = await desktop(t, { count: 2 });
  const read = () => page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    const card = style('.note-card');
    const title = style('.feed-heading .wordmark');
    const meta = style('.note-card time');
    const body = style('.note-card .record-body');
    return {
      card: card.backgroundColor,
      canvas: style('.records-pane').backgroundColor,
      paper: card.backgroundColor,
      meta: meta.color,
      metaSize: parseFloat(meta.fontSize),
      body: body.color,
      titleFont: title.fontFamily,
      titleSize: title.fontSize,
      scheme: getComputedStyle(document.documentElement).colorScheme,
    };
  });
  const light = await read();
  assert.equal(light.card, 'rgb(255, 254, 250)');
  assert.equal(light.canvas, 'rgb(242, 244, 239)');
  assert.equal(light.scheme, 'light');
  assert.match(light.titleFont, /ui-serif|New York|Iowan|Palatino|Georgia/i);
  assert.equal(light.titleSize, '22px');
  assert.ok(contrast(light.body, light.paper) > 10, 'note body contrast');
  assert.ok(contrast(light.meta, light.paper) > 5, 'note timestamp contrast');

  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await read();
  assert.equal(dark.card, 'rgb(32, 40, 33)');
  assert.equal(dark.canvas, 'rgb(23, 29, 24)');
  assert.equal(dark.scheme, 'dark');
  assert.notEqual(dark.card, dark.canvas, 'cards keep a paper surface above the canvas');
  assert.ok(contrast(dark.body, dark.paper) > 10, 'dark note body contrast');
  assert.ok(contrast(dark.meta, dark.paper) > 6, 'dark note timestamp contrast');
});

test('Narrow Notes collapses search to a round target and opens a readable field on focus', async t => {
  const { page } = await desktop(t, { count: 2, viewport: { width: 390, height: 780 }, hasTouch: true });
  const search = page.getByRole('searchbox', { name: 'Search Notes', exact: true });
  const target = page.locator('.desktop-notes-search');
  await page.waitForFunction(() => {
    const node = document.querySelector('.desktop-search-field');
    return node && Math.round(node.getBoundingClientRect().width) === 44;
  });
  const resting = await target.boundingBox();
  assert.equal(Math.round(resting.width), 44);
  assert.equal(Math.round(resting.height), 44);
  await search.focus();
  await page.waitForFunction(() => document.querySelector('.desktop-notes-search').getBoundingClientRect().width > 200);
  const open = await target.boundingBox();
  assert.ok(open.width > resting.width + 150);
  assert.equal(await search.getAttribute('placeholder'), 'Search');
});
