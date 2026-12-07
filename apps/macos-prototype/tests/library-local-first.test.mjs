import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { webkit } from 'playwright';
import { clearLibraryBrowseCache, readLibraryBrowseCache, rememberLibraryBrowse } from '../library-browse-cache.mjs';

function entry(name, type, summary = name) {
  const id = randomUUID(), entity = { id: randomUUID(), name, type, revision: 1 };
  return { id, type: { film:'film.watch', book:'book.reading', person:'person.observation' }[type],
    revision: 1, occurred_at: '2026-12-05T10:00:00Z', summary, fields: {}, evidence_kind: 'direct_experience',
    entities: [{ ...entity, role: 'primary' }],
    source: { record_id: randomUUID(), version: 1, coordinate: 'original_text', quote: 'Synthetic original quote' } };
}

test('the local browse cache bounds its cursor chain, filters retired sources and rejects an old owner', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-library-cache-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const owner = { id: randomUUID(), origin: 'https://example.test' };
  const store = { directory, data: { owner, records: [] } };
  const film = entry('雨夜河流', 'film', 'Synthetic film');
  const book = entry('Synthetic ｒａｉｎｙ Field Notes', 'book', 'Read on a cloudy afternoon.');
  const page = (entries, next_cursor = null) => ({ entries, next_cursor });
  assert.equal(readLibraryBrowseCache(store), null);
  assert.equal(rememberLibraryBrowse(store, { limit: 20, query: '雨夜' }), null);
  rememberLibraryBrowse(store, { limit: 20 })(page([film], 'head'));
  rememberLibraryBrowse(store, { limit: 20, cursor: 'another-owner-cursor' })(page([book]));
  assert.deepEqual(readLibraryBrowseCache(store).entries.map(item => item.id), [film.id]);
  rememberLibraryBrowse(store, { limit: 20, cursor: 'head' })(page([book]));
  rememberLibraryBrowse(store, { limit: 20 })(page([film], 'head'));
  assert.deepEqual(readLibraryBrowseCache(store, { query: 'rainy', type: 'book' }).entries.map(item => item.id), [book.id]);
  assert.deepEqual(readLibraryBrowseCache(store, { query: 'ＲＥＡＤ', type: 'book' }).entries.map(item => item.id), [book.id]);
  assert.deepEqual(readLibraryBrowseCache(store, { query: '雨夜' }).entries.map(item => item.id), [film.id]);
  assert.equal(readLibraryBrowseCache(store).next_cursor, null);
  const timeline = readLibraryBrowseCache(store, { entityID: book.entities[0].id });
  assert.equal(timeline.entity.name, book.entities[0].name);
  assert.deepEqual(timeline.entries[0].source, book.source);

  const reopened = { directory, data: { owner, records: [{ id: film.source.record_id, version: 2 }] } };
  assert.deepEqual(readLibraryBrowseCache(reopened).entries.map(item => item.id), [book.id]);
  reopened.data.cardState = { deleted: { [book.source.record_id]: { version: 1 } } };
  assert.deepEqual(readLibraryBrowseCache(reopened).entries, []);
  const anotherOwner = { directory, data: { owner: { ...owner, id: randomUUID() }, records: [] } };
  assert.equal(readLibraryBrowseCache(anotherOwner), null);

  const obsolete = rememberLibraryBrowse(store, { limit: 20 });
  rememberLibraryBrowse(store, { limit: 20 })(page([book], 'new-head'));
  obsolete(page([film]));
  assert.deepEqual(readLibraryBrowseCache(store).entries.map(item => item.id), [book.id]);
  const updating = rememberLibraryBrowse(store, { limit: 20 });
  clearLibraryBrowseCache(store);
  updating(page([film]));
  assert.equal(readLibraryBrowseCache(store), null);
  assert.equal(existsSync(join(directory, 'library-browse.json')), false);
});

async function until(operation, accepts) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await operation();
    if (accepts(result)) return result;
    await pause(25);
  }
  throw new Error('The fixture did not reach the expected state.');
}

