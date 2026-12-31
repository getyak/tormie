import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { chromium, webkit } from 'playwright';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { sealText } from '../../apps/web/share-links.mjs';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-reading-page-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const owner = app.store.createUser('synthetic-reading@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(owner.id, { kind: 'session' });
  async function createLink(text, hours = 24) {
    const sealed = await sealText(text);
    const response = await fetch(origin + '/api/v1/reading-links', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + session.token,
        'Content-Type': 'application/json',
        'X-Tormie-User-ID': owner.id,
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ ciphertext: sealed.ciphertext, hours }),
    });
    assert.equal(response.status, 201);
    const link = await response.json();
    const url = origin + '/api/v1/reading/' + link.id;
    return { url, href: url + '#' + sealed.key, key: sealed.key, id: link.id, ciphertext: sealed.ciphertext };
  }
  return { app, origin, createLink };
}

function channels(value) {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value);
  assert.ok(match, 'Expected an opaque rgb color, received ' + value);
  return match.slice(1, 4).map(Number);
}
function luminance(value) {
  const [r, g, b] = channels(value).map(component => {
    const channel = component / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(foreground, background) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

async function inspect(page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const main = document.querySelector('main');
    const state = document.querySelector('[data-state]');
    const article = document.querySelector('[data-reading]');
    return {
      title: document.title,
      lang: document.documentElement.lang,
      background: body.backgroundColor,
      color: body.color,
      fontFamily: body.fontFamily,
      fontSize: parseFloat(body.fontSize),
      lineHeight: parseFloat(body.lineHeight),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      mainText: main?.innerText || '',
      stateText: state?.innerText || '',
      stateHidden: state?.hidden ?? null,
      stateRole: state?.getAttribute('role'),
      stateMuted: state ? getComputedStyle(state.querySelector('p')).color : null,
      stateHeading: state ? getComputedStyle(state.querySelector('h1')).color : null,
      articleText: article?.textContent ?? null,
      articleHidden: article?.hidden ?? null,
    };
  });
}

test('a public reading link remains a calm readable page through valid, missing-key, wrong-key and unavailable states', async t => {
  const { app, origin, createLink } = await fixture(t);
  const text = '咖啡馆 10:30 · 记得带上书。\n\n周二下午在窗边读完了这本书，想记下这个安静的时刻。\n\nhttps://example.invalid/a-very-long-unbroken-address-that-should-wrap-without-horizontal-overflow-or-clipping';
  const active = await createLink(text);
  const expired = await createLink(text, 1);
  app.store.db.prepare('UPDATE reading_links SET expires=0 WHERE id=?').run(expired.id);
  const browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
  t.after(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const response = await page.goto(active.href, { waitUntil: 'networkidle' });
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /^text\/html/);
  const valid = await inspect(page);
  assert.equal(valid.articleText, text);
  assert.equal(valid.articleHidden, false);
  assert.equal(valid.stateHidden, true);
  assert.equal(valid.title, 'Shared note · Tormie');
  assert.equal(valid.lang, 'zh');
  assert.equal(valid.background, 'rgb(255, 253, 248)');
  assert.equal(valid.color, 'rgb(37, 42, 40)');
  assert.match(valid.fontFamily, /Georgia/);
  assert.ok(valid.fontSize >= 18 && valid.lineHeight / valid.fontSize >= 1.6);
  assert.equal(valid.overflow, false);
  assert.ok(contrast(valid.color, valid.background) >= 7);

  await page.goto(active.url, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'This reading link is incomplete' }).waitFor();
  const missingKey = await inspect(page);
  assert.equal(missingKey.articleHidden, true);
  assert.equal(missingKey.stateHidden, false);
  assert.equal(missingKey.stateRole, 'alert');
  assert.match(missingKey.stateText, /This reading link is incomplete/);
  assert.match(missingKey.stateText, /#/);
  assert.equal(missingKey.title, 'Reading link · Tormie');
  assert.equal(missingKey.overflow, false);
  assert.ok(contrast(missingKey.stateHeading, missingKey.background) >= 4.5);
  assert.ok(contrast(missingKey.stateMuted, missingKey.background) >= 4.5);

  await page.goto(active.url + '#not-a-valid-key', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'This reading link could not be opened' }).waitFor();
  const wrongKey = await inspect(page);
  assert.equal(wrongKey.articleHidden, true);
  assert.equal(wrongKey.stateHidden, false);
  assert.match(wrongKey.stateText, /This reading link could not be opened/);
  assert.match(wrongKey.stateText, /share it again/);
  assert.equal(wrongKey.overflow, false);

  const expiredResponse = await page.goto(expired.url, { waitUntil: 'networkidle' });
  assert.equal(expiredResponse.status(), 404);
  assert.match(expiredResponse.headers()['content-type'], /^text\/html/);
  const expiredPage = await inspect(page);
  assert.match(expiredPage.stateText, /This reading link is no longer available/);
  assert.doesNotMatch(expiredPage.mainText, /"error"|request_id/);
  assert.equal(expiredPage.title, 'Reading link · Tormie');
  assert.equal(expiredPage.overflow, false);
  assert.ok(contrast(expiredPage.stateHeading, expiredPage.background) >= 4.5);

  const malformedResponse = await page.goto(origin + '/api/v1/reading/not-a-link', { waitUntil: 'networkidle' });
  assert.equal(malformedResponse.status(), 404);
  assert.match(malformedResponse.headers()['content-type'], /^text\/html/);
  const malformed = await inspect(page);
  assert.equal(malformed.stateText, expiredPage.stateText);
  assert.equal(malformed.overflow, false);

  const zhContext = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  t.after(() => zhContext.close());
  const zhPage = await zhContext.newPage();
  await zhPage.goto(active.url, { waitUntil: 'networkidle' });
  await zhPage.getByRole('heading', { name: '此阅读链接不完整' }).waitFor();
  const zhIncomplete = await inspect(zhPage);
  assert.equal(zhIncomplete.lang, 'zh-Hans');
  assert.equal(zhIncomplete.title, '阅读链接 · Tormie');
  assert.match(zhIncomplete.stateText, /#/);
  assert.equal(zhIncomplete.overflow, false);
  const zhExpiredResponse = await zhPage.goto(expired.url, { waitUntil: 'networkidle' });
  assert.equal(zhExpiredResponse.status(), 404);
  await zhPage.getByRole('heading', { name: '此阅读链接已失效' }).waitFor();
  const zhExpired = await inspect(zhPage);
  assert.equal(zhExpired.lang, 'zh-Hans');
  assert.equal(zhExpired.title, '阅读链接 · Tormie');
  assert.match(zhExpired.stateText, /重新分享/);
  assert.equal(zhExpired.overflow, false);

  const darkContext = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  t.after(() => darkContext.close());
  const darkPage = await darkContext.newPage();
  await darkPage.goto(active.href, { waitUntil: 'networkidle' });
  const dark = await inspect(darkPage);
  assert.equal(dark.background, 'rgb(24, 28, 26)');
  assert.equal(dark.color, 'rgb(231, 236, 232)');
  assert.notEqual(dark.background, valid.background);
  assert.ok(contrast(dark.color, dark.background) >= 7);
  assert.equal(dark.overflow, false);

  const noScript = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  t.after(() => noScript.close());
  const noScriptPage = await noScript.newPage();
  const noScriptResponse = await noScriptPage.goto(active.href, { waitUntil: 'load' });
  assert.equal(noScriptResponse.status(), 200);
  assert.match(await noScriptPage.locator('main').innerText(), /JavaScript is needed to open this link/);

  const desktopContext = await browser.newContext({ viewport: { width: 1100, height: 820 } });
  t.after(() => desktopContext.close());
  const desktopPage = await desktopContext.newPage();
  await desktopPage.goto(active.href, { waitUntil: 'networkidle' });
  const desktop = await inspect(desktopPage);
  const maxWidth = await desktopPage.locator('main').evaluate(node => node.getBoundingClientRect().width);
  assert.ok(maxWidth <= 38 * desktop.fontSize + 1, 'desktop reading column stays near 38em');
  assert.equal(desktop.overflow, false);
  assert.deepEqual(errors, []);
});

test('a lost response to link creation retries the same sealed request and leaves one link', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-reading-retry-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const owner = app.store.createUser('synthetic-link-retry@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(owner.id, { kind: 'session' });
  const moduleSource = readFileSync(new URL('../../apps/web/share-links.mjs', import.meta.url));
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/test.html') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><dialog id="share"><details class="share-export-options" open><div class="share-export-menu"><p>old</p></div></details></dialog>');
      return;
    }
    if (request.method === 'GET' && request.url === '/share-links.mjs') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(moduleSource);
      return;
    }
    app.handle(request, response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  const creates = [];
  let lost = false;
  await page.goto(origin + '/test.html');
  await page.exposeFunction('syntheticRequest', async (path, options = {}) => {
    const response = await fetch(origin + '/api/v1' + path, {
      method: options.method || 'GET',
      headers: {
        Authorization: 'Bearer ' + session.token,
        'X-Tormie-User-ID': owner.id,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || String(response.status));
    if (path === '/reading-links' && options.method === 'POST') {
      creates.push({ body: options.body, idempotencyKey: options.idempotencyKey, data });
      if (!lost) {
        lost = true;
        throw new Error('Synthetic lost response');
      }
    }
    return data;
  });
  await page.evaluate(async () => {
    const { installReadingLinks } = await import('/share-links.mjs');
    const dialog = document.querySelector('#share');
    dialog.showModal();
    const copy = {
      links: 'Reading links',
      done: 'Done',
      linkConsent: 'Anyone with the link can read this text.',
      expires: 'Expires',
      hour: '1 hour',
      day: '1 day',
      week: '1 week',
      createLink: 'Create link',
      copyLink: 'Copy link',
      copied: 'Copied',
      failed: 'Could not create link. Try again.',
      revoke: 'Revoke',
      publicLinksUnavailable: 'Public links unavailable',
    };
    installReadingLinks({
      dialog,
      signal: new AbortController().signal,
      controls: () => {},
      request: window.syntheticRequest,
      origin: location.origin,
      alive: () => true,
      label: key => copy[key] ?? key,
      words: () => 'Synthetic retry note',
    });
  });
  await page.locator('[data-reading-links]').click();
  const sheet = page.locator('.edition-links');
  await sheet.waitFor();
  await page.waitForFunction(() => !document.querySelector('.edition-links [data-create]')?.disabled);
  await sheet.locator('[data-create]').click();
  await page.waitForFunction(() => document.querySelector('.edition-links [role=status]')?.textContent.includes('Could not'));
  await page.waitForFunction(() => !document.querySelector('.edition-links [data-create]')?.disabled);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM reading_links').get().n, 1);
  assert.equal(creates.length, 1);
  await sheet.locator('[data-create]').click();
  await sheet.locator('[data-created] input').waitFor();
  const value = await sheet.locator('[data-created] input').inputValue();
  const rows = app.store.db.prepare('SELECT id FROM reading_links').all();
  assert.equal(rows.length, 1);
  assert.match(value, new RegExp('/api/v1/reading/' + rows[0].id + '#'));
  assert.equal(creates.length, 2);
  assert.equal(creates[1].idempotencyKey, creates[0].idempotencyKey);
  assert.deepEqual(creates[1].body, creates[0].body);
  assert.equal(creates[1].data.id, creates[0].data.id);
});
