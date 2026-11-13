import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TormieClient } from '../../../packages/cli/client.mjs';
import { createApplication } from '../../../server/http.mjs';
import { configuration } from '../../../server/config.mjs';

const origin = 'http://127.0.0.1:4197';
const email = 'fluid-simulator@example.invalid';
const password = 'synthetic-fluid-preview';

// This is deliberately identical to the original 5,000-note simulator fixture.
// The long-note pattern restarts inside every 100-record import batch.
export function syntheticBatch(offset) {
  return Array.from({ length: 100 }, (_, i) => ({
    text: `[Synthetic ${offset + i}] A place to leave a thought. `
      + (i % 7 === 0
        ? 'Long record for scrolling. '.repeat(90)
        : 'Reading should remain quiet and responsive. '.repeat(3))
      + '中文与 emoji 🙂',
    captured_at: new Date(Date.now() - (offset + i) * 60_000).toISOString(),
    meta: { source: 'flomo', source_id: `fluid-20261103:${offset + i}`, synthetic: true },
  }));
}

async function serveFixture(readyFile) {
  let application;
  let directory;
  let closing = false;
  const server = createServer((request, response) => {
    if (!application) { response.writeHead(503).end(); return; }
    void application.handle(request, response);
  });
  async function close(code) {
    if (closing) return;
    closing = true;
    server.closeAllConnections();
    await Promise.allSettled([
      new Promise(resolveClose => server.close(resolveClose)),
      application?.close(),
    ]);
    if (directory) await rm(directory, { recursive: true, force: true });
    process.exit(code);
  }
  process.once('SIGTERM', () => void close(0));
  process.once('SIGINT', () => void close(0));
  try {
    // Own the fixed loopback listener before creating any fixture data. A port
    // conflict never stops, authenticates with, or seeds the existing service.
    await new Promise((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(4197, '127.0.0.1', resolveListen);
    });
    directory = mkdtempSync(join(tmpdir(), 'tormie-interaction-fixture-'));
    application = createApplication({ config: configuration({
      TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none',
    }) });
    const signedOut = new TormieClient({ baseUrl: origin, token: null });
    const config = await signedOut.config();
    if (config.capabilities.ai) throw new Error('Synthetic fixture must disable AI.');
    const registered = await signedOut.request('/auth/email/register', {
      method: 'POST', body: { email, password, client: 'cli' },
    });
    const login = await signedOut.login(email, password);
    if (login.user?.email !== email || login.user.id !== registered.user?.id) {
      throw new Error('Synthetic fixture identity did not match.');
    }
    // Revoke the registration session; only the seeding session remains active.
    await new TormieClient({ baseUrl: origin, token: registered.access_token })
      .request('/auth/logout', { method: 'POST', body: {} });
    const client = new TormieClient({ baseUrl: origin, token: login.access_token });
    let imported = 0;
    try {
      for (let offset = 0; offset < 5000; offset += 100) {
        const key = `fluid-20261103:${offset}`;
        const result = await client.request('/records/import', {
          method: 'POST', key,
          body: { records: syntheticBatch(offset), batch_id: key },
        });
        imported += result.imported;
      }
      const first = await client.notes({ limit: 1 });
      if (imported !== 5000 || first.total !== 5000) {
        throw new Error('Synthetic fixture record count did not match.');
      }
      // These flows represent an established, populated workspace. Imports
      // deliberately do not complete the first-use guide on a real account.
      const { onboarding } = await client.request('/onboarding');
      const skipped = await client.request('/onboarding', {
        method: 'PUT', key: 'synthetic-interaction-skip-guide',
        body: { expected_version: onboarding.version, status: 'skipped' },
      });
      if (skipped.onboarding.status !== 'skipped') {
        throw new Error('Synthetic workspace guide state did not match.');
      }
    } finally {
      await client.request('/auth/logout', { method: 'POST', body: {} });
    }
    await writeFile(readyFile,
      JSON.stringify({ ready: true, records: 5000, ai_provider: 'none' }) + '\n',
      { flag: 'wx', mode: 0o600 });
    console.log('Ready: 5000 synthetic originals on loopback port 4197; AI disabled.');
  } catch (error) {
    const code = /^[a-zA-Z0-9_]{1,80}$/.test(error.code ?? '') ? `; ${error.code}` : '';
    console.error(error.code === 'EADDRINUSE'
      ? 'Port 4197 is already in use. The existing process was left untouched.'
      : `Synthetic interaction fixture failed (${error.name}${code}).`);
    await close(1);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) {
    console.error('Usage: node seed-interaction-fixture.mjs <new-ready-file>');
    process.exitCode = 2;
  } else {
    await serveFixture(resolve(process.argv[2]));
  }
}
