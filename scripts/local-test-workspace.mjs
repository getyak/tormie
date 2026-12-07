#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { link, mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TormieClient } from '../packages/cli/client.mjs';
import { createApplication } from '../server/http.mjs';
import { configuration } from '../server/config.mjs';
import { recoverSeededBundleBaseline, rememberSeededBundleRecord } from '../server/record-bundle-import.mjs';
import { passwordHash, Store } from '../server/store.mjs';
import { createPreviewServer, closePreviewServer } from './serve.mjs';

process.umask(0o077);
const email = process.env.TORMIE_LOCAL_TEST_EMAIL;
const production = 'https://api.tormie.com';
let user;
const volume = '/Volumes/AgentColdStore';
const root = join(volume, 'Backups/Tormie/local-test-workspace');
const source = join(root, 'source.json');
const media = join(root, 'originals');
const workspaceHost = name => name === 'default' ? 'tormie-test.localhost:4174' : `tormie-test-${name}.localhost:4174`;
const validID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const signature = (secret, scope, nonce) => createHmac('sha256', secret).update(`${scope}:${nonce}`).digest('hex');
const matches = (expected, received) => typeof received === 'string' && /^[a-f0-9]{64}$/.test(received)
  && timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
class WorkspaceError extends Error {}
const require = (condition, message) => { if (!condition) throw new WorkspaceError(message); };
const display = ({ records, assets, syncedAt }) => ({ notes: records.length, originals: assets.length, syncedAt });

function password() {
  try {
    return execFileSync('/usr/bin/security', ['find-generic-password', '-s', 'com.cubxxw.agents.default-data-workspace', '-a', email, '-w'], {
      stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000,
    }).toString().replace(/\r?\n$/, '');
  } catch { throw new WorkspaceError('The dedicated test password is unavailable in Keychain.'); }
}

async function privateVolume() {
  require(email, 'Set TORMIE_LOCAL_TEST_EMAIL in the private operator environment.');
  execFileSync('/usr/bin/python3', [join(homedir(), '.local/bin/dev-private-store'), 'check'], { stdio: 'ignore' });
  require(await realpath(join(volume, 'Backups/Tormie')) === join(volume, 'Backups/Tormie'), 'Unexpected backup path.');
  await mkdir(root, { recursive: true, mode: 0o700 });
  require(await realpath(root) === root && ((await stat(root)).mode & 0o077) === 0, 'The workspace directory must be private.');
  const authority = await readFile(join(root, 'account.json'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new WorkspaceError('The verified test account is not configured on this Mac.');
    throw error;
  }).then(JSON.parse);
  require(authority.origin === production && authority.email === email && validID.test(authority.user), 'The test account authority is invalid.');
  user = authority.user;
}

async function readSource() {
  const snapshot = JSON.parse(await readFile(source, 'utf8'));
  require(snapshot.format === 1 && snapshot.origin === production && snapshot.user === user && snapshot.email === email, 'Cached source identity does not match the test account.');
  return snapshot;
}

async function retryRead(read) {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); } catch (error) {
      if (attempt === 2 || ![0, 408, 429, 500, 502, 503, 504].includes(error.status)) throw error;
      await delay((attempt + 1) * 900);
    }
  }
}

async function download(client, asset) {
  const destination = join(media, asset.sha256);
  const existing = await stat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing) {
    const checksum = createHash('sha256');
    for await (const chunk of createReadStream(destination)) checksum.update(chunk);
    require(existing.size === asset.size_bytes && checksum.digest('hex') === asset.sha256, 'Cached original checksum mismatch.');
    return;
  }
  let response, bytes;
  try {
    response = await fetch(`${production}/api/v1/assets/${asset.id}`, {
      headers: { Authorization: `Bearer ${client.token}`, 'X-Tormie-User-ID': user }, redirect: 'error', signal: AbortSignal.timeout(120_000),
    });
    if (response.ok) bytes = Buffer.from(await response.arrayBuffer());
  } catch { throw Object.assign(new WorkspaceError('The original transfer was interrupted.'), { status: 0 }); }
  if (!response.ok) throw Object.assign(new Error('Unable to download an original.'), { status: response.status });
  require(bytes.length === asset.size_bytes && hash(bytes) === asset.sha256, 'Downloaded original checksum mismatch.');
  const temporary = `${destination}.${randomUUID()}.pending`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, destination);
  } finally { await unlink(temporary).catch(() => {}); }
}

