'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const rootPath = join(__dirname, '../..');

test('connection review links parse only the same service origin', async () => {
  const { connectionReviewID } = await import('../../apps/web/chat-mcp.mjs');
  const id = '40000000-0000-4000-8000-000000000001';
  assert.equal(connectionReviewID('https://api.tormie.com/api/v1/connection-requests/' + id + '/review', 'https://api.tormie.com'), id);
  assert.equal(connectionReviewID('http://127.0.0.1:1234/api/v1/connection-requests/' + id + '/review', 'http://127.0.0.1:1234/'), id);
  assert.equal(connectionReviewID('https://evil.example/api/v1/connection-requests/' + id + '/review', 'https://api.tormie.com'), null);
  assert.equal(connectionReviewID('https://api.tormie.com/api/v1/connection-requests/' + id + '/review?next=elsewhere', 'https://api.tormie.com'), null);
  assert.equal(connectionReviewID('https://user:pass@api.tormie.com/api/v1/connection-requests/' + id + '/review', 'https://api.tormie.com'), null);
  assert.equal(connectionReviewID('https://api.tormie.com/api/v1/connection-requests/not-a-request/review', 'https://api.tormie.com'), null);
  assert.equal(connectionReviewID('not a url', 'https://api.tormie.com'), null);
});

test('a connection review link in chat opens the signed-in review dialog instead of the browser page', async t => {
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="en"><title>Synthetic connection review</title><link rel="stylesheet" href="/account-conversation.css"><link rel="stylesheet" href="/card-citations.css"><main id="chat"></main></html>');
    if (['/design/assets/tormie/idle.png', '/design/assets/tormie/thinking.png'].includes(req.url)) {
      res.writeHead(200, { 'Content-Type': 'image/png' }).end(await readFile(join(rootPath, req.url.slice(1))));
      return;
    }
    const file = req.url.startsWith('/vendor/') ? join(rootPath, 'node_modules', req.url.slice('/vendor/'.length)) : join(rootPath, 'apps/web', req.url.slice(1));
    try { const bytes = await readFile(file); res.writeHead(200, { 'Content-Type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(bytes); } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = await mkdtemp(join(tmpdir(), 'tormie-connection-review-synthetic-'));
  const context = await chromium.launchPersistentContext(profile, { headless: true });
  const page = await context.newPage();
  t.after(async () => { await context.close(); await new Promise(resolve => server.close(resolve)); await rm(profile, { recursive: true, force: true }); });
  const entry = `http://127.0.0.1:${server.address().port}`;
  await page.goto(entry);
  await page.evaluate(async () => {
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
    const { WorkspaceDelivery } = await import('/workspace-delivery.mjs');
    const { createAccountConversation } = await import('/account-conversation.mjs');
    const ids = { owner: '10000000-0000-4000-8000-000000000001', conversation: '20000000-0000-4000-8000-000000000001', message: '30000000-0000-4000-8000-000000000001', review: '40000000-0000-4000-8000-000000000001', run: '60000000-0000-4000-8000-000000000001' };
    window.identity = { origin: location.origin, userId: ids.owner, generation: 1 };
    window.calls = [];
    const reviewURL = location.origin + '/api/v1/connection-requests/' + ids.review + '/review';
    window.syntheticMessages = [{ id: ids.message, role: 'assistant', text: '前往 [Tormie 审核并授权 Fish Audio](' + reviewURL + ') 完成连接。', status: 'complete' }];
    window.request = async (path, options = {}) => {
      calls.push({ path, body: options.body ? structuredClone(options.body) : null });
      if (path === '/config') return { capabilities: { typed_replies: true } };
      if (path === '/connection-requests/' + ids.review) return { request: { id: ids.review, kind: window.reviewKind || 'setup', agent_id: window.reviewAgent || 'tormie', agent_name: 'Tormie', proposal: { preset_id: 'fish-audio' }, service_name: 'Fish Audio', revision: 0, status: 'awaiting_review', requires_credential: false } };
      if (path.includes('/conversation')) return { conversation: { id: ids.conversation } };
      if (path.startsWith('/messages?')) return { conversation_id: ids.conversation, messages: window.syntheticMessages, runs: [], next_cursor: null };
      if (path.startsWith('/runs/')) return { run: { id: ids.run, status: 'complete', partial_text: '', message_id: ids.message } };
      return {};
    };
    const drafts = new WorkspaceDrafts({ getIdentity: () => identity });
    WorkspaceDelivery({ drafts, request, getIdentity: () => identity, onChange: () => {} });
    window.chat = createAccountConversation({ root: document.querySelector('#chat'), drafts, request, getIdentity: () => identity, chatPage: true, capabilities: { ai: true, connection_management: true } });
    await chat.open();
  });
  const link = page.getByRole('link', { name: 'Tormie 审核并授权 Fish Audio' });
  await link.waitFor({ timeout: 6000 });
  await link.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Fish Audio' }).waitFor({ timeout: 4000 });
  assert.equal(page.url(), entry + '/');
  assert.equal(await dialog.getByRole('button', { name: 'Connect', exact: true }).isVisible(), true);
  assert.equal(await page.evaluate(() => calls.some(call => call.path === '/connection-requests/40000000-0000-4000-8000-000000000001')), true);
  for (const [kind, agent] of [['tool', 'tormie'], ['setup', 'other-agent']]) {
    await page.evaluate(([kind, agent]) => {
      document.querySelector('.chat-mcp-review').close();
      window.reviewKind = kind;
      window.reviewAgent = agent;
    }, [kind, agent]);
    await link.click();
    const fallback = dialog.getByRole('link');
    await fallback.waitFor({ timeout: 4000 });
    assert.equal(await fallback.getAttribute('href'), await link.getAttribute('href'));
    assert.equal(await dialog.getByRole('button', { name: 'Connect', exact: true }).count(), 0);
    assert.equal(page.url(), entry + '/');
  }
});
