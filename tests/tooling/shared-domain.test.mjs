import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, readFile, readdir, mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createPreviewServer } from '../../scripts/serve.mjs';
import { macDesktopFiles } from '../../apps/macos-prototype/desktop-assets.mjs';
import { preparePrivateWebRelease } from '../../scripts/prepare-private-web-release.mjs';
import * as citationCore from '../../apps/web/card-citation-core.mjs';
import * as citations from '../../apps/web/card-citations.mjs';
import * as recordLink from '../../apps/web/record-link.mjs';
import * as cardMenu from '../../apps/web/desktop-card-menu.mjs';

const web = name => new URL('../../apps/web/' + name, import.meta.url);
// Every module the service or CLI/MCP imports from apps/web must be a pure
// shared rule. Add to this list only after the same delivery checks pass.
const SHARED_DOMAIN = [
  'card-citation-core.mjs',
  'featured-places.mjs',
  'note-filter-terms.mjs',
  'note-location.mjs',
  'record-link.mjs',
  'record-tags.mjs',
  'record-text-layer.mjs',
  'reply-excerpt.mjs',
  'retrieval-concepts.mjs',
  'retrieval-simplified.mjs',
  'retrieval-time.mjs',
];
const DOM_API = /\b(?:document|window|navigator|HTMLElement|localStorage|sessionStorage|indexedDB|MutationObserver|ResizeObserver|requestAnimationFrame|cancelAnimationFrame|getComputedStyle|matchMedia)\b/;
// Comments and literal strings can mention DOM words (for example the media word "document") without using them.
const sharedCode = source => source
  .replace(/\/\*[\s\S]*?\*\//gu, ' ')
  .replace(/\/\/[^\n]*/gu, ' ')
  .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/gu, "''");

async function moduleFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await moduleFiles(path));
    else if (entry.name.endsWith('.mjs')) files.push(path);
  }
  return files;
}