async function withRemote(action) {
  const client = new TormieClient({ baseUrl: production, token: null });
  try {
    const login = await client.login(email, password());
    client.token = login.access_token;
    const session = await client.session();
    require(session.user?.id === user && session.user.email === email, 'Remote identity differs from the dedicated test account.');
    client.expectedUserId = user;
    return await action(client);
  } finally { if (client.token) await client.request('/auth/logout', { method: 'POST', body: {} }); }
}

async function syncLocked() {
  await mkdir(media, { mode: 0o700, recursive: true });
  require(await realpath(media) === media, 'Unexpected originals path.');
  return withRemote(async client => {
    const records = new Map(), assets = new Map(), cursors = new Set();
    let cursor, total;
    do {
      const page = await retryRead(() => client.notes({ limit: 100, cursor }));
      total ??= page.total;
      require(Number.isSafeInteger(total) && page.total === total, 'The remote Notes count changed during sync.');
      for (const record of page.records) {
        require(record.user_id === user && validID.test(record.id) && !records.has(record.id) && Number.isSafeInteger(record.version) && record.version > 0, 'Invalid or duplicate record in source.');
        const { id, user_id, text, kind, captured_at, created_at, updated_at, version, tags, meta } = record;
        const originals = record.assets.map(asset => {
          const { id, user_id, sha256, size_bytes, filename, mime_type, created_at } = asset;
          require(validID.test(id) && user_id === user && /^[a-f0-9]{64}$/.test(sha256) && Number.isSafeInteger(size_bytes) && size_bytes > 0 && size_bytes <= 100 * 1024 * 1024, 'Invalid original metadata.');
          const original = { id, user_id, sha256, size_bytes, filename, mime_type, created_at, url: `/api/v1/assets/${id}` };
          if (assets.has(id)) require(JSON.stringify(assets.get(id)) === JSON.stringify(original), 'Conflicting metadata for the same original.');
          assets.set(id, original);
          return original;
        });
        records.set(id, { id, user_id, text, kind, captured_at, created_at, updated_at, version, tags, meta, assets: originals, deleted_at: null });
      }
      cursor = page.next_cursor;
      require(!cursor || !cursors.has(cursor), 'The remote Notes cursor repeated.');
      cursors.add(cursor);
      if (cursors.size % 10 === 0) console.log(JSON.stringify({ phase: 'notes', received: records.size, total }));
    } while (cursor);
    require(total === records.size && total > 0 && (await client.notes({ limit: 1 })).total === total, 'The remote Notes count could not be reconciled.');
    const originals = [...assets.values()];
    const snapshot = { format: 1, origin: production, user, email, syncedAt: new Date().toISOString(), records: [...records.values()], assets: originals };
    const staged = `${source}.${randomUUID()}.pending`;
    try {
      await writeFile(staged, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600, flush: true });
      await rename(staged, source);
    } finally { await unlink(staged).catch(() => {}); }
    return display(snapshot);
  });
}

function runLocked(worker, lock) {
  execFileSync('/usr/bin/lockf', ['-k', '-t', '0', join(root, lock), process.execPath, process.argv[1], worker], { stdio: 'inherit' });
}

async function sync() {
  runLocked('sync-worker', 'sync.lock');
  return sourceStatus();
}

async function sourceStatus() {
  const snapshot = await readSource();
  const digests = new Set(snapshot.assets.map(asset => asset.sha256));
  let cached = 0;
  for (const digest of digests) {
    if (await stat(join(media, digest)).then(info => info.isFile()).catch(error => { if (error.code !== 'ENOENT') throw error; return false; })) cached++;
  }
  return { ...display(snapshot), uniqueOriginals: digests.size, originalsCached: cached };
}

async function linkCached(digest, destination) {
  require(/^[a-f0-9]{64}$/.test(digest), 'Invalid cached original digest.');
  try { await link(join(media, digest), destination); }
  catch (error) { if (!['ENOENT', 'EEXIST'].includes(error.code)) throw error; }
}

async function linkWorkspaceOriginals(data) {
  const directory = join(data, 'assets', user);
  require(await realpath(directory) === directory, 'Unexpected workspace originals path.');
  const db = new DatabaseSync(join(data, 'tormie.sqlite'), { readOnly: true });
  let originals;
  try { originals = db.prepare('SELECT DISTINCT sha256 AS digest FROM assets WHERE user_id=?').all(user); }
  finally { db.close(); }
  for (const { digest } of originals) await linkCached(digest, join(directory, digest));
}

