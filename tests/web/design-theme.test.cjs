'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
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
  const hit = await search.boundingBox();
  assert.equal(Math.round(hit.width), 44, 'search input covers the full target');
  assert.equal(Math.round(hit.height), 44, 'search input covers the full target height');
  await search.focus();
  await page.waitForFunction(() => document.querySelector('.desktop-notes-search').getBoundingClientRect().width > 200);
  const open = await target.boundingBox();
  assert.ok(open.width > resting.width + 150);
  assert.equal(await search.getAttribute('placeholder'), 'Search');
});

test('Related notes follows dark appearance for the map and its reading sheet', async t => {
  const { page } = await desktop(t, { count: 3 });
  const card = page.locator('.note-card').first();
  await card.hover();
  await card.locator('[aria-label="Explore connections"]').click();
  await page.locator('dialog.note-map[open]').waitFor();
  await page.emulateMedia({ colorScheme: 'dark' });
  const surface = await page.evaluate(() => {
    const map = document.querySelector('dialog.note-map');
    const paper = map.querySelector('.nm-paper');
    const mapStyle = getComputedStyle(map);
    const paperStyle = paper && getComputedStyle(paper);
    return {
      bg: mapStyle.backgroundColor,
      ink: mapStyle.color,
      paperBg: paperStyle?.backgroundColor,
      paperInk: paperStyle?.color || mapStyle.color,
    };
  });
  assert.equal(surface.bg, 'rgb(21, 26, 22)');
  assert.equal(surface.ink, 'rgb(238, 242, 234)');
  if (surface.paperBg) {
    assert.equal(surface.paperBg, 'rgb(32, 40, 33)');
    assert.ok(contrast(surface.paperInk, surface.paperBg) > 10, 'dark Note map card contrast');
  }
  await page.locator('dialog.note-map .nm-paper').first().click({ force: true });
  await page.locator('dialog.nm-sheet[open]').waitFor();
  const sheet = await page.evaluate(() => {
    const node = document.querySelector('dialog.nm-sheet[open]');
    const style = getComputedStyle(node);
    const body = node.querySelector('article');
    return { bg: style.backgroundColor, ink: (body && getComputedStyle(body).color) || style.color };
  });
  assert.equal(sheet.bg, 'rgb(32, 40, 33)');
  assert.ok(contrast(sheet.ink, sheet.bg) > 10, 'dark Note map sheet contrast');
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await page.evaluate(() => getComputedStyle(document.querySelector('dialog.note-map')).backgroundColor);
  assert.equal(light, 'rgb(246, 248, 244)');
});

test('Note map controls keep 44px touch targets and fit narrow phones', async t => {
  for (const width of [320, 390]) {
    const { page } = await desktop(t, { count: 2, viewport: { width, height: 844 }, hasTouch: true });
    const card = page.locator('.note-card').first();
    await card.locator('[aria-label="Explore connections"]').click({ force: true });
    await page.locator('dialog.note-map[open]').waitFor();
    const surface = await page.evaluate(() => {
      const map = document.querySelector('dialog.note-map');
      const visible = [...map.querySelectorAll('button')].filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).display !== 'none';
      });
      const small = visible.map(el => {
        const rect = el.getBoundingClientRect();
        return { label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), width: Math.round(rect.width), height: Math.round(rect.height) };
      }).filter(item => item.width < 44 || item.height < 44);
      return { small, count: visible.length, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.equal(surface.overflow, false);
    assert.deepEqual(surface.small, [], 'every visible Note map control is at least 44px at ' + width);
    assert.ok(surface.count >= 9);
    assert.equal(await page.locator('.nm-camera button[data-nm=fit]').isVisible(), width !== 320);
    await page.locator('dialog.note-map .nm-paper').first().click({ force: true });
    await page.locator('dialog.nm-sheet[open]').waitFor();
    const sheetSmall = await page.evaluate(() => [...document.querySelectorAll('dialog.nm-sheet[open] button')].filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && (rect.width < 44 || rect.height < 44);
    }).length);
    assert.equal(sheetSmall, 0, 'the Note map sheet keeps 44px controls at ' + width);
  }
});

test('Places map follows system appearance until the reader picks a style', async t => {
  const fixture = await desktop(t, { count: 2, capabilities: { note_places: true } });
  await fixture.context.route('https://tiles.openfreemap.org/**', route => route.abort());
  await fixture.context.route('**/api/v1/places', route => route.fulfill({ json: {
    places: [{
      id: 'osm:N123', label: 'Kyoto Station', detail: 'Kyoto, Japan', category: 'Railway station',
      latitude: 34.9858, longitude: 135.7588, precision: 'place',
      notes: [{ id: fixture.records[0].id, title: 'Synthetic imported note 1.', kind: 'text', captured_at: fixture.records[0].captured_at, roles: ['captured'] }],
    }],
    unlocated: [],
  } }));
  const { page } = fixture;
  const canvas = page.locator('.places-canvas');
  const night = page.locator('[data-map-style="night"]');
  const paper = page.locator('[data-map-style="paper"]');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem', { name: 'Places', exact: true }).click();
  await page.locator('.places-canvas[data-map-style-active="night"]').waitFor();
  await page.locator('.places-style').waitFor({ state: 'visible' });
  assert.equal(await night.getAttribute('aria-pressed'), 'true', 'dark appearance starts on Night');
  assert.equal(await paper.getAttribute('aria-pressed'), 'false');

  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('.places-canvas[data-map-style-active="paper"]').waitFor();
  assert.equal(await paper.getAttribute('aria-pressed'), 'true', 'system change updates an untouched map');
  assert.equal(await night.getAttribute('aria-pressed'), 'false');

  await night.click();
  await page.locator('.places-canvas[data-map-style-active="night"]').waitFor();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await canvas.getAttribute('data-map-style-active'), 'night', 'manual style is kept for the session');
  assert.equal(await night.getAttribute('aria-pressed'), 'true');
  assert.equal(await paper.getAttribute('aria-pressed'), 'false');
});

