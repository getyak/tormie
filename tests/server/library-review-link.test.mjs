import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { libraryAgentFetch, viewing } from '../fixtures/library-agent.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

const API = 'https://api.tormie.test', WEB = 'https://web.tormie.test';

function call(port, method, path, { host, token, body = null, key = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const request = httpRequest({
      host: '127.0.0.1', port, method, path: '/api/v1' + path,
      headers: {
        ...(host ? { Host: host } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
    }, response => {
      let raw = '';
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => { let parsed = null; try { parsed = JSON.parse(raw); } catch { parsed = { raw: raw.slice(0, 160) }; } resolve({ status: response.statusCode, body: parsed }); });
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

async function fixture(t, values) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-library-review-link-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-key', DEEPSEEK_BASE_URL: 'https://model.example.invalid', ...values });
  const app = createApplication({ config, fetchImpl: libraryAgentFetch, startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await app.close?.();
    rmSync(directory, { recursive: true, force: true });
  });
  const port = server.address().port;
  const owner = app.store.createUser('library-review-link@example.invalid', 'synthetic-password');
  grantSyntheticProcessing(app, owner.id);
  app.library.setSettings(owner.id, { enabled: true, disclosure_version: app.store.privacy.disclosure().version });
  const token = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:read', 'records:write', 'library:read', 'library:write'], name: 'library-review-agent' }).token;
  const host = values.TORMIE_WEB_URL ? 'api.tormie.test' : null;
  const captured = await call(port, 'POST', '/library/captures', { host, token, key: 'capture-1', body: { text: viewing } });
  assert.equal(captured.status, 201);
  await app.library.processNext();
  const search = await call(port, 'POST', '/library/search', { host, token, body: { query: '夜王', limit: 5 } });
  assert.equal(search.status, 200);
  const entity = search.body.entities[0];
  assert.ok(entity, 'the organized Library exposes the film entity');
  const entry = (await call(port, 'GET', `/library/entities/${entity.id}?limit=5`, { host, token })).body?.entries?.[0];
  assert.ok(entry, 'the entity timeline exposes its entries');
  const proposed = await call(port, 'POST', '/library/changes', { host, token, key: 'change-1', body: { operation: 'correct', target_id: entry.id, expected_revision: entry.revision ?? 1, summary: 'Synthetic review correction.' } });
  assert.equal(proposed.status, 201);
  return proposed.body;
}

test('a Library change proposed by an agent links to the configured web origin', async t => {
  const proposal = await fixture(t, { TORMIE_PUBLIC_URL: API, TORMIE_WEB_URL: WEB });
  assert.equal(new URL(proposal.review_url).origin, WEB);
  assert.match(proposal.review_url, /\?library_change=/);
});

test('without a separate web origin the link keeps the service origin that received the proposal', async t => {
  const proposal = await fixture(t, {});
  assert.match(proposal.review_url, /^http:\/\/127\.0\.0\.1:\d+\/\?library_change=/);
});