test('Mac Library shows local content and search before slow service results and survives an offline restart', { timeout: 45_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-library-host-'));
  const vault = join(directory, 'fixture-vault');
  copyFileSync(new URL('./fixture-vault.mjs', import.meta.url), vault);
  chmodSync(vault, 0o700);

  const user = { id: randomUUID(), email: 'library-fixture@example.test' };
  const expires = new Date(Date.now() + 3_600_000).toISOString();
  const saved = entry('雨夜河流', 'film', 'Synthetic local film entry');
  const updated = { ...saved, revision: 2, summary: 'Synthetic refreshed film entry' };
  const calls = [];
  let responseEntry = saved, offline = false;
  let gate = null;
  const capabilities = { desktop_application: true, shared_library: true };
  const remote = createServer(async (request, response) => {
    const endpoint = new URL(request.url, 'http://fixture').pathname.replace('/api/v1', '');
    const reply = (body, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
    if (offline) return reply({ error: { message: 'Synthetic service unavailable' } }, 503);
    if (endpoint === '/config') return reply({ auth: { providers: { email: true } }, capabilities });
    if (endpoint === '/auth/email/login') return reply({ user, access_token: 'synthetic-library-token', expires_at: expires });
    if (request.headers.authorization !== 'Bearer synthetic-library-token' || request.headers['x-tormie-user-id'] !== user.id) return reply({}, 401);
    if (endpoint === '/auth/session') return reply({ user, session: { expires_at: expires } });
    if (endpoint === '/records') return reply({ records: [], total: 0 });
    if (endpoint === '/sync') return reply({ changes: [], cursor: '0', has_more: false });
    if (endpoint === '/auth/logout') return reply({ ok: true });
    if (endpoint === '/library/search') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      calls.push(body);
      if (gate) await gate.promise;
      const entries = body.query && !responseEntry.entities[0].name.includes(body.query) ? [] : [responseEntry];
      return reply({ entries, entities: entries.flatMap(item => item.entities), next_cursor: null });
    }
    return reply({}, 404);
  });
  remote.listen(0, '127.0.0.1');
  await once(remote, 'listening');
  const serviceURL = 'http://127.0.0.1:' + remote.address().port;
  const data = join(directory, 'data');
  let host, browser;
  async function stopHost() {
    if (!host || host.exitCode !== null || host.signalCode !== null) return;
    const stopped = once(host, 'exit');
    host.kill('SIGTERM');
    await stopped;
  }
  t.after(async () => {
    gate?.resolve();
    await browser?.close();
    await stopHost();
    remote.closeAllConnections();
    await new Promise(resolve => remote.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  async function startHost() {
    host = spawn(process.execPath, ['apps/macos-prototype/server.mjs'], {
      env: { ...process.env, PORT: '0', TORMIE_START_DEMO: '0', TORMIE_PROTO_DATA: data, TORMIE_SERVICE_URL: serviceURL,
        TORMIE_PI_BIN: join(directory, 'unused-pi'), TORMIE_CODEX_BIN: join(directory, 'unused-codex'),
        TORMIE_CLAUDE_BIN: join(directory, 'unused-claude'), TORMIE_KEYCHAIN_HELPER: vault, TORMIE_FIXTURE_VAULT: join(directory, 'session.json') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const url = await new Promise((resolve, reject) => {
      let output = '';
      host.stdout.on('data', chunk => {
        output += chunk;
        for (const line of output.split('\n')) {
          try { const ready = JSON.parse(line); if (ready.ready) resolve(ready.url); } catch { /* Wait for the readiness line. */ }
        }
      });
      host.once('error', reject);
      host.once('exit', code => reject(new Error('Mac fixture exited before readiness: ' + code)));
    });
    const root = await fetch(url);
    const cookie = root.headers.get('set-cookie').split(';')[0];
    const status = async () => (await (await fetch(url + '/api/account/status', { headers: { cookie } })).json()).account;
    const request = async (path, body, identity) => {
      const account = identity ?? await status();
      return fetch(url + '/api/' + path, { method: body ? 'POST' : 'GET',
        headers: { cookie, origin: url, 'x-tormie-prototype': '1', 'content-type': 'application/json',
          'x-tormie-workspace': account.workspaceKey, 'x-tormie-epoch': String(account.generation) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    };
    return { url, status, request };
  }
  let app = await startHost();
  await until(app.status, status => status.capabilities?.shared_library);
  assert.equal((await app.request('account/login', { email: user.email, password: 'synthetic' })).status, 200);
  assert.deepEqual(await (await app.request('library/local-browse')).json(), { data: null });
  assert.equal((await app.request('shared/library/search', { limit: 20 })).status, 200);
  const localResponse = await app.request('library/local-browse?q=' + encodeURIComponent('雨夜'));
  assert.equal(localResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await localResponse.json()).data.entries.map(item => item.id), [saved.id]);

  browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(app.url + '/?view=library');
  const search = page.getByRole('searchbox', { name: 'Search films, people, and books' });
  const localLabel = page.getByText('Showing entries saved on this Mac.', { exact: true });
  const entries = page.locator('.desktop-library .library-entries');
  gate = Promise.withResolvers();
  responseEntry = updated;
  await page.locator('#sidebar-nav-library').click();
  await entries.getByText(saved.summary, { exact: true }).waitFor();
  await localLabel.waitFor();
  await search.fill('雨夜');
  await search.press('Enter');
  await entries.getByText(saved.summary, { exact: true }).waitFor();
  await until(() => calls, recent => recent.some(body => body.query === '雨夜'));
  assert.equal(await search.inputValue(), '雨夜');
  await search.evaluate(input => {
    input.focus();
    input.setSelectionRange(1, 1);
    window.syntheticLibraryInput = input;
  });

  gate.resolve();
  gate = null;
  await entries.getByText(updated.summary, { exact: true }).waitFor();
  await localLabel.waitFor({ state: 'hidden' });
  assert.equal(await search.inputValue(), '雨夜');
  assert.equal(await search.evaluate(input => input === window.syntheticLibraryInput && input === document.activeElement && input.selectionStart === 1), true);

  await stopHost();
  offline = true;
  app = await startHost();
  const signedIn = await until(app.status, status => status.status === 'signed_in' && !status.configurationLoading);
  assert.equal(signedIn.capabilities.shared_library, true);
  await page.goto(app.url + '/?view=library');
  await page.locator('#sidebar-nav-library').click();
  await entries.getByText(updated.summary, { exact: true }).waitFor();
  await page.locator('.desktop-library').getByRole('button', { name: /雨夜河流/ }).click();
  await page.getByRole('heading', { name: 'Timeline' }).waitFor();
  await entries.getByText(updated.summary, { exact: true }).click();
  await page.getByText('Synthetic original quote', { exact: true }).waitFor();
  await page.locator('.desktop-library').getByRole('button', { name: 'Open original · version 1' }).waitFor();
  await page.locator('#sidebar-nav-library').click();
  await search.fill('unknown local title');
  await search.press('Enter');
  await page.getByRole('heading', { name: 'No matching entries on this Mac' }).waitFor();
  await localLabel.waitFor();

  // The account can reconnect and update its copy after an offline startup,
  // even though this helper's initial capability discovery was unavailable.
  offline = false;
  responseEntry = { ...updated, revision: 3, summary: 'Synthetic reconnected film entry' };
  assert.equal((await app.request('shared/library/search', { limit: 20 })).status, 200);
  assert.equal((await (await app.request('library/local-browse')).json()).data.entries[0].summary, responseEntry.summary);
  offline = true;

  const cacheKey = createHash('sha256').update(serviceURL + '\n' + user.id).digest('hex');
  const cacheFile = join(data, 'accounts', cacheKey, 'library-browse.json');
  assert.equal(existsSync(cacheFile), true);
  assert.equal((await app.request('account/logout', {})).status, 200);
  assert.equal(existsSync(cacheFile), false);
  assert.equal((await app.request('library/local-browse', undefined, signedIn)).status, 409);
});
