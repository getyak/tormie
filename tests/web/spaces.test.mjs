import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

test('Library Projects in the live desktop shell files a bug, updates it from a note, and opens exact evidence', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-spaces-browser-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic' });
  const fetchImpl = async (_url, options) => {
    const { note, items } = JSON.parse(JSON.parse(options.body).messages[1].content);
    const content = { action: 'update', item_id: items[0].id, quote: note, proposed_status: 'verify' };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] });
  };
  const application = createApplication({ config, fetchImpl });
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
  grantSyntheticProcessing(application, user);
  const guide = application.onboarding.get(user.id);
  application.onboarding.save(user.id, { expected_version: guide.version, status: 'skipped', step: 'finish' }, 'synthetic-skip-guide');

  await page.goto(origin);
  await page.locator('#sidebar-nav-library').click();
  const search = page.getByRole('searchbox', { name: 'Search films, people, and books' });
  await page.getByRole('button', { name: 'Books', exact: true }).click();
  await page.getByText(/Include the book title/).waitFor();
  await search.fill('Synthetic draft');
  await page.getByRole('button',{name:'Projects',exact:true}).click();
  assert.equal(await page.locator('[data-desktop-route="spaces"]').count(), 0);
  assert.equal(await page.locator('#sidebar-nav-library').getAttribute('aria-current'), 'page');
  await page.locator('.desktop-panels [data-library-action="back"]').click();
  assert.equal(await search.inputValue(), 'Synthetic draft');
  assert.equal(await page.getByRole('button', { name: 'Books', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button',{name:'Projects',exact:true}).click();
  await page.getByText('New project', { exact: true }).click();
  await page.getByLabel('Project name').fill('Bug Inbox');
  await page.getByLabel('Template').selectOption('bugs');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('heading', { name: 'Bug Inbox' }).waitFor();
  await page.getByRole('button', { name: 'Report a bug' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Save button clips titles');
  await page.getByLabel('Original note').fill('Synthetic repro: enter a long title and open Notes.');
  await page.getByRole('button', { name: 'Save item' }).click();
  const heading = name => page.getByRole('heading', { name, exact: true });
  const openColumn = page.getByRole('region', { name: 'Open', exact: true });
  await openColumn.getByRole('heading', { name: 'Save button clips titles' }).waitFor();
  await page.getByText('Automatic organization', { exact: false }).first().click();
  await page.getByRole('button', { name: 'Turn on for new notes' }).click();
  await page.getByRole('button', { name: 'Turn off' }).waitFor();

  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const followup = 'Synthetic fix ready to verify. Please retest the long Save title.';
  await page.getByRole('textbox', { name: 'New record', exact: true }).fill(followup);
  const saving = page.waitForResponse(response => /\/api\/v1\/(?:records|library\/captures)$/.test(response.url()) && response.request().method() === 'POST', { timeout: 8000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = await saving.catch(async error => {
    throw new Error(error.message + '\n' + await page.locator('main').innerText());
  });
  assert.equal(saved.status(), 201, await saved.text());
  await page.locator('#sidebar-nav-library').click();
  await page.getByRole('button',{name:'Projects',exact:true}).click();
  await heading('Bug Inbox').waitFor();
  await page.getByText('Sources & history').click();
  await page.getByText('Tormie suggested To verify.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Apply status' }).click();
  await page.getByRole('region', { name: 'To verify', exact: true }).getByRole('heading', { name: 'Save button clips titles' }).waitFor();
  await page.getByRole('button', { name: /Open original · v1/ }).first().click();
  await page.locator('.desktop-workspace-dialog').getByText(followup, { exact: true }).filter({ visible: true }).first().waitFor();
  await page.getByRole('button', { name: 'Close workspace', exact: true }).click();
  await heading('Bug Inbox').waitFor();

  await page.goto(origin + '/?view=spaces');
  await page.getByRole('region', { name: 'To verify', exact: true }).getByRole('heading', { name: 'Save button clips titles' }).waitFor();
  await page.setViewportSize({ width: 390, height: 820 });
  assert.equal(await page.locator('.desktop-panels').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  if (process.env.TORMIE_SPACES_SCREENSHOT) await page.screenshot({ path: process.env.TORMIE_SPACES_SCREENSHOT });
  assert.deepEqual(errors, []);
});