test('Saved originals follow dark appearance in the note detail dialog', async t => {
  const { page } = await desktop(t, { count: 2 });
  await page.locator('.note-card').first().click();
  await page.keyboard.press('Enter');
  await page.locator('.desktop-workspace-dialog[open] .account-records').waitFor();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.account-records')).backgroundColor === 'rgb(32, 40, 33)');
  const dark = await page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    const panel = style('.account-records');
    const button = style('.account-records button');
    const field = style('.account-records select');
    const original = style('.account-records .ar-original');
    return {
      panel: { bg: panel.backgroundColor, ink: panel.color },
      button: { bg: button.backgroundColor, ink: button.color },
      field: { bg: field.backgroundColor, ink: field.color },
      original: { bg: original.backgroundColor, ink: original.color }
    };
  });
  assert.equal(dark.panel.bg, 'rgb(32, 40, 33)');
  assert.ok(contrast(dark.panel.ink, dark.panel.bg) > 10, 'dark original text contrast');
  assert.ok(contrast(dark.original.ink, dark.panel.bg) > 10, 'dark original body contrast');
  assert.ok(contrast(dark.button.ink, dark.button.bg) > 4, 'dark action contrast');
  assert.ok(contrast(dark.field.ink, dark.field.bg) > 10, 'dark version field contrast');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.account-records')).backgroundColor === 'rgb(255, 255, 255)');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.account-records')).color), 'rgb(37, 42, 40)');
});

test('Places editor follows dark appearance and keeps Remove fully readable', async t => {
  const fixture = await desktop(t, { count: 1, capabilities: { note_places: true } });
  const note = fixture.records[0];
  const place = {
    id: 'osm:N123', label: 'Kyoto Station', detail: 'Kyoto, Japan', category: 'Railway station',
    latitude: 34.9858, longitude: 135.7588, precision: 'place',
    notes: [{ id: note.id, title: 'Synthetic imported note 1.', kind: 'text', captured_at: note.captured_at, role: 'captured', roles: ['captured'] }],
  };
  await fixture.context.route('https://tiles.openfreemap.org/**', route => route.abort());
  await fixture.context.route(/\/api\/v1\/places(\/search)?(\?.*)?$/, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/places/search')) return route.fulfill({ json: { places: [], discovery_available: false } });
    return route.fulfill({ json: { places: [place], unlocated: [] } });
  });
  const { page } = fixture;
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem', { name: 'Places', exact: true }).click();
  const row = page.locator('.places-panel .places-row').filter({ hasText: 'Kyoto Station' }).first();
  await row.waitFor();
  await row.click();
  await page.locator('.places-note-edit').first().click();
  const dialog = page.getByRole('dialog', { name: 'Edit places' });
  await dialog.waitFor();
  const surface = await dialog.evaluate(node => {
    const style = getComputedStyle(node);
    return { bg: style.backgroundColor, ink: style.color };
  });
  assert.equal(surface.bg, 'rgb(32, 40, 33)', 'dark editor uses dark paper');
  assert.equal(surface.ink, 'rgb(238, 242, 234)');
  const known = await dialog.locator('[data-scope="saved"]').evaluate(node => {
    const style = getComputedStyle(node);
    return { color: style.color, background: style.backgroundColor };
  });
  assert.ok(contrast(known.color, known.background) > 4.5, 'known places scope stays readable');
  const placeholder = await dialog.locator('input[type="search"]').evaluate(node => {
    const style = getComputedStyle(node, '::placeholder');
    return { color: style.color, opacity: style.opacity };
  });
  assert.equal(placeholder.opacity, '1', 'place search placeholder stays fully opaque');
  assert.equal(placeholder.color, 'rgb(170, 182, 170)', 'place search placeholder uses the muted token in dark appearance');
  const remove = dialog.locator('[data-place-remove]');
  assert.equal(await remove.isVisible(), true);
  const bounds = await remove.boundingBox();
  const frame = await dialog.boundingBox();
  assert.ok(bounds.width > 50, 'Remove keeps its text width');
  assert.ok(bounds.x + bounds.width <= frame.x + frame.width - 24, 'Remove stays inside the dialog padding');
});