async function fillOriginals(name) {
  const snapshot = await readSource();
  const byDigest = new Map(snapshot.assets.map(asset => [asset.sha256, asset]));
  const originals = [...byDigest.values()].sort((left, right) => left.size_bytes - right.size_bytes);
  const data = join(root, 'workspaces', name);
  const haveWorkspace = await readFile(join(data, 'ready.json'), 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
  try {
    await withRemote(async client => {
      let originalIndex = 0, completed = 0, failed = 0;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (originalIndex < originals.length) {
          const asset = originals[originalIndex++];
          try {
            await retryRead(() => download(client, asset));
            if (++completed % 25 === 0) {
              if (haveWorkspace) await linkWorkspaceOriginals(data);
              console.log(JSON.stringify({ phase: 'originals', verified: completed, total: originals.length }));
            }
          } catch { failed++; }
        }
      }));
      require(!failed, `${failed} originals could not be verified. Run originals again to resume.`);
    });
  } finally { if (haveWorkspace) await linkWorkspaceOriginals(data); }
  return sourceStatus();
}

async function prepare(name) {
  const data = join(root, 'workspaces', name);
  const ready = join(data, 'ready.json');
  const existing = await readFile(ready, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing) {
    require(await realpath(data) === data && JSON.parse(existing).user === user, 'Unexpected cached workspace identity.');
    return data;
  }
  let snapshot = await readSource().catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!snapshot) { await sync(); snapshot = await readSource(); }
  const parent = join(root, 'workspaces');
  await mkdir(parent, { mode: 0o700, recursive: true });
  require(await realpath(parent) === parent, 'Unexpected workspaces path.');
  const staging = await mkdtemp(join(parent, `.${name}-`));
  try {
    const originalDirectory = join(staging, 'assets', user);
    await mkdir(originalDirectory, { recursive: true, mode: 0o700 });
    for (const digest of new Set(snapshot.assets.map(asset => asset.sha256))) await linkCached(digest, join(originalDirectory, digest));
    const store = new Store(staging);
    try {
      const { salt, hash: passwordDigest } = passwordHash(password());
      const addAsset = store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)');
      const addRecord = store.db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)');
      const addRevision = store.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)');
      const addSource = store.db.prepare('INSERT INTO record_sources VALUES(?,?,?,?)');
      const assetIDs = new Set(snapshot.assets.map(asset => asset.id));
      store.transaction(() => {
        store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(user, email, passwordDigest, salt, 0, new Date().toISOString());
        for (const asset of snapshot.assets) addAsset.run(asset.id, user, asset.sha256, asset.filename, asset.mime_type, asset.size_bytes, join(data, 'assets', user, asset.sha256), asset.created_at);
        for (const record of snapshot.records) {
          const meta = { ...record.meta };
          if (meta.viewing_copy?.derived && !assetIDs.has(meta.viewing_copy.asset_id)) delete meta.viewing_copy;
          addRecord.run(record.id, user, record.text, record.kind, record.captured_at, record.created_at, record.updated_at, record.version, JSON.stringify(record.tags), JSON.stringify(record.assets), JSON.stringify(meta));
          if (meta.source_id) addSource.run(user, meta.source, String(meta.source_id), record.id);
          store.indexTags(record);
          const revision = JSON.stringify({ ...record, meta });
          addRevision.run(record.id, user, record.version, revision, hash(revision));
          const sequence = store.event(user, 'record', record.id, { ...record, meta });
          rememberSeededBundleRecord(store, user, { realm: snapshot.origin, user_id: snapshot.user }, record, sequence);
        }
      });
      require(store.listRecords(user, { limit: 1 }).total === snapshot.records.length && Object.values(store.db.prepare('PRAGMA integrity_check').get())[0] === 'ok', 'Cached workspace integrity check failed.');
    } finally { store.close(); }
    await writeFile(join(staging, 'bridge.key'), randomBytes(32), { flag: 'wx', mode: 0o600, flush: true });
    await writeFile(join(staging, 'ready.json'), JSON.stringify({ user, ...display(snapshot), bundle_baseline: 1 }), { flag: 'wx', mode: 0o600, flush: true });
    await rename(staging, data);
  } finally { await rm(staging, { recursive: true, force: true }); }
  return data;
}

