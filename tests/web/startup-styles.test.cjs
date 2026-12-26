'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

// Synthetic local transports only. No sign-in provider, live service or native app.
function held(t) {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  t.after(release);
  return { waiting, release };
}
const optionalStyles = ['/design/workspace-sharing.css', '/design/workspace-onboarding.css', '/design/workspace-record-work.css', '/design/workspace-chat.css'];

test('holding only an optional feature stylesheet still starts the workspace and reaches editable notes', async t => {
  const { page, calls } = await workspace(t, { count: 1 });
  const styles = held(t);
  let started;
  const requested = new Promise(resolve => { started = resolve; });
  await page.route('**/design/workspace-sharing.css', async route => {
    started();
    await styles.waiting;
    await route.continue().catch(() => {});
  }, { times: 1 });
  const moduleRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/workspace.mjs', { timeout: 5000 });
  await page.reload({ waitUntil: 'commit' });
  await moduleRequest;
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').waitFor();
  assert.equal(await page.evaluate(() => { const input = document.querySelector('#captureInput'); return !input.disabled && !input.readOnly; }), true);
  assert.equal(await page.locator('.tormie-opening').count(), 0);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('link[data-opening-optional]')].map(link => link.getAttribute('href'))), optionalStyles);
  assert.equal(await page.evaluate(() => document.querySelector('link[href="/design/workspace-sharing.css"]')?.media), 'print');
  assert.equal(await page.evaluate(() => document.querySelectorAll('link[data-opening-style]').length), 17);
  await requested;
  styles.release();
  await page.waitForFunction(() => {
    const link = document.querySelector('link[href="/design/workspace-sharing.css"]');
    return link?.media === 'all' && !!link.sheet;
  });
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('the desktop workspace mounts while an optional stylesheet is held', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true } },
    capabilities: { desktop_application: true, shared_workspace: true, ai: false, voice: false, sync: true, record_tags: true },
  } }));
  const styles = held(t);
  await page.route('**/design/workspace-sharing.css', async route => { await styles.waiting; await route.continue().catch(() => {}); }, { times: 1 });
  const moduleRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/workspace.mjs', { timeout: 5000 });
  await page.reload({ waitUntil: 'commit' });
  await moduleRequest;
  await page.locator('.shell.desktop-surface').waitFor();
  await page.locator('[data-record]').first().waitFor();
  await page.locator('[data-capture-rest]').waitFor();
  assert.equal(await page.locator('.tormie-opening').count(), 0);
  styles.release();
  await page.waitForFunction(() => document.querySelector('link[href="/design/workspace-sharing.css"]')?.media === 'all');
});

test('a failed optional feature stylesheet does not block startup and sharing restores its styles on demand', async t => {
  const { page, calls } = await workspace(t, { count: 1 });
  let aborted = 0;
  await page.route('**/design/workspace-sharing.css', route => { aborted++; return route.abort(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').waitFor();
  assert.equal(await page.locator('.tormie-opening').count(), 0);
  assert.equal(await page.getByText('Tormie could not load. Try opening it again.', { exact: true }).count(), 0);
  // The failed optional link is removed so the sharing feature can request it again.
  await page.waitForFunction(() => !document.querySelector('link[href="/design/workspace-sharing.css"]'));
  assert.equal(aborted, 1);
  await page.unroute('**/design/workspace-sharing.css');
  await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  await page.locator('.share-studio').waitFor();
  await page.waitForFunction(() => {
    const link = document.querySelector('link[href="/design/workspace-sharing.css"]');
    return !!link?.sheet && (!link.media || link.media === 'all');
  });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.share-studio')).display === 'flex');
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('a failed required opening stylesheet never mounts the workspace and retry recovers', async t => {
  const { page, calls } = await workspace(t, { signedIn: false, count: 0 });
  // Preloading fetches the module even if required CSS fails. Track
  // evaluation separately so we can detect a premature workspace startup.
  const source = await require('node:fs/promises').readFile(require.resolve('../../apps/web/workspace.mjs'), 'utf8');
  await page.route('**/workspace.mjs', route => route.fulfill({
    contentType: 'text/javascript', body: 'window.workspaceEvaluated = true;\n' + source,
  }));
  await page.route('**/design/workspace.css', route => route.abort(), { times: 1 });
  await page.reload({ waitUntil: 'commit' });
  const screen = page.locator('#startup-screen');
  await screen.getByRole('status').filter({ hasText: 'Tormie could not load. Try opening it again.' }).waitFor();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#authForm').count(), 0);
  assert.equal(await page.evaluate(() => window.workspaceEvaluated), undefined);
  const retry = page.getByRole('link', { name: 'Retry', exact: true });
  await retry.waitFor();
  await retry.click();
  await page.locator('#authForm').waitFor();
  assert.equal(await page.evaluate(() => window.workspaceEvaluated), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});