test('Capture mention picker floats above notes and follows dark appearance', async t => {
  const { page } = await desktop(t, { count: 2 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'Write a note', exact: true }).click();
  const editor = page.locator('.capture-editor .vditor-reset[contenteditable="true"]:visible').last();
  await editor.waitFor();
  await editor.click();
  await page.keyboard.type('@');
  await page.locator('.mention-picker:visible').waitFor();
  const surface = await page.evaluate(() => {
    const picker = document.querySelector('.mention-picker');
    const option = picker.querySelector('.mention-option');
    const heading = picker.querySelector('.mention-picker-heading');
    const footer = picker.querySelector('.mention-picker-footer');
    const rect = picker.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + 60, rect.y + 90);
    return {
      optionColor: getComputedStyle(option).color,
      headingBg: getComputedStyle(heading).backgroundColor,
      headingColor: getComputedStyle(heading).color,
      footerBg: getComputedStyle(footer).backgroundColor,
      footerColor: getComputedStyle(footer).color,
      inside: Boolean(hit?.closest('.mention-picker')),
    };
  });
  assert.equal(surface.optionColor, 'rgb(238, 242, 234)');
  assert.equal(surface.headingBg, 'rgb(32, 40, 33)');
  assert.equal(surface.headingColor, 'rgb(170, 182, 170)');
  assert.equal(surface.footerBg, 'rgb(32, 40, 33)');
  assert.equal(surface.footerColor, 'rgb(170, 182, 170)');
  assert.equal(surface.inside, true, 'mention picker is not clipped behind the note list');
});
test('Desktop inputs share readable placeholder ink in both appearances', async t => {
  const { page } = await desktop(t, { count: 1 });
  const read = () => page.evaluate(() => {
    let input = document.querySelector('[data-synthetic-placeholder]');
    if (!input) {
      input = document.createElement('input');
      input.placeholder = 'Synthetic placeholder';
      input.dataset.syntheticPlaceholder = '';
      document.querySelector('.common-desktop-root').append(input);
    }
    const style = getComputedStyle(input, '::placeholder');
    return { color: style.color, opacity: style.opacity };
  });
  const light = await read();
  assert.equal(light.color, 'rgb(89, 101, 91)');
  assert.equal(light.opacity, '1');
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await read();
  assert.equal(dark.color, 'rgb(170, 182, 170)');
  assert.equal(dark.opacity, '1');
});
test('Chat MCP review dialog follows desktop theme tokens', async t => {
  const { page } = await desktop(t, { count: 1 });
  await page.addStyleTag({ url: '/account-conversation.css' });
  await page.emulateMedia({ colorScheme: 'dark' });
  const colors = await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.className = 'chat-mcp-review';
    dialog.innerHTML = '<h2>Review connection</h2><section><label>Server URL<input type="text" placeholder="https://example.test/mcp"></label><p>Review the tools this server requests.</p><button type="button">Connect</button></section>';
    document.body.append(dialog);
    const style = getComputedStyle(dialog);
    const input = getComputedStyle(dialog.querySelector('input'));
    return { bg: style.backgroundColor, ink: style.color, inputBg: input.backgroundColor, inputInk: input.color };
  });
  assert.equal(colors.bg, 'rgb(32, 40, 33)');
  assert.equal(colors.ink, 'rgb(238, 242, 234)');
  assert.equal(colors.inputBg, 'rgb(27, 34, 28)');
  assert.equal(colors.inputInk, 'rgb(238, 242, 234)');
});

test('People cards follow desktop paper tokens in dark appearance', async t => {
  const { page } = await desktop(t, { count: 1 });
  await page.addStyleTag({ url: '/contact-card.css' });
  await page.emulateMedia({ colorScheme: 'dark' });
  const colors = await page.evaluate(() => {
    const card = document.createElement('section');
    card.className = 'people-card';
    card.innerHTML = '<form><input name="name" value="Synthetic"></form>';
    document.querySelector('.common-desktop-root').append(card);
    return {
      ink: getComputedStyle(card).color,
      inputBg: getComputedStyle(card.querySelector('input')).backgroundColor,
      inputInk: getComputedStyle(card.querySelector('input')).color,
    };
  });
  assert.equal(colors.ink, 'rgb(238, 242, 234)');
  assert.equal(colors.inputBg, 'rgb(32, 40, 33)');
  assert.equal(colors.inputInk, 'rgb(238, 242, 234)');
});