const localFetch = (host, path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = request({ hostname: '127.0.0.1', port: 4174, path, method, headers: { ...headers, Host: host }, signal: AbortSignal.timeout(3000) }, response => {
    let body = '';
    response.setEncoding('utf8');
    response.on('data', chunk => {
      body += chunk;
      if (body.length > 4096) req.destroy(new WorkspaceError('Invalid local service response.'));
    });
    response.on('error', reject);
    response.on('end', () => resolve({ status: response.statusCode, ok: response.statusCode >= 200 && response.statusCode < 300, json: () => JSON.parse(body) }));
  });
  req.on('error', reject);
  req.end();
});

async function serve(name, data) {
  const host = workspaceHost(name), origin = `http://${host}`;
  const readyPath = join(data, 'ready.json');
  const ready = JSON.parse(await readFile(readyPath, 'utf8'));
  require(ready.user === user, 'Unexpected cached workspace identity.');
  const secret = await readFile(join(data, 'bridge.key'));
  const app = createApplication({ config: configuration({ TORMIE_PUBLIC_URL: origin, TORMIE_DATA_DIR: data, TORMIE_AI_PROVIDER: 'none' }) });
  if (ready.bundle_baseline !== 1) {
    try {
      const recovered = recoverSeededBundleBaseline(app.store, user, { realm: production, user_id: user }, ready.notes);
      if (recovered) {
        const temporary = `${readyPath}.${randomUUID()}.pending`;
        try {
          await writeFile(temporary, JSON.stringify({ ...ready, bundle_baseline: 1 }), { flag: 'wx', mode: 0o600, flush: true });
          await rename(temporary, readyPath);
        } finally { await unlink(temporary).catch(() => {}); }
      }
    } catch {
      console.error('The original workspace baseline could not be recovered from the seed records.');
    }
  }
  const profile = app.onboarding.get(user);
  if (profile.status === 'active') app.onboarding.save(user, { expected_version: profile.version, status: 'skipped', step: 'finish' }, randomUUID());
  const ui = createPreviewServer({ application: app });
  const stop = async () => closePreviewServer(ui, app);
  let ticket, challenge;
  const route = '/__local-test/';
  const requestUI = ui.listeners('request')[0];
  ui.removeAllListeners('request');
  ui.on('request', (request, response) => {
    if (request.headers.host !== host) return response.writeHead(421).end();
    const path = new URL(request.url, origin).pathname;
    if (!path.startsWith(route)) return void requestUI(request, response);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (path === `${route}status` && request.method === 'GET') {
      const nonce = request.headers['x-tormie-local-nonce'];
      if (!validID.test(nonce)) return response.writeHead(400).end();
      return response.end(JSON.stringify({ workspace: name, proof: signature(secret, 'status', nonce) }));
    }
    if (path === `${route}challenge` && request.method === 'GET') {
      challenge = { nonce: randomUUID(), expires: Date.now() + 10_000 };
      return response.end(JSON.stringify({ nonce: challenge.nonce }));
    }
    if ([`${route}ticket`, `${route}stop`, `${route}cli`].includes(path) && request.method === 'POST') {
      const action = path.slice(route.length);
      if (!challenge || challenge.expires < Date.now() || !matches(signature(secret, action, challenge.nonce), request.headers['x-tormie-local-proof'])) return response.writeHead(403).end();
      challenge = null;
      if (action === 'stop') {
        response.setHeader('Connection', 'close');
        return response.writeHead(204).end(() => void stop());
      }
      if (action === 'cli') {
        const session = app.store.issueSession(user, { kind: 'api', scopes: ['records:read', 'records:write'], days: 1 / 24, name: 'Local import/export' });
        return response.end(JSON.stringify({ token: session.token }));
      }
      const value = randomUUID();
      ticket = { value, expires: Date.now() + 30_000 };
      return response.end(JSON.stringify({ ticket: value }));
    }
    if (path === `${route}open` && request.method === 'GET') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      return response.end(`<script>const ticket=location.hash.slice(1);history.replaceState(null,'',location.pathname);fetch('${route}redeem',{method:'POST',headers:{'X-Tormie-Local-Ticket':ticket}}).finally(()=>location.replace('/'))</script>`);
    }
    if (path === `${route}redeem` && request.method === 'POST') {
      if (request.headers.origin !== origin || !ticket || ticket.expires < Date.now() || request.headers['x-tormie-local-ticket'] !== ticket.value) return response.writeHead(403).end();
      ticket = null;
      const session = app.store.issueSession(user, { device: { sign_in_method: 'email' } });
      response.setHeader('Set-Cookie', `tormie_session=${session.token}; Path=/; HttpOnly; SameSite=Lax`);
      return response.writeHead(204).end();
    }
    response.writeHead(404).end();
  });
  ui.once('error', async () => { await app.close(); process.exitCode = 1; });
  ui.listen(4174, '127.0.0.1');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function localAction(host, secret, action) {
  const { nonce } = await localFetch(host, '/__local-test/challenge').then(response => response.json());
  require(validID.test(nonce), 'Invalid workspace challenge.');
  return localFetch(host, `/__local-test/${action}`, { method: 'POST', headers: { 'X-Tormie-Local-Proof': signature(secret, action, nonce) } });
}

