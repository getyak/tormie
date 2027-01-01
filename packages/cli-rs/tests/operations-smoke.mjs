import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';
import { grantSyntheticProcessing } from '../../../tests/helpers/privacy.mjs';

const exec = promisify(execFile);
const binary = resolve(process.env.TORMIE_OPERATIONS_SMOKE_BIN);
const directory = await mkdtemp(join(tmpdir(), 'tormie-cli-operations-'));
const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' });
config.connections = { ...config.connections, test_network: { allow_loopback: true } };
let providerCalls = 0;
let toolCalls = 0;
let externalOrigin;
const app = createApplication({
  config,
  startBackgroundWork: false,
  fetchImpl: async (url, init) => {
    if (externalOrigin && new URL(url).origin === externalOrigin) return fetch(url, init);
    providerCalls++;
    throw new Error('Synthetic CLI operations must not send data to a provider.');
  },
});
const requests = [];
let legacyHistory = false;
const service = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/api/v1/records') {
    assert.equal(request.headers['x-tormie-save-only'], '1');
  }
  requests.push({ method: request.method, url: request.url, owner: request.headers['x-tormie-user-id'], authenticated: Boolean(request.headers.authorization) });
  if (legacyHistory && request.url === '/api/v1/conversation-tools/call') {
    response.writeHead(404, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ error: { code: 'not_found' } }));
  }
  return app.handle(request, response);
});
const external = createServer(async (request, response) => {
  const mcp = new McpServer({ name: 'synthetic-cli-tool', version: '1' });
  mcp.registerTool('echo', { inputSchema: { value: z.string() } }, ({ value }) => {
    toolCalls++;
    return { content: [{ type: 'text', text: value }] };
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => { void transport.close(); void mcp.close(); });
  await mcp.connect(transport);
  await transport.handleRequest(request, response);
});
const listen = server => new Promise((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
const close = server => new Promise(done => { server.closeAllConnections(); server.close(done); });

try {
  await Promise.all([listen(service), listen(external)]);
  const origin = `http://127.0.0.1:${service.address().port}`;
  externalOrigin = `http://127.0.0.1:${external.address().port}`;
  const owner = app.store.createUser('synthetic-operations@example.invalid', 'fixture-password');
  const peer = app.store.createUser('synthetic-operations-peer@example.invalid', 'fixture-password');
  const scopes = ['records:read', 'messages:read', 'messages:write', 'agent:run', 'connections:read', 'connections:write', 'tools:run'];
  const token = app.store.issueSession(owner.id, { kind: 'api', scopes }).token;
  const reader = app.store.issueSession(owner.id, { kind: 'api', scopes: ['messages:read'] }).token;
  const runOnly = app.store.issueSession(owner.id, { kind: 'api', scopes: ['agent:run'] }).token;
  const catalogOnly = app.store.issueSession(owner.id, { kind: 'api', scopes: ['connections:read'] }).token;
  const session = app.store.issueSession(owner.id).token;
  const invoke = (args, credential = token, expected = owner.id) => exec(binary, args, {
    timeout: 10_000,
    env: {
      PATH: '/usr/bin:/bin',
      TORMIE_API_URL: origin,
      TORMIE_EXPECTED_USER_ID: expected,
      ...(credential ? { TORMIE_TOKEN: credential } : {}),
    },
  });
  const run = async (...args) => JSON.parse((await invoke(...args)).stdout);
  const rejects = (args, code, credential = token, account = owner.id) => assert.rejects(
    invoke(args, credential, account), error => {
      assert.equal(error.stdout, '');
      assert.equal(JSON.parse(error.stderr).error.code, code);
      return true;
    },
  );
  const browserReview = async (path, input, key) => {
    const response = await fetch(`${origin}/api/v1${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session}`, 'X-Tormie-User-ID': owner.id, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(input),
    });
    const body = await response.json();
    assert.equal(response.status, 200, body.error?.code);
    return body;
  };

  assert.deepEqual(await run(['agent', 'guide'], null), await run(['help', '--json'], null));
  assert.equal(requests.length, 0);
  const publicConfig = await run(['config'], null);
  assert.equal(publicConfig.product, 'Tormie');
  assert.deepEqual(requests.shift(), { method: 'GET', url: '/api/v1/config', owner: undefined, authenticated: false });
  const status = await run(['agent', 'status', '--expected-email', owner.email]);
  assert.deepEqual(status.account, { id: owner.id, email: owner.email });
  assert.deepEqual(status.effective_scopes, scopes);
  assert.equal(status.capabilities.ai, false);
  assert.equal(status.capabilities.note_edit_proposals, true);
  assert.equal(status.capabilities.memory_search_aliases, true);
  assert.equal(status.capabilities.reminder_cards, true);
  assert.equal(status.capabilities_truncated, false);
  assert.equal(new URL(status.origin).origin, origin);
  const explicitChat = await run(['auth', 'status', '--access', 'chat']);
  assert.equal(explicitChat.connected, true);
  assert.equal(explicitChat.account.id, owner.id);
  await rejects(['auth', 'status', '--access', 'chat'], 'scope_denied', reader);
  assert.equal(status.authentication.kind, 'api');
  assert.ok(status.authentication.expires_at);
  assert.equal((await run(['agent', 'status'], session)).effective_scopes, null);
  await rejects(['agent', 'status', '--expected-email', peer.email], 'workspace_mismatch');
  assert.equal(requests.some(request => /records|messages/.test(request.url)), false);

  await rejects(['ask', 'Synthetic read only', '--tools'], 'scoped_token_required', session);
  assert.equal(requests.some(request => request.method === 'POST'), false);
  await run(['add', 'Synthetic save only', '--key', 'test:save:only'], session);
  assert.ok(requests.some(request => request.method === 'POST' && request.url === '/api/v1/records'));

  const create = ['conversations', 'create', '--title', 'Synthetic Operations', '--idempotency-key', 'test:conversation'];
  await rejects(create, 'scope_denied', reader);
  const { conversation } = await run(create);
  assert.equal((await run(create)).conversation.id, conversation.id);
  assert.equal((await run(['conversations', 'list', '--limit', '1'])).conversations[0].conversation_id, conversation.id);
  legacyHistory = true;
  assert.ok((await run(['conversations', 'list'])).conversations.some(row => row.id === conversation.id));
  await rejects(['conversations', 'list', '--limit', '10'], 'not_found');
  legacyHistory = false;
  const send = ['messages', 'create', '--conversation-id', conversation.id, '--text', 'A synthetic message for parity Ω.', '--idempotency-key', 'test:message'];
  const { message, run: noAi } = await run(send);
  assert.equal(noAi.status, 'not_requested');
  assert.equal((await run(send)).message.id, message.id);
  assert.equal((await run(['messages', 'list', '--conversation-id', conversation.id], reader)).messages[0].id, message.id);
  assert.ok((await run(['conversations', 'search', '--q', 'parity'])).matches.some(match => match.message_id === message.id));
  const read = await run(['conversations', 'read', '--conversation-id', conversation.id, '--message-id', message.id, '--offset', '2']);
  assert.equal(read.messages[0].text, message.text.slice(2));
  assert.equal(read.messages[0].message_id, message.id);
  const first = await run(['sync', '--limit', '1']);
  assert.equal(first.changes.length, 1);
  assert.equal(first.has_more, true);
  assert.ok((await run(['sync', '--cursor', first.cursor])).changes.some(change => change.id === message.id));
  await rejects(['sync'], 'scope_denied', reader);

  const agent = ['agent', 'run', '--conversation-id', conversation.id, '--text', 'Synthetic explicit request.', '--idempotency-key', 'test:agent'];
  const requestAi = ['messages', 'create', '--conversation-id', conversation.id, '--text', 'Synthetic opted-in reply.', '--idempotency-key', 'test:request-ai', '--request-ai'];
  await rejects(agent, 'ai_consent_required');
  await rejects(requestAi, 'ai_consent_required');
  grantSyntheticProcessing(app, owner);
  const explicit = await run(agent);
  assert.equal((await run(agent)).run.id, explicit.run.id);
  const aiMessage = await run(requestAi);
  assert.ok(aiMessage.run.id);
  assert.notEqual(aiMessage.run.id, explicit.run.id);
  assert.equal((await run(['runs', 'read', '--id', explicit.run.id])).run.id, explicit.run.id);
  await rejects(['runs', 'read', '--id', explicit.run.id], 'scope_denied', reader);
  await rejects(['runs', 'read', '--id', explicit.run.id], 'scope_denied', runOnly);
  assert.equal(providerCalls, 0);

  assert.ok((await run(['connections', 'catalog'])).presets.some(preset => preset.id === 'notion'));
  await rejects(['connections', 'catalog'], 'scope_denied', reader);
  const propose = ['connections', 'propose', '--name', 'Synthetic echo', '--url', `${externalOrigin}/mcp`, '--auth-type', 'none', '--idempotency-key', 'test:connect'];
  const { request } = await run(propose);
  assert.equal(request.status, 'awaiting_review');
  assert.equal((await run(propose)).request.id, request.id);
  assert.equal((await run(['connections', 'status', '--id', request.id])).request.status, 'awaiting_review');
  assert.equal((await run(['connections', 'list'])).total_connections, 0);
  const { request: ready } = await browserReview(`/connection-requests/${request.id}/decision`, { approved: true, expected_revision: 0 }, 'test:connect-review');
  const connection = ready.connection;
  await browserReview(`/connection-requests/${request.id}/grant`, {
    expected_revision: ready.revision,
    expected_generation: connection.generation,
    expected_agent_revision: ready.agent_revision,
    tools: ['echo'],
    schema_hashes: { echo: connection.tools[0].schemaHash },
  }, 'test:connect-grant');
  const listed = await run(['connections', 'list', '--connection-id', connection.id, '--q', 'echo', '--offset', '0', '--limit', '1']);
  assert.equal(listed.connections[0].tools[0].selected, true);
  const tool = ['tools', 'propose', '--connection-id', connection.id, '--name', 'echo', '--arguments', '{"value":"Synthetic review only"}', '--idempotency-key', 'test:tool'];
  await rejects(tool, 'scope_denied', reader);
  const { request: toolRequest } = await run(tool);
  assert.equal(toolRequest.status, 'awaiting_review');
  assert.equal((await run(tool)).request.id, toolRequest.id);
  assert.equal((await run(['connections', 'status', '--id', toolRequest.id])).request.status, 'awaiting_review');
  await rejects(['connections', 'status', '--id', toolRequest.id], 'scope_denied', catalogOnly);
  assert.equal(toolCalls, 0);
  assert.equal(providerCalls, 0);

  await rejects(['tokens', 'list'], 'session_required');
  const minted = await run(['tokens', 'create', '--name', 'Synthetic read', '--scopes', 'messages:read', '--days', '2'], session);
  assert.ok(minted.token.startsWith('tmk_'));
  assert.deepEqual(minted.scopes, ['messages:read']);
  const tokens = await run(['tokens', 'list'], session);
  assert.ok(tokens.tokens.some(row => row.id === minted.id));
  assert.equal(JSON.stringify(tokens).includes(minted.token), false);
  assert.equal((await run(['tokens', 'revoke', '--id', minted.id], session)).ok, true);
  assert.ok(!(await run(['tokens', 'list'], session)).tokens.some(row => row.id === minted.id));
  await rejects(['config', '--unknown'], 'invalid_arguments');
  await rejects(['conversations', 'read', '--conversation-id', conversation.id, '--offset', '3'], 'invalid_arguments');
  await rejects(['conversations', 'create', '--idempotency-key', 'invalid key'], 'invalid_arguments');
  assert.ok(requests.filter(request => request.authenticated).every(request => request.owner === owner.id));
  console.log('Native CLI operational service smoke passed: workspace, history, messaging, explicit AI admission, sync, reviewed proposals and tokens.');
} finally {
  await Promise.all([close(service), close(external)]);
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