test('Help popover and annotation writer follow dark appearance without light islands', async t => {
  const { page } = await desktop(t, { count: 2 });
  await page.emulateMedia({ colorScheme: 'dark' });

  await page.locator('button[data-web-support]:visible').first().click();
  await page.locator('#accountDialog[open] .web-support-content').waitFor();
  const help = await page.evaluate(() => {
    const dialog = document.querySelector('#accountDialog[open]');
    const style = node => getComputedStyle(node);
    return {
      bg: style(dialog).backgroundColor,
      ink: style(dialog).color,
      heading: style(dialog.querySelector('.dialog-heading h2')).color,
      summary: style(dialog.querySelector('.web-support-content summary')).color,
      link: style(dialog.querySelector('.web-support-links a')).color,
    };
  });
  assert.equal(help.bg, 'rgb(32, 40, 33)', 'dark help dialog uses dark paper');
  assert.equal(help.ink, 'rgb(238, 242, 234)');
  assert.equal(help.heading, 'rgb(238, 242, 234)');
  assert.ok(contrast(help.summary, help.bg) > 10, 'dark help summary contrast');
  assert.ok(contrast(help.link, help.bg) > 6, 'dark help link contrast');
  await page.locator('#closeDialog').click();
  await page.waitForFunction(() => !document.querySelector('#accountDialog').open);

  const card = page.locator('.note-card').first();
  await card.hover();
  await card.locator('[data-desktop-menu]').click();
  await page.locator('[role=menuitem]').filter({ hasText: 'Add annotation' }).click();
  await page.locator('.desktop-workspace-dialog[data-workspace-kind=annotation][open] .capture-workspace').waitFor();
  await page.locator('.capture-workspace .capture-editor .capture-live .vditor-reset').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.capture-workspace')).backgroundColor === 'rgb(32, 40, 33)');
  const writer = await page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    const paper = style('.capture-workspace');
    const button = style('.capture-workspace-tools button');
    const editor = style('.capture-workspace .capture-editor');
    const textarea = style('.capture-workspace .capture-editor textarea');
    const live = style('.capture-workspace .capture-editor .capture-live .vditor-reset');
    const save = style('.capture-workspace .capture-workspace-save');
    const status = style('.capture-workspace-status');
    const dialog = document.querySelector('.desktop-workspace-dialog[data-workspace-kind=annotation][open]');
    const luminance = value => {
      const channels = value.match(/[\d.]+/g).slice(0, 3).map(Number);
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const islands = [];
    for (const node of [dialog, ...dialog.querySelectorAll('*')]) {
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 30 || rect.height < 18) continue;
      const match = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
      if (!match) continue;
      const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      const alpha = parts.length > 3 ? parts[3] : 1;
      if (alpha >= .5 && luminance(cs.backgroundColor) > 195) islands.push(node.className || node.tagName);
    }
    return {
      paper: { bg: paper.backgroundColor, ink: paper.color },
      button: { bg: button.backgroundColor, ink: button.color },
      editor: { bg: editor.backgroundColor, ink: editor.color },
      textarea: { bg: textarea.backgroundColor, ink: textarea.color, placeholder: getComputedStyle(document.querySelector('.capture-workspace .capture-editor textarea'), '::placeholder').color },
      live: { bg: live.backgroundColor, ink: live.color },
      save: { bg: save.backgroundColor, ink: save.color },
      status: status.color,
      islands,
    };
  });
  assert.equal(writer.paper.bg, 'rgb(32, 40, 33)', 'dark annotation paper');
  assert.equal(writer.paper.ink, 'rgb(238, 242, 234)', 'dark annotation ink');
  assert.ok(contrast(writer.paper.ink, writer.paper.bg) > 10, 'dark annotation paper contrast');
  assert.equal(writer.button.bg, 'rgb(38, 48, 41)', 'dark annotation buttons');
  assert.equal(writer.button.ink, 'rgb(156, 201, 168)', 'dark annotation button ink');
  assert.ok(contrast(writer.button.ink, writer.button.bg) > 6, 'dark annotation button contrast');
  assert.equal(writer.editor.bg, 'rgb(27, 34, 28)', 'dark annotation editor surface');
  assert.equal(writer.editor.ink, 'rgb(238, 242, 234)');
  assert.equal(writer.textarea.bg, 'rgb(27, 34, 28)');
  assert.equal(writer.textarea.placeholder, 'rgb(170, 182, 170)', 'dark annotation placeholder');
  assert.ok(contrast(writer.live.ink, writer.editor.bg) > 10, 'dark annotation editor text contrast');
  assert.ok(contrast(writer.save.ink, writer.save.bg) > 7, 'dark annotation save contrast');
  assert.equal(writer.status, 'rgb(170, 182, 170)', 'dark annotation status muted');
  assert.deepEqual(writer.islands, [], 'no light islands inside the dark annotation dialog');
});

test('narrow touch dialogs keep 44px controls for originals and annotations', async t => {
  const { page } = await desktop(t, { count: 2, viewport: { width: 390, height: 844 }, hasTouch: true });
  const smallControls = selector => page.evaluate(selector => {
    const root = document.querySelector(selector);
    if (!root) return [{ label: 'missing root', width: 0, height: 0 }];
    return [...root.querySelectorAll('button, summary, input, select, textarea')].map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.textContent || node.tagName).trim().slice(0, 24), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width > 0 && item.height > 0 && (item.width < 44 || item.height < 44));
  }, selector);

  await page.locator('.note-card').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('.desktop-workspace-dialog[open] .account-records').waitFor();
  assert.deepEqual(await smallControls('.account-records'), [], 'saved-originals controls stay 44px on touch');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press('Escape');
  await page.locator('.account-records').waitFor({ state: 'detached' });

  const card = page.locator('.note-card').first();
  await card.locator('[data-desktop-menu]').click();
  await page.locator('[role=menuitem]').filter({ hasText: 'Add annotation' }).click();
  await page.locator('.desktop-workspace-dialog[data-workspace-kind=annotation][open] .capture-workspace').waitFor();
  assert.deepEqual(await smallControls('.capture-workspace'), [], 'annotation editor controls stay 44px on touch');
  const icon = await page.locator('.capture-workspace .capture-workspace-actions .icon-button').first().boundingBox();
  assert.ok(icon.width >= 44 && icon.height >= 44, 'annotation media buttons are 44px');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('touch help dialog keeps its close control at 44px', async t => {
  const { page } = await desktop(t, { count: 2, viewport: { width: 390, height: 844 }, hasTouch: true });
  await page.locator('#sidebar-toggle').click();
  await page.locator('button[data-web-support]:visible').first().click();
  await page.locator('#accountDialog[open] .web-support-content').waitFor();
  await page.locator('#accountDialog[open]').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const close = await page.locator('#closeDialog').boundingBox();
  assert.ok(close.width >= 44 && close.height >= 44, 'help close target is 44px: ' + JSON.stringify(close));
});