test('service and package imports resolve only to pure shared domain modules', async () => {
  const imports = [];
  for (const directory of ['server', 'packages']) {
    for (const file of await moduleFiles(new URL('../../' + directory, import.meta.url).pathname)) {
      const source = await readFile(file, 'utf8');
      for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](?:\.\.\/)+apps\/web\/([a-z0-9-]+\.mjs)['"]/g)) {
        imports.push({ file: file.slice(file.indexOf(directory)), module: match[1] });
      }
    }
  }
  assert.ok(imports.length >= 20, 'the import scan must cover the service boundary');
  for (const item of imports) {
    assert.ok(SHARED_DOMAIN.includes(item.module), item.file + ' imports non-shared or DOM-bearing ' + item.module);
  }
  for (const name of ['card-citation-core.mjs', 'featured-places.mjs', 'note-filter-terms.mjs', 'note-location.mjs', 'record-link.mjs', 'record-tags.mjs', 'record-text-layer.mjs', 'reply-excerpt.mjs', 'retrieval-concepts.mjs', 'retrieval-time.mjs']) {
    assert.ok(imports.some(item => item.module === name), name + ' must remain the shared import');
  }
  for (const name of SHARED_DOMAIN) {
    const source = await readFile(web(name), 'utf8');
    assert.doesNotMatch(sharedCode(source), DOM_API, name + ' must keep DOM work out of shared functions');
    assert.doesNotMatch(source, /\bimport\s*\(|\bimport\s+['"]/, name + ' must use static shared imports only');
    for (const match of source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      assert.match(match[1], /^\.\/[a-z0-9-]+\.mjs$/u, name + ' must import only sibling shared modules');
      assert.ok(SHARED_DOMAIN.includes(match[1].slice(2)), name + ' imports unregistered shared module ' + match[1]);
    }
  }
});

test('DOM-bearing desktop modules re-export the exact shared rules', () => {
  for (const [name, value] of Object.entries(citationCore)) {
    assert.equal(citations[name], value, 'card-citations must re-export ' + name);
  }
  assert.equal('createCardCitations' in citationCore, false, 'citation DOM UI must stay out of the shared core');
  assert.equal(typeof citations.createCardCitations, 'function');
  assert.equal(cardMenu.recordLink, recordLink.recordLink);
  assert.equal('createCardMenu' in recordLink, false, 'card menu DOM must stay out of the shared link rule');
  assert.equal(typeof cardMenu.createCardMenu, 'function');
});

test('shared domain assets reach preview, offline cache, self-hosting and Mac packaging', async t => {
  const manifest = JSON.parse(await readFile(web('desktop-assets.json'), 'utf8'));
  assert.equal(manifest.length, new Set(manifest).size);
  for (const name of SHARED_DOMAIN) assert.ok(manifest.includes(name), name + ' must be in desktop-assets.json');

  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const name of SHARED_DOMAIN) {
    const response = await fetch(origin + '/' + name);
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get('content-type'), /^text\/javascript/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(web(name)));
  }

  const events = new Map();
  let installed, cached;
  const self = { registration: { scope: origin + '/' }, addEventListener: (type, listener) => events.set(type, listener), skipWaiting() {} };
  const caches = { open: async () => ({ addAll: async paths => { cached = paths.map(path => new URL(path, origin).pathname); } }) };
  runInNewContext(await (await fetch(origin + '/sw.js')).text(), { self, caches, URL, fetch });
  events.get('install')({ waitUntil: promise => { installed = promise; } });
  await installed;
  assert.equal(cached.length, new Set(cached).size);
  for (const name of SHARED_DOMAIN) assert.ok(cached.includes('/' + name), name + ' must be retained by the offline worker');

  const root = await mkdtemp(join(tmpdir(), 'tormie-shared-domain-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resident = join(root, 'resident'), payload = join(root, 'payload'), destination = join(root, 'candidate');
  await mkdir(join(resident, 'scripts'), { recursive: true });
  await mkdir(join(payload, 'apps/web'), { recursive: true });
  const serveSource = "const routes=new Map();\nroutes.set('/', routes.get('/index.html'));\nexport const backend='resident';\n";
  await writeFile(join(resident, 'scripts/serve.mjs'), serveSource);
  await chmod(join(resident, 'scripts/serve.mjs'), 0o444);
  for (const name of [...SHARED_DOMAIN, 'desktop-assets.json']) {
    await writeFile(join(payload, 'apps/web', name), await readFile(web(name)));
  }
  const result = await preparePrivateWebRelease({ resident, payload, destination, expectedServeHash: createHash('sha256').update(serveSource).digest('hex') });
  assert.equal(result.backendPreserved, true);
  const stagedServe = await readFile(join(destination, 'scripts/serve.mjs'), 'utf8');
  for (const name of SHARED_DOMAIN) assert.ok(stagedServe.includes('/' + name), name + ' must receive a self-hosted route');

  const macFiles = macDesktopFiles(fileURLToPath(new URL('../../apps/web/', import.meta.url)));
  for (const name of SHARED_DOMAIN) assert.ok(macFiles.has(name), name + ' must be in the Mac asset manifest');
  const packaged = await mkdtemp(join(tmpdir(), 'tormie-domain-mac-'));
  t.after(() => rm(packaged, { recursive: true, force: true }));
  execFileSync(process.execPath, [fileURLToPath(new URL('../../apps/macos-prototype/package-desktop.mjs', import.meta.url)), packaged]);
  for (const name of SHARED_DOMAIN) {
    assert.deepEqual(await readFile(join(packaged, name)), await readFile(web(name)), name + ' must be packaged for Mac');
  }
});

test('packaged Mac account sync loads shared rules from prototype/web', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mac-sync-package-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const prototype = join(root, 'prototype');
  await mkdir(join(prototype, 'web'), { recursive: true });
  const source = new URL('../../apps/macos-prototype/', import.meta.url);
  for (const name of [...(await readdir(source)).filter(name => name.endsWith('.mjs')), 'web/preferences.mjs']) {
    await copyFile(new URL(name, source), join(prototype, name));
  }
  for (const name of ['desktop-assets.json', 'record-text-layer.mjs']) {
    await copyFile(web(name), join(prototype, 'web', name));
  }
  const { AccountSync } = await import(pathToFileURL(join(prototype, 'account-sync.mjs')));
  assert.equal(typeof AccountSync, 'function');
});