async function isRunning(host, name, secret) {
  const nonce = randomUUID();
  const status = await localFetch(host, '/__local-test/status', { headers: { 'X-Tormie-Local-Nonce': nonce } }).then(response => response.json()).catch(() => null);
  return status?.workspace === name && matches(signature(secret, 'status', nonce), status.proof);
}

async function start(name, openBrowser) {
  const host = workspaceHost(name), origin = `http://${host}`;
  const data = await prepare(name);
  const secret = await readFile(join(data, 'bridge.key'));
  let running = await isRunning(host, name, secret);
  if (!running) {
    await linkWorkspaceOriginals(data);
    const logs = await open(join(data, 'server.log'), 'a', 0o600);
    try {
      const child = spawn(process.execPath, [process.argv[1], 'serve', name, data], { detached: true, stdio: ['ignore', logs.fd, logs.fd] });
      child.unref();
    } finally { await logs.close(); }
    for (let attempt = 0; !running && attempt < 200; attempt++) {
      await delay(150);
      running = await isRunning(host, name, secret);
    }
  }
  require(running, 'Local preview is unavailable, or port 4174 belongs to another workspace.');
  if (openBrowser) {
    const handoff = await localAction(host, secret, 'ticket');
    require(handoff.ok, 'Local browser handoff failed.');
    const { ticket } = await handoff.json();
    require(validID.test(ticket), 'Invalid browser handoff.');
    try { execFileSync('/usr/bin/open', [`${origin}/__local-test/open#${ticket}`], { stdio: 'ignore' }); }
    catch { throw new WorkspaceError('Could not open the default browser.'); }
  }
  const { notes, originals, syncedAt } = JSON.parse(await readFile(join(data, 'ready.json'), 'utf8'));
  return { url: `${origin}/`, workspace: name, notes, originals, syncedAt };
}

try {
  const [command = 'start', name = 'default', data] = process.argv.slice(2);
  require(['sync', 'sync-worker', 'originals', 'originals-worker', 'start', 'prepare', 'status', 'stop', 'serve'].includes(command) && /^[a-z][a-z0-9-]{0,31}$/.test(name), 'Usage: tormie-local [sync|originals|start|prepare|status|stop] [workspace-name]');
  await privateVolume();
  if (command === 'sync') console.log(JSON.stringify(await sync()));
  if (command === 'sync-worker') await syncLocked();
  if (command === 'originals') {
    execFileSync('/usr/bin/lockf', ['-k', '-t', '0', join(root, 'originals.lock'), process.execPath, process.argv[1], 'originals-worker', name], { stdio: 'inherit' });
  }
  if (command === 'originals-worker') console.log(JSON.stringify(await fillOriginals(name)));
  if (command === 'start') console.log(JSON.stringify(await start(name, process.env.TORMIE_LOCAL_NO_BROWSER !== '1')));
  if (command === 'prepare') { await prepare(name); console.log(JSON.stringify({ workspace: name, ready: true })); }
  if (command === 'status') console.log(JSON.stringify(await sourceStatus()));
  if (command === 'stop') {
    const secret = await readFile(join(root, 'workspaces', name, 'bridge.key'));
    const host = workspaceHost(name);
    require(await isRunning(host, name, secret), 'The requested workspace is not running.');
    const result = await localAction(host, secret, 'stop');
    require(result.status === 204, 'The requested workspace could not be stopped.');
    console.log(JSON.stringify({ workspace: name, stopped: true }));
  }
  if (command === 'serve') {
    require(data === join(root, 'workspaces', name) && await realpath(data) === data, 'Unexpected local service path.');
    await serve(name, data);
  }
} catch (error) {
  const safeCode = /^[a-z0-9_]+$/i.test(error.code || '') ? ` (${error.code})` : '';
  console.error(`Tormie local workspace: ${error instanceof WorkspaceError ? error.message : `Operation failed${safeCode}.`}`);
  process.exitCode = 1;
}
