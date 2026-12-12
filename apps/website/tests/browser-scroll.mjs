import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build, preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
let server, browser;
try {
  let base = process.env.TORMIE_WEBSITE_QA_URL;
  if (!base) {
    await build({ root, logLevel: 'silent' });
    server = await preview({ root, logLevel: 'silent', preview: { host: '127.0.0.1', port: 0 } });
    base = `http://127.0.0.1:${server.httpServer.address().port}/`;
  }
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [], api = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/web-status' && request.method() === 'GET') return;
    if (path.startsWith('/api/')) api.push(request.method() + ' ' + path);
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    // Touching the viewport can already be "intersecting" with zero visible area.
    await page.locator('#why').evaluate(el => scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight, behavior: 'instant' }));
    await page.waitForTimeout(150);
    await page.mouse.move(width * .6, height * .6);
    const travel = await page.locator('#why').evaluate(el => el.offsetHeight - el.querySelector('.relay-stage').clientHeight);
    async function wheel(direction) {
      const distance = height + travel * .23;
      for (let i = 0; i < 11; i++) { await page.mouse.wheel(0, direction * distance / 11); await page.waitForTimeout(50); }
      await page.waitForTimeout(500);
      return Number(await page.locator('#why').getAttribute('data-relay-time'));
    }
    const entered = await wheel(1);
    assert.ok(entered > 1 && entered < 2, `native wheel must activate the relay after touching its entry edge: ${entered}`);
    await page.locator('#why').evaluate(el => scrollTo({ top: scrollY + el.getBoundingClientRect().top + el.offsetHeight, behavior: 'instant' }));
    await page.waitForTimeout(150);
    const returned = await wheel(-1);
    assert.ok(returned > 4.5 && returned < 6.4, `native wheel must reactivate the relay on returning from its exit edge: ${returned}`);
    console.log(JSON.stringify({ width, height, nativeWheelEntry: entered, nativeWheelReturn: returned }));
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(await page.locator('.email-field button span:first-child').isVisible(), 'Show the invitation action in words');
  assert.ok(await page.locator('.email-field input').evaluate(el => el.clientWidth >= 240), 'Keep room for the email address');

  // Navigation and the installer notice must also work without the session script.
  const downloads = await browser.newPage({ javaScriptEnabled: false, reducedMotion: 'reduce' });
  for (const width of [320, 480, 640, 800, 1024, 1440]) {
    await downloads.setViewportSize({ width, height: 800 });
    await downloads.goto(new URL('/download/', base).href);
    const links = downloads.locator('.device-jump a');
    assert.equal(await links.count(), 6);
    assert.deepEqual(await links.evaluateAll(items => items.flatMap(link => {
      const rect = link.getBoundingClientRect();
      return !document.querySelector(link.hash) || rect.height < 44 || rect.right > innerWidth || rect.left < 0
        ? [link.hash] : [];
    })), [], 'Every device must have a reachable, full-size target');
    for (const device of ['phone', 'watch']) {
      const preview = downloads.locator('.preview-' + device);
      const caption = downloads.locator('.' + device + '-margin-note');
      if (await caption.isVisible()) {
        const image = await preview.boundingBox();
        const text = await caption.boundingBox();
        assert.ok(image.x + image.width <= text.x, device + ' preview overlaps its caption at ' + width);
      }
    }
    await downloads.locator('.device-jump a[href="#windows"]').focus();
    await downloads.keyboard.press('Enter');
    await downloads.waitForURL('**/download/#windows');
    assert.match(await downloads.locator('#windows-requirements').innerText(), /unsigned/);
    assert.equal(await downloads.locator('#windows .get-button').getAttribute('aria-describedby'), 'windows-requirements');
    assert.equal(await downloads.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await downloads.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(api, []);
} finally {
  await browser?.close();
  await server?.close();
}