test('Film ratings and remove action stay readable in both appearances', async t => {
  const { page } = await desktop(t, { count: 1 });
  await page.addStyleTag({ url: '/desktop-library.css' });
  const read = () => page.evaluate(() => {
    let host = document.querySelector('[data-synthetic-film-stars]');
    if (!host) {
      host = document.createElement('div');
      host.className = 'desktop-library';
      host.dataset.syntheticFilmStars = '';
      host.innerHTML = '<div class="cl"><span class="film-stars" role="img" aria-label="4 out of 5 stars">★★★★<span>☆</span></span><form class="cl-form"><button class="cl-danger" type="button">Remove entry</button></form></div>';
      document.querySelector('.common-desktop-root').append(host);
    }
    const stars = host.querySelector('.film-stars');
    const empty = stars.querySelector('span');
    const remove = host.querySelector('.cl-danger');
    return { filled: getComputedStyle(stars).color, empty: getComputedStyle(empty).color, remove: getComputedStyle(remove).color, paper: getComputedStyle(host).backgroundColor };
  });
  const light = await read();
  assert.equal(light.paper, 'rgb(255, 254, 250)');
  assert.equal(light.filled, 'rgb(138, 94, 18)');
  assert.equal(light.empty, 'rgb(89, 101, 91)');
  assert.equal(light.remove, 'rgb(150, 69, 62)');
  assert.ok(contrast(light.filled, light.paper) > 4.5, 'light filled stars contrast');
  assert.ok(contrast(light.empty, light.paper) > 4.5, 'light empty stars contrast');
  assert.ok(contrast(light.remove, light.paper) > 4.5, 'light remove entry contrast');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(250);
  const dark = await read();
  assert.equal(dark.paper, 'rgb(32, 40, 33)');
  assert.equal(dark.filled, 'rgb(217, 164, 90)');
  assert.equal(dark.empty, 'rgb(170, 182, 170)');
  assert.equal(dark.remove, 'rgb(239, 176, 168)');
  assert.ok(contrast(dark.filled, dark.paper) > 4.5, 'dark filled stars contrast');
  assert.ok(contrast(dark.empty, dark.paper) > 4.5, 'dark empty stars contrast');
  assert.ok(contrast(dark.remove, dark.paper) > 4.5, 'dark remove entry contrast');
});

test('Places browsing and editor keep 44px touch targets on narrow phones', async t => {
  for (const width of [320, 390]) {
    const fixture = await desktop(t, { count: 1, viewport: { width, height: 844 }, hasTouch: true, capabilities: { note_places: true } });
    const { page, records } = fixture;
    const note = records[0];
    let placesPayload = { places: [], unlocated: [] };
    await fixture.context.route('https://tiles.openfreemap.org/**', route => route.abort());
    await fixture.context.route(/\/api\/v1\/places(\/search)?(\?.*)?$/, route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/places/search')) return route.fulfill({ json: { places: [], discovery_available: false } });
      return route.fulfill({ json: placesPayload });
    });
    const smallControls = selector => page.evaluate(selector => {
      const root = document.querySelector(selector);
      if (!root) return [{ label: 'missing root', width: 0, height: 0 }];
      return [...root.querySelectorAll('button, summary, .places-editor-role label, input:not([type=checkbox]):not([type=radio]), select, textarea')].filter(node => {
        const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
        return !node.disabled && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      }).map(node => {
        const rect = node.getBoundingClientRect();
        return { label: (node.getAttribute('aria-label') || node.textContent || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 24), width: Math.round(rect.width), height: Math.round(rect.height) };
      }).filter(item => item.width < 44 || item.height < 44);
    }, selector);
    const openPlaces = async () => {
      if (!(await page.locator('#sidebar-more-toggle').isVisible())) { await page.locator('#sidebar-toggle').click(); await page.waitForTimeout(250); }
      await page.locator('#sidebar-more-toggle').click();
      await page.getByRole('menuitem', { name: 'Places', exact: true }).click();
      await page.locator('.desktop-places:not([hidden])').waitFor();
    };

    await openPlaces();
    const openNotes = page.locator('.desktop-places').getByRole('button', { name: 'Open Notes', exact: true });
    await openNotes.waitFor();
    assert.deepEqual(await smallControls('.desktop-places'), [], 'Places empty state keeps 44px controls at ' + width);
    const search = await page.locator('.desktop-places .places-query input').boundingBox();
    assert.ok(search.height >= 44, 'Places search is 44px at ' + width + ': ' + JSON.stringify(search));
    const emptyAction = await openNotes.boundingBox();
    assert.ok(emptyAction.width >= 44 && emptyAction.height >= 44, 'Open Notes is 44px at ' + width + ': ' + JSON.stringify(emptyAction));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    placesPayload = { places: [], unlocated: [{ id: note.id, title: 'Synthetic imported note 1.', kind: 'text', captured_at: note.captured_at, roles: ['captured'] }] };
    await page.reload();
    await page.locator('.note-card').first().waitFor();
    await openPlaces();
    await page.locator('.desktop-places .places-unlocated').waitFor();
    assert.deepEqual(await smallControls('.desktop-places'), [], 'Places browsing keeps 44px controls at ' + width);
    await page.locator('.desktop-places .places-unlocated').click();
    await page.locator('.desktop-places .places-note-edit').first().waitFor();
    assert.deepEqual(await smallControls('.desktop-places'), [], 'Places note rows keep 44px controls at ' + width);
    const back = await page.locator('.desktop-places .places-back').boundingBox();
    const edit = await page.locator('.desktop-places .places-note-edit').first().boundingBox();
    assert.ok(back.width >= 44 && back.height >= 44, 'Saved places back is 44px at ' + width + ': ' + JSON.stringify(back));
    assert.ok(edit.width >= 44 && edit.height >= 44, 'Edit places action is 44px at ' + width + ': ' + JSON.stringify(edit));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await page.locator('.desktop-places .places-note-edit').first().click();
    const editor = page.locator('dialog.places-editor');
    await editor.waitFor();
    await editor.locator('[data-editor-query]').waitFor();
    assert.deepEqual(await smallControls('dialog.places-editor'), [], 'Places editor keeps 44px controls at ' + width);
    const close = await editor.locator('[data-place-close]').boundingBox();
    assert.ok(close.width >= 44 && close.height >= 44, 'Places editor close is 44px at ' + width + ': ' + JSON.stringify(close));
    assert.equal(await editor.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'Places editor has no horizontal overflow at ' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await editor.locator('[data-place-close]').click();
    await editor.waitFor({ state: 'detached' });
  }
});

