import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';
import { createPlaceSearch } from '../../apps/web/place-search.mjs';

test('a replaced place query discards late candidate results', async () => {
  let resolveOld, finishNew;
  const events = [];
  const next = new Promise(resolve => { finishNew = resolve; });
  const search = createPlaceSearch({
    isCurrent: () => true,
    request: (path, { signal }) => {
      if (path.includes('old')) return new Promise(resolve => {
        resolveOld = () => { assert.equal(signal.aborted, true); resolve({ places: ['old'] }); };
      });
      return Promise.resolve({ places: ['new'] });
    },
    onResult: result => { events.push(...result.places); finishNew(); },
    onFailure: error => assert.fail(error),
  });
  search.run('q=old', { immediate: true });
  search.run('q=new', { immediate: true });
  await next;
  resolveOld();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['new']);
});

test('Web and Mac Notes place browsing and edits share an account and open its originals', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-places-'));
  const providerQueries = [];
  const photon = { type: 'FeatureCollection', features: [{
    type: 'Feature', geometry: { type: 'Point', coordinates: [135.758, 34.985] },
    properties: { osm_type: 'N', osm_id: 987654321, name: 'Observation Deck', city: 'Kyoto', country: 'Japan', osm_value: 'viewpoint' },
  }] };
  const application = createApplication({
    config: configuration({ TORMIE_DATA_DIR: join(directory, 'service'), TORMIE_AI_PROVIDER: 'none' }),
    fetchImpl: async url => {
      const request = new URL(url);
      assert.equal(request.origin, 'https://photon.komoot.io');
      providerQueries.push(request.searchParams.get('q'));
      return Response.json(photon);
    },
  });
  const server = createPreviewServer({ application });
  let helper, browser;
  t.after(async () => {
    await browser?.close();
    if (helper && helper.exitCode === null && helper.signalCode === null) {
      const ended = once(helper, 'exit');
      helper.kill('SIGTERM');
      await ended;
    }
    await closePreviewServer(server, application);
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const credentials = { email: 'places@example.invalid', password: 'synthetic-password' };
  const registration = await fetch(origin + '/api/v1/auth/email/register', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...credentials, client: 'native' }),
  });
  assert.equal(registration.status, 201);
  const account = await registration.json();
  const guide = application.onboarding.get(account.user.id);
  application.onboarding.save(account.user.id, { expected_version: guide.version, status: 'skipped', step: 'finish' }, 'synthetic-places-guide');
  async function call(path, { method = 'GET', bytes, body } = {}) {
    const response = await fetch(origin + '/api/v1' + path, {
      method, headers: { Authorization: 'Bearer ' + account.access_token, 'X-Tormie-User-ID': account.user.id, 'Idempotency-Key': randomUUID(),
        'Content-Type': bytes ? 'image/png' : 'application/json', ...(bytes ? { 'X-Filename': 'synthetic-station.png' } : {}) },
      body: bytes || (body && JSON.stringify(body)),
    });
    const payload = await response.json();
    assert.ok(response.ok, JSON.stringify(payload));
    return payload;
  }
  const bytes = await sharp({ create: { width: 24, height: 12, channels: 3, background: '#315943' } }).png().toBuffer();
  const { asset } = await call('/assets', { method: 'POST', bytes });
  const text = 'Synthetic station photo and the original caption.';
  const { record } = await call('/records', { method: 'POST', body: { text, kind: 'image', assets: [asset.id] } });
  const { record: oldNote } = await call('/records', { method: 'POST', body: {
    text: 'Synthetic older Kyoto record.', meta: { capture_context: { place: { city: 'Kyoto' } } },
  } });
  for (let index = 1; index <= 4; index++) {
    await call('/records', { method: 'POST', body: {
      text: 'Synthetic area note ' + index, meta: { capture_context: { place: { city: 'Riverton', district: 'North' } } },
    } });
  }
  const { places } = await call('/places/search?q=' + encodeURIComponent('京都駅'));
  await call('/records/' + record.id + '/places', { method: 'PUT', body: { role: 'captured', selection_token: places[0].selection_token } });
  await call('/records/' + record.id + '/places', { method: 'PUT', body: { role: 'mentioned', selection_token: places[0].selection_token } });

  const pi = join(directory, 'pi'), vault = join(directory, 'vault');
  await Promise.all([copyFile('apps/macos-prototype/tests/fake-pi.mjs', pi), copyFile('apps/macos-prototype/tests/fixture-vault.mjs', vault)]);
  await Promise.all([chmod(pi, 0o700), chmod(vault, 0o700)]);
  helper = spawn(process.execPath, ['apps/macos-prototype/server.mjs'], {
    env: { ...process.env, PORT: '0', TORMIE_PROTO_DATA: join(directory, 'mac'),
      TORMIE_PI_BIN: pi, TORMIE_KEYCHAIN_HELPER: vault, TORMIE_FIXTURE_VAULT: join(directory, 'mac-credentials.json'), TORMIE_SERVICE_URL: origin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const helperURL = await new Promise((resolve, reject) => {
    let stderr = '', stdout = '';
    helper.stderr.on('data', chunk => { stderr += chunk; });
    helper.stdout.on('data', chunk => {
      stdout += chunk;
      for (const line of stdout.split('\n')) {
        try { const response = JSON.parse(line); if (response.ready) resolve(response.url); } catch {}
      }
    });
    helper.once('error', reject);
    helper.once('exit', code => reject(Error('Mac helper exited ' + code + ': ' + stderr)));
  });
  const live = process.env.TORMIE_PLACES_LIVE_MAP === '1';
  const evidence = process.env.TORMIE_PLACES_MAP_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
  const pages = [];
  for (const host of ['web', 'mac']) {
    const context = await browser.newContext({ viewport: { width: 1240, height: 820 }, serviceWorkers: 'block' });
    if (!live) await context.route('https://tiles.openfreemap.org/**', route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(live ? 45000 : 14000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.goto(host === 'web' ? origin : helperURL);
    await page.locator(host === 'web' ? '#authEmail' : '#auth-email').fill(credentials.email);
    await page.locator(host === 'web' ? '#authPassword' : '#auth-password').fill(credentials.password);
    await page.locator(host === 'web' ? '#authSubmit' : '#sign-in-form button[type="submit"]').click();

    await page.locator('#sidebar-more-toggle').waitFor();
    assert.equal(await page.locator('[data-desktop-route="places"]').isVisible(), false);
    await page.locator('#sidebar-more-toggle').click();
    await page.getByRole('menuitem', { name: 'Places', exact: true }).click();
    const panel = page.locator('.places-panel');
    const input = page.getByRole('searchbox', { name: 'Search saved places' });
    const station = panel.getByRole('button', { name: /Kyoto Station.*1 note/ });
    await station.waitFor();
    await panel.getByRole('button', { name: /Kyoto Prefecture, Japan · City-level record/ }).waitFor();

    if (live) {
      const liveMap = page.locator('[data-map-state=ready]');
      await liveMap.waitFor();
      const size = await liveMap.boundingBox();
      assert.ok(size.width > 250 && size.height > 200);
      if (evidence) await page.screenshot({ path: join(evidence, host + '-desktop-paper.png') });
      await page.locator('.places-pin').filter({ hasText: /^1$/ }).first().waitFor();
    } else {
      await page.getByText('The basemap could not load.', { exact: false }).waitFor();
    }
    const area = panel.getByRole('button', { name: /Riverton · North.*4 notes/ });
    await area.waitFor();
    await input.fill('Riverton');
    await area.waitFor();
    await page.locator('.places-style').waitFor({ state: 'hidden' });
    assert.equal(await panel.locator('.places-row').count(), 1);
    if (evidence) await page.screenshot({ path: join(evidence, host + '-area.png') });
    await area.click();
    assert.equal(await panel.locator('.places-note-row').count(), 4);
    await panel.locator('.places-back').click();
    await area.waitFor();
    await input.fill('Louvre');
    await panel.getByText('No saved places match this name.').waitFor();
    await input.fill('京都車站');
    await station.waitFor();
    if (live) {
      const pin = page.getByRole('button', { name: 'Kyoto Station, Kyoto, Japan, 1 note' });
      await pin.click();
    } else await station.click();
    await panel.getByRole('heading', { name: 'Kyoto Station' }).waitFor();
    const entry = panel.getByRole('button', { name: /Synthetic station photo.*Captured here.*Mentioned/ });
    await entry.waitFor();
    assert.equal(await panel.locator('.places-note-row').count(), 1);
    await page.getByRole('button', { name: 'Night', exact: true }).click();
    await entry.waitFor();
    if (live) {
      await page.locator('[data-map-state=ready][data-map-style-active=night]').waitFor();
      const mappedCanvas = page.locator('.places-canvas canvas.maplibregl-canvas');
      assert.match(await mappedCanvas.evaluate(node => getComputedStyle(node).filter), /invert/);
      if (evidence) await page.screenshot({ path: join(evidence, host + '-desktop-night.png') });
    }
    await entry.click();
    await page.locator('.ar-original').getByText(text).waitFor();
    await page.getByRole('button', { name: 'Inspect synthetic-station.png' }).click();
    const image = page.getByRole('img', { name: 'Saved image preview' });
    await image.waitFor();
    await image.evaluate(node => node.decode());
    assert.equal(await image.evaluate(node => node.naturalWidth), 24);
    await page.getByRole('button', { name: 'Close original', exact: true }).click();
    await page.getByRole('button', { name: 'Close workspace', exact: true }).click();
    await panel.getByRole('heading', { name: 'Kyoto Station', exact: true }).waitFor();
    await page.locator('#sidebar-nav-records').click();
    pages.push(page);
  }
  assert.deepEqual(providerQueries, []);

  const [, mac] = pages;
  const card = mac.locator('[data-record="' + oldNote.id + '"]');
  await card.locator('[data-desktop-menu]').click();
  await mac.getByRole('menuitem', { name: 'More', exact: true }).click();
  await mac.getByRole('menuitem', { name: 'Edit places', exact: true }).click();
  const editor = mac.getByRole('dialog', { name: 'Edit places' });
  const editorSearch = editor.getByRole('searchbox');
  await editor.getByText('Kyoto Prefecture, Japan · City-level record', { exact: true }).first().waitFor();
  await editorSearch.fill('Synthetic unknown place phrase'); // Private search must never leave this account service.
  await editor.getByText('No known places match this name.').waitFor();
  assert.deepEqual(providerQueries, []);
  await editor.getByRole('button', { name: 'Find new places' }).click();
  assert.equal(await editorSearch.inputValue(), '');
  await editorSearch.fill('Observation Deck');
  await editor.getByRole('button', { name: /Observation Deck.*Kyoto, Japan.*viewpoint/ }).click();
  await editor.getByRole('button', { name: 'Save place', exact: true }).click();
  await editor.waitFor({ state: 'detached' });
  assert.deepEqual(providerQueries, ['Observation Deck']);
  const saved = await call('/places');
  assert.ok(saved.places.find(place => place.label === 'Observation Deck').notes.some(note => note.id === oldNote.id && note.role === 'captured'));
  assert.equal(saved.places.some(place => place.precision === 'area' && place.notes.some(note => note.id === oldNote.id)), false);
  assert.equal((await call('/records/' + oldNote.id)).record.version, 1);

  const [web] = pages;
  await web.setViewportSize({ width: 390, height: 790 });
  await web.locator('.shell[data-sidebar-mode="drawer"]').waitFor();
  const sidebarToggle = web.getByRole('button', { name: 'Toggle sidebar' });
  if (await sidebarToggle.getAttribute('aria-expanded') === 'false') await sidebarToggle.click();
  await web.locator('#sidebar-more-toggle').click();
  await web.getByRole('menuitem', { name: 'Places', exact: true }).click();
  // Returning to Places restores the station and the previous query.
  await web.locator('.places-panel').getByRole('heading', { name: 'Kyoto Station', exact: true }).waitFor();
  const restoredSearch = web.getByRole('searchbox', { name: 'Search saved places' });
  assert.equal(await restoredSearch.inputValue(), '京都車站');
  await restoredSearch.fill('');
  const place = web.locator('.places-panel').getByRole('button', { name: /Observation Deck/ });
  await place.click();
  await web.locator('.places-panel').getByRole('heading', { name: 'Observation Deck' }).waitFor();
  const areas = await web.locator('.places-layout').evaluate(node => {
    const map = node.querySelector('.places-map').getBoundingClientRect();
    const panel = node.querySelector('.places-panel').getBoundingClientRect();
    return { right: panel.right, mapBottom: map.bottom, panelTop: panel.top };
  });
  assert.ok(areas.right <= 390);
  assert.ok(areas.panelTop >= areas.mapBottom);
  if (live) {
    await web.locator('[data-map-state=ready]').waitFor();
    if (evidence) await web.screenshot({ path: join(evidence, 'web-narrow.png') });
  }
});

test('recent capture places match across scripts without copying fixes, tokens or cleared places', async () => {
  const {recentPlaces} = await import('../../apps/web/place-search.mjs');
  const place = {id:'osm:N12',label:'上海站',detail:'Railway',latitude:31,longitude:121,
    precision:'place',aliases:['Shanghai'],selection_token:'discard'};
  const records = [{meta:{capture_context:{place_text:'Café',location:{latitude:1,longitude:2}}}},
    {meta:{capture_context:{selected_place:place}}}, {meta:{capture_context:{selected_place:place}}},
    {meta:{capture_context:{place_text:'Cleared'}},pendingEdit:{capturePlace:null}}];
  assert.deepEqual(recentPlaces(records,'cafe')[0].value,{place_text:'Café'});
  assert.deepEqual(recentPlaces(records,'shang').map(p=>p.id),['osm:N12']);
  assert.equal(recentPlaces(records,'上')[0].value.selected_place.selection_token,undefined);
  assert.equal(recentPlaces(records,'').length,2);
});
