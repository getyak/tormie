'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

// Only synthetic browser transports. No sign-in/provider or native app launch.
function held(t) {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  t.after(release);
  return { waiting, release };
}
async function brand(page) {
  const screen = page.locator('.tormie-opening');
  await screen.getByRole('heading', { name: 'Tormie', exact: true }).waitFor();
  const image = screen.locator('.opening-companion');
  assert.equal(await image.getAttribute('alt'), '');
  assert.equal(await image.getAttribute('aria-hidden'), 'true');
  return { screen, image };
}

for (const width of [1440, 320]) test(`the ${width}px first paint keeps its brand through real stylesheet and session waits`, async t => {
  const { page, calls } = await workspace(t, { signedIn: false, count: 0, viewport: { width, height: 844 } });
  const styles = held(t), session = held(t), checkingSession = held(t);
  await page.route('**/design/workspace.css', async route => { await styles.waiting; await route.continue().catch(() => {}); });
  await page.route('**/api/v1/auth/session', async route => {
    checkingSession.release();
    await session.waiting;
    await route.fulfill({ json: { user: null } });
  });
  await page.reload({ waitUntil: 'commit' });
  const { screen, image } = await brand(page);
  await screen.getByRole('status').filter({ hasText: 'Opening Tormie…' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.opening-companion')?.naturalWidth > 0);
  const first = await image.boundingBox();
  // Discovery now overlaps the held stylesheet. Keep both routes installed until handoff.
  await checkingSession.waiting;
  styles.release();
  await page.getByRole('status').filter({ hasText: 'Checking your sign-in…' }).waitFor();
  const checking = await page.locator('.opening-companion').boundingBox();
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(first[key] - checking[key]) <= 1, key + ' changed across startup');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // Real handoff completes as soon as the actual pending session is released.
  const response = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/auth/session');
  session.release();
  assert.equal((await response).status(), 200);
  await page.locator('#authForm').waitFor();
  assert.equal(await page.locator('.tormie-opening').count(), 0);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('keyboard cancellation keeps branded recovery and mouse retry opens the real sign-in form', async t => {
  const { page, calls } = await workspace(t, { signedIn: false, count: 0 });
  const session = held(t);
  await page.route('**/api/v1/auth/session', async route => { await session.waiting; await route.fallback().catch(() => {}); }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await brand(page);
  const cancel = page.getByRole('button', { name: 'Cancel opening Tormie', exact: true });
  await cancel.waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await cancel.evaluate(node => node === document.activeElement), true);
  assert.equal(await cancel.evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  await page.keyboard.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'Opening Tormie was stopped.' }).waitFor();
  await brand(page);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('#authForm').waitFor();
  session.release();
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('a returning account keeps the companion through desktop-style failure and retry', async t => {
  const { page, user, calls } = await workspace(t, { count: 0 });
  const config = held(t), styles = held(t);
  await page.route('**/api/v1/config', async route => {
    await route.fulfill({ json: { auth: { providers: { email: true } }, capabilities: { desktop_application: true, shared_workspace: true } } });
    config.release();
  });
  await page.route('**/api/v1/auth/session', async route => { await config.waiting; await route.fulfill({ json: { user } }); });
  await page.route('**/desktop-application-base.css', async route => { await styles.waiting; await route.abort(); }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('status').filter({ hasText: 'Opening workspace…' }).waitFor();
  await brand(page);
  styles.release();
  await page.getByRole('alert').filter({ hasText: 'The workspace could not open.' }).waitFor();
  await brand(page);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('.shell.desktop-surface').waitFor();
  assert.equal(await page.locator('.tormie-opening').count(), 0);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('a missing picture and failed boot script retain readable, keyboard-operable retry', async t => {
  const { page } = await workspace(t, { signedIn: false, count: 0, viewport: { width: 320, height: 568 } });
  await page.route('**/design/assets/tormie/opening.webp', route => route.abort());
  await page.route('**/boot.js', route => route.abort(), { times: 1 });
  await page.reload();
  const { screen, image } = await brand(page);
  await screen.getByRole('status').filter({ hasText: 'Tormie could not load.' }).waitFor();
  assert.equal(await image.evaluate(node => node.naturalWidth), 0);
  assert.ok((await image.boundingBox()).height > 0);
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('link', { name: 'Retry', exact: true }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.locator('#authForm').waitFor();
});

test('no JavaScript still shows the companion, status and enabling instructions', async t => {
  const { page, context } = await workspace(t, { signedIn: false, count: 0 });
  const plain = await context.browser().newContext({ javaScriptEnabled: false, serviceWorkers: 'block', viewport: { width: 320, height: 568 } });
  t.after(() => plain.close());
  const nojs = await plain.newPage();
  await nojs.goto(page.url());
  const { screen } = await brand(nojs);
  await screen.getByText('Enable JavaScript to open Tormie.', { exact: true }).waitFor();
  assert.equal(await screen.getByRole('status').innerText(), 'Opening Tormie…');
});

test('reduced motion and 200% zoom keep the opening still and inside a narrow viewport', async t => {
  const { page } = await workspace(t, { signedIn: false, count: 0, viewport: { width: 320, height: 568 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const session = held(t);
  await page.route('**/api/v1/auth/session', async route => { await session.waiting; await route.fallback().catch(() => {}); }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Checking your sign-in…', { exact: true }).waitFor();
  const { image } = await brand(page);
  await page.evaluate(() => { document.body.style.zoom = '2'; });
  assert.equal(await image.evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.equal(await image.evaluate(node => node.getAnimations().length), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const cancel = page.getByRole('button', { name: 'Cancel opening Tormie', exact: true });
  await cancel.scrollIntoViewIfNeeded();
  assert.ok((await cancel.boundingBox()).height >= 44);
  await cancel.click();
  await page.getByRole('alert').waitFor();
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await retry.scrollIntoViewIfNeeded();
  const bounds = await retry.boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 568);
});

test('verified Notes opens without settings, chat or the rich editor and preserves early input', async t => {
  const {page,user,records}=await workspace(t,{count:1});
  const editor=held(t), requests=[];
  page.on('request',r=>requests.push(new URL(r.url()).pathname));
  await page.route('**/api/v1/auth/session',r=>r.fulfill({json:{user,workspace:{capabilities:{desktop_application:true,shared_workspace:true}}}}));
  await page.route('**/account-devices.css',r=>r.abort());
  await page.route('**/vendor/vditor/dist/js/lute/lute.min.js',async r=>{await editor.waiting;await r.continue().catch(()=>{});});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('.desktop-surface [data-record="'+records[0].id+'"]').first().waitFor();
  assert.equal(requests.filter(p=>p==='/api/v1/records').length,1);
  assert.deepEqual(requests.filter(p=>/account-(devices|settings)\.css|account-conversation\.mjs|\/vendor\/vditor\//.test(p)),[]);
  await page.locator('[data-capture-rest]').click();
  const raw=page.locator('#desktop-capture');
  await raw.pressSequentially('Synthetic early input');
  editor.release();
  await page.locator('[data-editor-ready=true]').waitFor();
  assert.equal(await raw.inputValue(),'Synthetic early input');
  assert.equal(await raw.isVisible(),true);
  assert.equal(requests.filter(p=>p.endsWith('/lute.min.js')).length,1);
});

test('Chinese startup localizes checking, cancellation and network recovery', async t => {
  const { page } = await workspace(t, { signedIn: false, count: 0, viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'zh-CN' });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  await page.route('**/api/v1/auth/session', async route => { await gate; await route.abort('failed').catch(() => {}); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('status').filter({ hasText: '正在检查登录状态…' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-Hans');
  const cancel = page.getByRole('button', { name: '取消打开 Tormie', exact: true });
  await cancel.waitFor();
  await cancel.click();
  await page.getByRole('alert').filter({ hasText: '已停止打开 Tormie。准备好后请重试。' }).waitFor();
  assert.equal(await page.title(), 'Tormie · 登录');
  const retry = page.getByRole('button', { name: '重试', exact: true });
  assert.equal(await retry.isVisible(), true);
  assert.equal(await page.getByRole('button', { name: '取消打开 Tormie', exact: true }).isVisible(), false);
  release();
  await retry.click();
  await page.getByRole('alert').filter({ hasText: '无法连接 Tormie。登录状态已保留，准备好后请重试。' }).waitFor();
});

test('Chinese sign-in fallback localizes unavailable message and cancel label', async t => {
  const { page, context } = await workspace(t, { signedIn: false, count: 0, viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'zh-CN' });
  await context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { mode: 'server', providers: { email: false, google: false, apple: false }, identity_policy: 'email-scoped-v1' }, capabilities: {} } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('alert').filter({ hasText: '此服务暂时无法登录。' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '重试', exact: true }).isVisible(), true);
  assert.equal(await page.locator('#cancelBoot').getAttribute('aria-label'), '取消打开 Tormie');
});