test('phone overlays keep 44px touch targets for filters, references, drafts, tags, Trash and Agent space', async t => {
 for (const width of [320, 390]) {
  const fixture = await desktop(t, { count: 3, viewport: { width, height: 844 }, hasTouch: true, capabilities: { writing_references: true, shared_agent_conversation: true } });
  const { page, context, records } = fixture;
  await context.route('**/api/v1/tags', route => route.fulfill({ json: { tags: [{ path: '#Work/Tormie', count: 4 }, { path: '#A', count: 2, last_used_at: '2026-12-31T00:00:00Z' }] } }));
  await context.route(/\/api\/v1\/records\/trash(\?.*)?$/, route => route.fulfill({ json: { records: [], total: 0, next_cursor: null } }));
  await context.route(/\/api\/v1\/agents(\/tormie\/(space|tasks|connections|connection-presets|card-tools))?$/, route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/agents') return route.fulfill({ json: { agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }] } });
    if (path.endsWith('/space')) return route.fulfill({ json: { space: { version: 1, updated_at: '2026-12-31T00:00:00Z', profile: { name: 'Tormie', tagline: '', role: '', pose: 'idle' }, soul: '', prompt: '', memory: [], skills: [], links: [] }, runtime: { configured: true, location: 'cloud', scheduled_tasks: true } } });
    if (path.endsWith('/tasks')) return route.fulfill({ json: { tasks: [
      { id: 'synthetic-task', title: 'Synthetic note review', trigger: 'note.created', enabled: true, version: 1 }
    ] } });
    if (path.endsWith('/connections')) return route.fulfill({ json: { connections: [] } });
    if (path.endsWith('/connection-presets')) return route.fulfill({ json: { presets: [] } });
    return route.fulfill({ json: { grant: { enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false, generation: 1 }, tools: [] } });
  });
  records[0].tags = ['#Work/Tormie'];
  await page.reload();
  await page.locator('.note-card').first().waitFor();

  const smallControls = selector => page.evaluate(selector => {
    const root = document.querySelector(selector);
    if (!root) return [{ label: 'missing root', width: 0, height: 0 }];
    return [...root.querySelectorAll('button, summary, input:not([type=checkbox]):not([type=radio]), select, textarea')].filter(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return !node.disabled && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !node.closest('[hidden]') && !node.closest('[inert]');
    }).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.textContent || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 30), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44);
  }, selector);
  const openMore = async name => {
    if (!(await page.locator('#sidebar-more-toggle').isVisible())) { await page.locator('#sidebar-toggle').click(); await page.waitForTimeout(250); }
    await page.locator('#sidebar-more-toggle').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    await page.waitForTimeout(350);
  };
  const closeDrawer = async () => {
    const scrim = page.locator('#sidebar-scrim');
    if (await scrim.isVisible()) {
      await scrim.press('Enter');
      await scrim.waitFor({ state: 'hidden' });
    }
  };

  await page.locator('[data-note-filter-toggle]').click();
  await page.locator('.desktop-note-filters').waitFor({ state: 'visible' });
  assert.deepEqual(await smallControls('.desktop-note-filters'), [], 'Notes filter popover controls are 44px');
  assert.equal(await page.locator('.desktop-note-filters').evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'Notes filter popover does not overflow');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openMore('Find references');
  await page.locator('.writing-references-root:not([hidden])').waitFor();
  assert.deepEqual(await smallControls('.writing-references-root'), [], 'Find references row controls are 44px');
  await page.locator('.writing-references-entry .icon-button').click();
  await page.waitForTimeout(300);
  await closeDrawer();

  await openMore('Other drafts');
  await page.locator('.desktop-draft-panel').waitFor({ state: 'visible' });
  assert.deepEqual(await smallControls('.desktop-draft-panel'), [], 'Other drafts popover controls are 44px');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await closeDrawer();

  if (!(await page.locator('#sidebar-more-toggle').isVisible())) { await page.locator('#sidebar-toggle').click(); await page.waitForTimeout(250); }
  await page.locator('#sidebar-nav-tags').scrollIntoViewIfNeeded();
  await page.locator('#sidebar-nav-tags').click();
  await page.locator('.tag-directory .tag-path').first().waitFor();
  await page.locator('.tag-recent button[data-tag="#A"]').waitFor();
  assert.deepEqual(await smallControls('.tag-directory'), [], 'Tag directory controls are 44px');
  assert.equal(await page.locator('.tag-directory').evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'Tag directory does not overflow');
  await closeDrawer();

  await openMore('Trash');
  await page.locator('.record-trash-page').waitFor();
  await page.getByText('Trash is empty.', { exact: true }).waitFor();
  assert.deepEqual(await smallControls('.record-trash-page'), [], 'Trash controls are 44px');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Trash has no horizontal overflow');

  await openMore('Agents');
  await page.locator('.agent-workspace').waitFor();
  assert.deepEqual(await smallControls('.agent-workspace'), [], 'Agent space controls are 44px');
  const close = await page.locator('.desktop-workspace-dialog[open] [data-workspace-close]').first().boundingBox();
  assert.ok(close && close.width >= 44 && close.height >= 44, 'Agent space close is 44px: ' + JSON.stringify(close));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Agent space has no horizontal overflow');
  await page.locator('.agent-workspace [data-tab="tasks"]').click();
  await page.locator('.aw-scheduled [data-toggle-task]').waitFor();
  assert.deepEqual(await smallControls('.aw-scheduled .aw-actions'), [], 'Saved task controls are 44px');
 }
});
test('phone tag suggestions keep 44px touch targets in the Notes writer', async t => {
  for (const width of [320, 390]) {
    const fixture = await desktop(t, { count: 1, viewport: { width, height: 844 }, hasTouch: true });
    const { page, context } = fixture;
    await context.route('**/api/v1/tags', route => route.fulfill({ json: { tags: [{ path: '#journal', count: 3 }] } }));
    await page.reload();
    await page.locator('.note-card').first().waitFor();
    if (await page.locator('[data-capture-rest]').isVisible().catch(() => false)) { await page.locator('[data-capture-rest]').click(); await page.waitForTimeout(300); }
    const editor = page.getByRole('textbox', { name: 'New record', exact: true });
    await editor.waitFor();
    await editor.click();
    await page.keyboard.type('#j');
    const group = page.getByRole('group', { name: 'Suggested tags', exact: true });
    await group.waitFor();
    assert.ok((await group.locator('button').count()) >= 2, 'existing tag and Use #j are offered at ' + width);
    const small = await group.locator('button').evaluateAll(nodes => nodes.filter(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.textContent || '').trim(), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44));
    assert.deepEqual(small, [], 'tag suggestion buttons are 44px at ' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'writer has no horizontal overflow at ' + width);
  }
});
test('phone Notes search Ask options keep 44px touch targets', async t => {
  for (const width of [320, 390]) {
    const { page } = await desktop(t, { count: 1, viewport: { width, height: 844 }, hasTouch: true, capabilities: { ai: true, agent_note_search: true } });
    await page.locator('.desktop-search-field input').fill('synthetic');
    const options = page.locator('[data-ask-options]');
    await options.waitFor({ state: 'visible' });
    await options.click();
    const menu = page.locator('#notes-ask-options');
    await menu.waitFor({ state: 'visible' });
    const small = await menu.locator('button').evaluateAll(nodes => nodes.filter(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 30), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44));
    assert.ok((await menu.locator('button').count()) >= 2, 'Ask options are present at ' + width);
    assert.deepEqual(small, [], 'Ask option buttons are 44px at ' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Search header has no horizontal overflow at ' + width);
  }
});
test('Connect iPhone pairing page follows dark appearance and keeps its copy action at 44px', async t => {
  const { page } = await workspace(t, { signedIn: false, count: 0, viewport: { width: 320, height: 844 } });
  const template = await readFile(join(__dirname, '../../apps/web/pair-phone.html'), 'utf8');
  const ticket = { server: 'https://notes.example.test', code: '123456', pin: '654321', image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', expires_at: new Date(Date.now() + 120000).toISOString() };
  await page.setContent(template.replace('/* local invitation */ null', JSON.stringify(ticket)), { waitUntil: 'load' });
  await page.locator('#copy').waitFor();
  const read = () => page.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    const box = document.querySelector('#copy').getBoundingClientRect();
    return { body: style('body').backgroundColor, article: style('article').backgroundColor, button: style('#copy').backgroundColor, ink: style('body').color, buttonInk: style('#copy').color, footer: style('footer').color, width: Math.round(box.width), height: Math.round(box.height), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  const light = await read();
  assert.equal(light.body, 'rgb(245, 246, 240)');
  assert.equal(light.article, 'rgb(255, 255, 255)');
  assert.ok(light.width >= 44 && light.height >= 44, 'copy server name is 44px: ' + JSON.stringify({ width: light.width, height: light.height }));
  assert.equal(light.overflow, false, 'pairing page has no horizontal overflow at 320px');
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await read();
  assert.equal(dark.body, 'rgb(21, 26, 22)');
  assert.equal(dark.article, 'rgb(32, 40, 33)');
  assert.equal(dark.button, 'rgb(38, 56, 46)');
  assert.equal(dark.ink, 'rgb(238, 242, 234)');
  assert.equal(dark.buttonInk, 'rgb(156, 201, 168)');
  assert.equal(dark.footer, 'rgb(170, 182, 170)');
  assert.ok(contrast(dark.ink, dark.body) > 10, 'pairing page dark text contrast');
  assert.ok(contrast(dark.buttonInk, dark.button) > 4.5, 'pairing page dark button contrast');
  assert.equal(dark.overflow, false, 'pairing page stays within 320px in dark appearance');
});

test('phone customize sidebar menu keeps 44px touch targets', async t => {
  for (const width of [320, 390]) {
    const { page } = await desktop(t, { count: 2, viewport: { width, height: 844 }, hasTouch: true });
    await page.locator('#sidebar-toggle').click();
    await page.locator('#sidebar-more-toggle').click();
    await page.locator('[data-customize-sidebar]').click();
    await page.waitForTimeout(350);
    const menu = page.locator('#desktop-more-menu');
    await menu.locator('[data-reset-sidebar]').waitFor({ state: 'visible' });
    const small = await menu.locator('button:not([hidden])').evaluateAll(nodes => nodes.filter(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return !node.disabled && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 26), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44));
    assert.deepEqual(small, [], 'customize sidebar controls are 44px at ' + width);
    const reset = await menu.locator('[data-reset-sidebar]').boundingBox();
    assert.ok(reset && reset.width >= 44 && reset.height >= 44, 'Reset is 44px at ' + width + ': ' + JSON.stringify(reset));
    assert.equal(await menu.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, 'customize sidebar menu has no horizontal overflow at ' + width);
  }
});

test('active Notes filter chip keeps a 44px touch target on phones', async t => {
  for (const width of [320, 390]) {
    const { page } = await desktop(t, { count: 3, viewport: { width, height: 844 }, hasTouch: true });
    await page.locator('[data-note-filter-toggle]').click();
    const filters = page.locator('.desktop-note-filters');
    await filters.locator('input[type=date]').first().fill('2026-10-30');
    await filters.locator('input[type=date]').nth(1).fill('2026-10-30');
    await filters.locator('button[type=submit]').click();
    const chip = page.locator('.desktop-filter-chip:not([hidden])').first();
    await chip.waitFor();
    const box = await chip.boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, 'filter chip is 44px at ' + width + ': ' + JSON.stringify(box));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'filtered Notes has no horizontal overflow at ' + width);
    await chip.click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.desktop-filter-chip:not([hidden])').count(), 0, 'tapping the chip clears the date filter at ' + width);
  }
});
test('pending save disclosure and actions keep 44px touch targets', async t => {
  for (const width of [320, 390]) {
    const fixture = await desktop(t, { count: 1, viewport: { width, height: 844 }, hasTouch: true });
    const { page } = fixture;
    if (await page.locator('[data-capture-rest]').isVisible().catch(() => false)) { await page.locator('[data-capture-rest]').click(); await page.waitForTimeout(250); }
    const editor = page.getByRole('textbox', { name: 'New record', exact: true });
    await editor.waitFor();
    await editor.click();
    await page.keyboard.type('Synthetic pending queue note');
    fixture.failNextSave();
    await page.locator('.capture-save').first().click();
    const queue = page.locator('.desktop-pending-delivery');
    await queue.waitFor({ state: 'visible', timeout: 5000 });
    const summary = queue.locator('> summary');
    const summaryBox = await summary.boundingBox();
    assert.ok(summaryBox && summaryBox.height >= 44, 'pending summary is 44px at ' + width + ': ' + JSON.stringify(summaryBox));
    await summary.click();
    await page.waitForTimeout(250);
    const buttons = await queue.locator('article button').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.textContent || '').trim(), width: Math.round(rect.width), height: Math.round(rect.height) };
    }));
    assert.ok(buttons.length >= 2 && buttons.every(item => item.width >= 44 && item.height >= 44), 'pending queue actions are 44px at ' + width + ': ' + JSON.stringify(buttons));
    assert.ok(buttons.some(item => /Retry unchanged save/i.test(item.label)), 'retry action is present');
    assert.ok(buttons.some(item => /Download original text/i.test(item.label)), 'download action is present');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'pending queue has no horizontal overflow at ' + width);
  }
});
test('Chinese Library section tabs keep 44px touch targets on narrow phones', async t => {
  for (const width of [320, 390]) {
    const { page } = await desktop(t, { count: 1, viewport: { width, height: 844 }, hasTouch: true, locale: 'zh-CN', capabilities: { shared_library: true, library_pages: true, note_words: true, personal_context_v1: true } });
    if (!(await page.locator('#sidebar-more-toggle').isVisible().catch(() => false))) { await page.locator('#sidebar-toggle').click(); await page.waitForTimeout(300); }
    await page.locator('#sidebar-nav-library').click();
    await page.locator('[data-desktop-library]:not([hidden])').waitFor();
    const tabs = page.locator('.library-sections button');
    await tabs.first().waitFor();
    assert.ok((await tabs.allInnerTexts()).some(text => /空间|合集|记忆/.test(text)), 'Chinese Library labels are rendered at ' + width);
    const small = await tabs.evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => {
      const rect = node.getBoundingClientRect();
      return { label: (node.textContent || '').trim(), width: Math.round(rect.width), height: Math.round(rect.height) };
    }).filter(item => item.width < 44 || item.height < 44));
    assert.deepEqual(small, [], 'Chinese Library tabs are 44px at ' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'Library has no horizontal overflow at ' + width);
  }
});
