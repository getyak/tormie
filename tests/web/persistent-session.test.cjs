'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

test('returning Web users discover their session while configuration is still pending', async t => {
  const { page } = await workspace(t);
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const discovered = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/config', async route => { await held; await route.fallback(); }, { times: 1 });
  await page.route('**/api/v1/auth/session', async route => { started(); await route.fallback(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await discovered;
  assert.equal(await page.locator('#authForm').count(), 0);
  await page.locator('[data-record]').first().waitFor();
  release();
  assert.equal(await page.locator('#authForm').count(), 0);
});

test('temporary startup failure keeps sign-in recovery separate and retries when online', async t => {
  const { page } = await workspace(t);
  await page.route('**/api/v1/auth/session', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service restart.' } }) }), { times: 1 });
  await page.reload();
  await page.getByRole('button', { name: 'Try again', exact: true }).waitFor();
  assert.equal(await page.locator('#authForm').count(), 0);
  assert.equal(await page.locator('.auth-card').count(), 0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.locator('[data-record]').first().waitFor();
  assert.equal(await page.locator('#authForm').count(), 0);
});

test('verified Web sessions can open through a configuration failure without a login detour', async t => {
  const { page } = await workspace(t);
  await page.route('**/api/v1/config', route => route.abort('failed'), { times: 1 });
  await page.reload();
  await page.locator('[data-record]').first().waitFor();
  assert.equal(await page.locator('#authForm').count(), 0);
});

test('a long-open Web workspace renews through an account-bound session check', async t => {
  const { page, user } = await workspace(t);
  const renewed = page.waitForRequest(request => request.url().endsWith('/api/v1/auth/session'));
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 86400001;
    window.dispatchEvent(new Event('online'));
  });
  assert.equal((await renewed).headers()['x-tormie-user-id'], user.id);
  assert.equal(await page.locator('#authForm').count(), 0);
});

test('sign-out during deferred configuration rediscovers usable provider entrances', async t => {
  const { page } = await workspace(t);
  let release, calls = 0;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  await page.route('**/api/v1/config', async route => {
    if (++calls === 1) await held;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ auth: { providers: { email: false, google: true, apple: true } }, capabilities: {} }) }).catch(() => {});
  });
  await page.reload();
  await page.locator('[data-record]').first().waitFor();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Continue with Google', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Continue with Apple', exact: true }).isVisible(), true);
  assert.equal(await page.locator('#authForm').count(), 0);
  release();
});
