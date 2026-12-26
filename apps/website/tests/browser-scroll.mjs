import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { creativeSources } from '../src/creative-package.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const viewports = [[1440, 900], [390, 844]];

async function checkHomepage(page, base, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(base, { waitUntil: 'networkidle' });
  for (const id of ['hero-title', 'how-it-works', 'why', 'principles', 'testflight']) {
    assert.ok(await page.locator('#' + id).isVisible(), `Missing #${id} at ${width}px`);
  }
  for (const href of ['/playground/?platform=web', '/download/', '/story/']) {
    assert.ok(await page.locator(`a[href="${href}"]:visible`).count(), `Missing link to ${href}`);
  }
  const chat = page.locator('#sample-chat');
  const answer = chat.locator('[data-answer]');
  const photos = chat.locator('[data-pictures] img:visible');
  const followups = chat.locator('button[data-followup]:visible');
  const originals = page.locator('dialog#originals');
  const sources = chat.locator('button[data-sources]');
  const initial = await answer.innerText();
  assert.ok(initial.trim());
  assert.equal(await followups.count(), 2);
  assert.equal(await photos.count(), 3);
  assert.ok(await photos.evaluateAll(images => images.every(image => image.naturalWidth > 0 && image.alt)));

  async function checkSources() {
    await sources.click();
    await originals.waitFor({ state: 'visible' });
    const text = await originals.innerText();
    for (const source of creativeSources) assert.ok(text.includes(source.text), `Missing original: ${source.title}`);
    await page.keyboard.press('Escape');
    await originals.waitFor({ state: 'hidden' });
    assert.ok(await sources.evaluate(el => document.activeElement === el), 'Return focus to the source button');
  }

  await checkSources();
  await followups.first().click();
  assert.equal(await photos.count(), 2);
  const shorter = await answer.innerText();
  assert.ok(shorter.trim() && shorter !== initial, 'The shorter plan should have a new reply');
  await checkSources();
  await chat.locator('button[data-reset]').click();
  assert.equal(await answer.innerText(), initial);
  assert.equal(await photos.count(), 3);
  await followups.last().click();
  assert.ok(![initial, shorter].includes(await answer.innerText()), 'Follow-ups should produce distinct replies');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Horizontal overflow at ${width}px`);
  const gallery = page.locator('.essay-viewer');
  await photos.first().click();
  await gallery.waitFor({ state: 'visible' });
  await page.keyboard.press('ArrowRight');
  assert.equal(await gallery.locator('h3').innerText(), 'An ordinary beginning');
  await page.keyboard.press('Escape');

  for (const platform of ['iphone', 'watch', 'mac', 'web']) {
    await page.locator('#tab-' + platform).click();
    assert.ok(await page.locator('#tour-' + platform + ' img').isVisible());
  }
  await page.locator('#principles summary').first().click();
  assert.ok(await page.locator('#principles details[open] p').isVisible());
  assert.equal(await page.locator('#access-form').evaluate(form => form.checkValidity()), false);
  const invitation = await page.locator('#access-form').evaluate(async form => {
    const { email, consent } = form.elements;
    email.value = 'synthetic@example.invalid';
    consent.checked = true;
    const originalFetch = window.fetch;
    const results = [];
    try {
      for (const ok of [false, true]) {
        let finish;
        window.fetch = () => new Promise(resolve => { finish = resolve; });
        form.requestSubmit();
        results.push(email.disabled && consent.disabled);
        finish(Response.json({ ok }, { status: ok ? 200 : 400 }));
        await new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (!email.disabled) {
              observer.disconnect();
              resolve();
            }
          });
          observer.observe(email, { attributes: true, attributeFilter: ['disabled'] });
        });
        results.push(!email.disabled && !consent.disabled, email.value, consent.checked);
      }
    } finally {
      window.fetch = originalFetch;
    }
    return results;
  });
  assert.deepEqual(invitation, [true, true, 'synthetic@example.invalid', true, true, true, '', false]);
  console.log(JSON.stringify({ width, height, homepage: 'sources, follow-ups, reset, gallery, tabs and FAQ' }));

  await page.locator('.try-demo').click();
  const input = page.locator('#chatInput');
  await input.waitFor({ state: 'visible' });
  await page.waitForLoadState('networkidle');
  assert.equal(await input.inputValue(), 'What could I photograph this weekend?');
  assert.equal(await page.locator('.aui-message').count(), 0);
  await page.locator('#sendButton').click();
  const links = page.locator('.aui-message .card-citation');
  await links.first().waitFor({ state: 'visible' });
  assert.equal(await links.count(), 3);
  if (width > 680) {
    await links.first().hover();
    await page.locator('.card-citation-preview-text').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.card-citation-preview-text').innerText(), creativeSources[1].text);
  }
  await links.first().click();
  // The dialog opens with a loading status before the cited version is ready.
  const original = page.locator('dialog[open] .original-content');
  await original.waitFor({ state: 'visible' });
  assert.equal(await original.innerText(), creativeSources[1].text);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await input.focus();
  await input.fill('Make it shorter');
  assert.equal(await input.inputValue(), 'Make it shorter');
  await page.locator('#sendButton').click();
  await page.getByText(/Give it ten minutes/).first().waitFor({ state: 'attached' });
  assert.ok(await page.evaluate(() => [...document.images].filter(img => img.offsetWidth).every(img => img.naturalWidth > 0)));

  await page.goto(new URL('/playground/?platform=mac', base).href);
  await page.locator('[data-mac-discuss]').first().click();
  await page.locator('#mac-analyze').click();
  const firstReply = await page.locator('#mac-answer p').innerText();
  await page.locator('#mac-close-chat').click();
  await page.locator('[data-mac-discuss]').nth(1).click();
  await page.locator('#mac-analyze').click();
  assert.notEqual(await page.locator('#mac-answer p').innerText(), firstReply);
  console.log(JSON.stringify({ width, height, playground: 'Web draft, send, citations, follow-up and distinct Mac replies' }));
}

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
  page.setDefaultTimeout(8000);
  const errors = [], api = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/web-status' && request.method() === 'GET') return;
    if (path.startsWith('/api/')) api.push(request.method() + ' ' + path);
  });
  for (const [width, expected] of [[390, 'mac-compact'], [1024, 'mac-compact'], [1440, 'mac']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(new URL('/download/#mac', base).href);
    const mac = page.locator('#mac .shot img');
    await mac.scrollIntoViewIfNeeded();
    await mac.evaluate(image => image.decode());
    const preview = await mac.evaluate(image => image.currentSrc);
    assert.ok(preview.endsWith('/' + expected + '.webp'));
    await mac.click();
    const enlarged = page.locator('.viewer[open] img');
    await enlarged.evaluate(image => image.decode());
    assert.ok((await enlarged.getAttribute('src')).endsWith('/mac.webp'));
    await page.keyboard.press('Escape');
    console.log(JSON.stringify({ width, macPreview: expected, enlarged: 'mac' }));
  }
  for (const [width, height] of viewports) await checkHomepage(page, base, width, height);

  await page.goto(new URL('/story/', base).href, { waitUntil: 'networkidle' });
  for (const [width, height] of viewports) {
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
