import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';

test('Library ignores legacy boards and opens the gallery for old spaces links', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-spaces-browser-'));
  const application = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }) });
  const server = createPreviewServer({ application });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch();
  t.after(async () => {
    await browser.close();
    await closePreviewServer(server, application);
    await rm(directory, { recursive: true, force: true });
  });
  const context = await browser.newContext({ viewport: { width: 1380, height: 860 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const register = await context.request.post(origin + '/api/v1/auth/email/register', {
    headers: { Origin: origin }, data: { email: 'tormie-spaces-test@example.invalid', password: 'synthetic-password', client: 'web' },
  });
  assert.equal(register.status(), 201);
  const { user } = await register.json();
  const guide = application.onboarding.get(user.id);
  application.onboarding.save(user.id, { expected_version: guide.version, status: 'skipped', step: 'finish' }, 'synthetic-skip-guide');

  const boardRequests = [];
  page.on('request', request => {
    if (/\/(?:panels(?:[/?]|$)|desktop-panels\.)/.test(request.url())) boardRequests.push(request.url());
  });
  await page.goto(origin);
  await page.locator('#sidebar-nav-library').click();
  await page.getByRole('button',{name:'Collections',exact:true}).click();
  const search = page.getByRole('searchbox', { name: 'Search films, people, and books' });
  await page.getByRole('button', { name: 'Books', exact: true }).click();
  await page.getByText(/Include the book title/).waitFor();
  await search.fill('Synthetic draft');
  assert.equal(await page.locator('.library-destinations summary, [data-library-action=projects]').count(), 0);
  assert.ok(await page.getByRole('button', { name: 'Library settings' }).isVisible());
  await page.goto(origin + '/?view=spaces');
  await page.locator('.spaces-heading [data-page=new]').waitFor();
  await page.locator('.space-menu summary').click();
  await page.locator('[data-page=access]').waitFor();
  assert.ok(await page.locator('[data-page=trash]').isVisible());
  assert.equal(await page.locator('[data-library-action=projects], .desktop-panels').count(), 0);
  assert.deepEqual(boardRequests, []);
  assert.deepEqual(errors, []);
});
