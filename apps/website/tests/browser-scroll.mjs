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
  assert.deepEqual(errors, []);
  assert.deepEqual(api, []);
} finally {
  await browser?.close();
  await server?.close();
}
