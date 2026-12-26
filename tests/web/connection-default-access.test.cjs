'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const rootPath = join(__dirname, '../..');

test('official preset setup dialog opens OAuth automatically and completes without manual tool selection', async t => {
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Synthetic connection review</title><link rel="stylesheet" href="/account-conversation.css"><main id="chat"></main></html>');
    if (req.url.startsWith('/api/v1/connections/oauth/start')) return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Synthetic provider sign-in</title><body>synthetic provider</body></html>');
    const file = join(rootPath, 'apps/web', req.url.split('?')[0].slice(1));
    try { const bytes = await readFile(file); res.writeHead(200, { 'Content-Type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(bytes); } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await mkdtemp(join(tmpdir(), 'tormie-default-access-synthetic-'));
  const context = await chromium.launchPersistentContext(profile, { headless: true });
  const page = await context.newPage();
  t.after(async () => { await context.close(); await new Promise(resolve => server.close(resolve)); await rm(profile, { recursive: true, force: true }); });
  const entry = `http://127.0.0.1:${server.address().port}`;
  await page.goto(entry);
  await page.evaluate(async () => {
    const { openMcpReview } = await import('/chat-mcp.mjs');
    const review = '40000000-0000-4000-8000-000000000001';
    const connection = '50000000-0000-4000-8000-000000000001';
    window.reviewState = {
      id: review, kind: 'setup', agent_id: 'tormie', agent_name: 'Tormie',
      proposal: { preset_id: 'fish-audio' }, service_name: 'Fish Audio',
      revision: 0, status: 'awaiting_review', requires_credential: false,
      auth_type: 'oauth', default_access: true,
    };
    window.calls = [];
    window.openReview = () => openMcpReview({
      id: review, origin: location.origin, call: async (path, options = {}) => {
        calls.push({ path, method: options.method || 'GET', body: options.body ? structuredClone(options.body) : null });
        if (path === '/connection-requests/' + review) return { request: structuredClone(reviewState) };
        if (path === '/connection-requests/' + review + '/decision') {
          reviewState = {
            ...reviewState, status: 'connection_created', revision: 1,
            connection: { id: connection, name: 'Fish Audio', status: 'authorization_required', generation: 0, tools: [] },
          };
          return { request: structuredClone(reviewState), authorization_url: location.origin + '/api/v1/connections/oauth/start?state=synthetic' };
        }
        if (path === '/connections') return { connections: [] };
        return {};
      },
    });
    window.openReview();
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Fish Audio' }).waitFor({ timeout: 4000 });
  const initialText = await dialog.innerText();
  assert.match(initialText, /Connecting turns on standard access for Tormie to this service\./);
  assert.doesNotMatch(initialText, /No tools are granted yet/);
  const popupPromise = context.waitForEvent('page');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const popup = await popupPromise;
  await popup.waitForURL(/\/api\/v1\/connections\/oauth\/start\?state=synthetic/);
  await dialog.getByText('Waiting for Fish Audio…').waitFor({ timeout: 4000 });
  assert.equal(await dialog.getByRole('button', { name: 'Grant selected tools' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => calls.filter(c => c.path.endsWith('/decision')).map(c => ({ approved: c.body.approved, expected_revision: c.body.expected_revision }))), [{ expected_revision: 0, approved: true }]);
  await page.evaluate(() => {
    reviewState = {
      ...reviewState, status: 'complete', revision: 2,
      connection: { id: '50000000-0000-4000-8000-000000000001', name: 'Fish Audio', status: 'connected', generation: 0, tools: [{ name: 'search_voices', schemaHash: 'synthetic' }] },
    };
  });
  await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
  await dialog.getByText('Access saved. You can continue in chat.').waitFor({ timeout: 4000 });
  assert.equal(await dialog.getByRole('button', { name: 'Grant selected tools' }).count(), 0);
  for (let i = 0; i < 20 && !popup.isClosed(); i++) await page.waitForTimeout(50);
  assert.equal(popup.isClosed(), true);
});

test('an external OAuth opener is used automatically for a different service origin', async t => {
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Synthetic external sign-in</title><main id="chat"></main></html>');
    const file = join(rootPath, 'apps/web', req.url.split('?')[0].slice(1));
    try { const bytes = await readFile(file); res.writeHead(200, { 'Content-Type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(bytes); } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await mkdtemp(join(tmpdir(), 'tormie-external-signin-synthetic-'));
  const context = await chromium.launchPersistentContext(profile, { headless: true });
  const page = await context.newPage();
  t.after(async () => { await context.close(); await new Promise(resolve => server.close(resolve)); await rm(profile, { recursive: true, force: true }); });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.evaluate(async () => {
    const { openMcpReview } = await import('/chat-mcp.mjs');
    const review = '40000000-0000-4000-8000-000000000002';
    const remote = 'https://api.tormie.com';
    const state = {
      id: review, kind: 'setup', agent_id: 'tormie', agent_name: 'Tormie',
      proposal: { preset_id: 'fish-audio' }, service_name: 'Fish Audio',
      revision: 0, status: 'awaiting_review', requires_credential: false,
      auth_type: 'oauth', default_access: true,
    };
    window.externalCalls = [];
    openMcpReview({
      id: review, origin: remote,
      openExternal: async url => { externalCalls.push(url); },
      call: async (path, options = {}) => {
        if (path === '/connection-requests/' + review) return { request: state };
        if (path === '/connection-requests/' + review + '/decision') {
          return {
            request: { ...state, status: 'connection_created', revision: 1, connection: { id: '50000000-0000-4000-8000-000000000002', name: 'Fish Audio', status: 'authorization_required', generation: 0, tools: [] } },
            authorization_url: remote + '/api/v1/connections/oauth/start?state=synthetic',
          };
        }
        return {};
      },
    });
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Fish Audio' }).waitFor({ timeout: 4000 });
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.waitForFunction(() => externalCalls.length === 1);
  assert.deepEqual(await page.evaluate(() => externalCalls), ['https://api.tormie.com/api/v1/connections/oauth/start?state=synthetic']);
});
