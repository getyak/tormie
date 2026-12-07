import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { TormieClient } from '../../packages/cli/client.mjs';
import { workspaceStatus } from '../../packages/cli/workspace.mjs';
import { runCli } from '../fixtures/cli-before-rust/index.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { createPreviewServer } from '../../scripts/serve.mjs';

async function fixture(t, scopes = ['records:read', 'records:write']) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-agent-interface-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const user = app.store.createUser('synthetic-agent@example.invalid', 'synthetic-password');
  const token = app.store.issueSession(user.id, { kind: 'api', scopes });
  const requests = [];
  const preview = createPreviewServer();
  const http = createServer((req, res) => {
    if (!req.url.startsWith('/api/v1/')) return preview.emit('request', req, res);
    requests.push({ path: req.url, method: req.method, owner: req.headers['x-tormie-user-id'] });
    return app.handle(req, res);
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const client = new TormieClient({ baseUrl: `http://127.0.0.1:${http.address().port}`, token: token.token });
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); });
  async function connect(options = {}) {
    const server = await createTormieMcp({ client, requestedScopes: scopes, ...options });
    const [consumer, producer] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: 'synthetic-agent-interface', version: '1.0.0' });
    t.after(async () => { await mcp.close(); await server.close(); });
    await server.connect(producer); await mcp.connect(consumer);
    return mcp;
  }
  return { app, user, token, client, requests, connect };
}

test('MCP and CLI expose fresh bounded identity and capability state without reading records', async t => {
  const f = await fixture(t);
  const mcp = await f.connect({ requestedScopes: ['records:read', 'agent:run'] });
  const tools = (await mcp.listTools()).tools;
  const statusTool = tools.find(tool => tool.name === 'tormie_workspace_status');
  assert.ok(statusTool, 'agents need a semantic workspace preflight');
  assert.equal(statusTool.annotations.readOnlyHint, true);
  const result = await mcp.callTool({ name: statusTool.name, arguments: {} });
  assert.equal(result.isError, undefined);
  const status = result.structuredContent.data;
  assert.equal(status.account.id, f.user.id);
  assert.equal(status.account.email, f.user.email);
  assert.deepEqual(status.effective_scopes, ['records:read']);
  assert.equal(status.capabilities.ai, false);
  assert.equal(status.capabilities.note_edit_proposals, true);
  assert.equal(status.capabilities_truncated, false);
  assert.deepEqual(status.interface_priority, ['api_mcp_cli', 'accessibility_dom', 'vision']);
  assert.equal(status.writes.require_idempotency_key, true);
  assert.equal(status.execution.requires_foreground, false);
  const actions = status.actions;
  assert.equal(actions.find(action => action.tool === 'tormie_workspace_status').primitive, 'observe');
  assert.equal(actions.find(action => action.tool === 'tormie_notes_read').primitive, 'extract');
  assert.ok(!actions.some(action => action.primitive === 'act'), 'the manifest must respect the local read-only allowlist');
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 32768);
  assert.ok(!JSON.stringify(result).includes(f.token.token));
  const cli = await runCli(['agent', 'status', '--expected-email', f.user.email], { client: f.client });
  assert.equal(cli.account.id, f.user.id);
  await assert.rejects(runCli(['agent', 'status', '--expected-user-id', randomUUID()], { client: f.client }), /workspace_mismatch/);
  assert.ok(!f.requests.some(request => request.path.startsWith('/api/v1/records')));
  f.app.store.revoke(f.token.token);
  const revoked = await mcp.callTool({ name: statusTool.name, arguments: {} });
  assert.equal(revoked.isError, true, 'status must verify current auth, not reuse startup identity');
});

test('workspace status reports truncation only after 96 supported capability entries', async () => {
  const features = Object.fromEntries(Array.from({ length: 97 }, (_, i) => [
    'feature_' + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26), true,
  ]));
  const client = {
    session: async () => ({ user: { id: 'synthetic' }, token: { kind: 'api' } }),
    config: async () => ({ capabilities: { 'bad-key': true, non_boolean: 'true', ...features } }),
  };
  const status = await workspaceStatus(client);
  assert.equal(Object.keys(status.capabilities).length, 96);
  assert.equal(status.capabilities.feature_dr, true);
  assert.equal(Object.hasOwn(status.capabilities, 'feature_ds'), false);
  assert.equal(status.capabilities_truncated, true);
});

test('MCP rejects the wrong expected account before any record read or write', async t => {
  const f = await fixture(t);
  for (const options of [{ expectedUserId: randomUUID() }, { expectedEmail: 'other@example.invalid' }]) {
    await assert.rejects(f.connect(options), /workspace_mismatch/);
  }
  assert.ok(!f.requests.some(request => /records|messages/.test(request.path)));
});

test('MCP write schemas require retry keys and same-key recovery preserves one original after a lost response', async t => {
  const f = await fixture(t, ['records:read', 'records:write', 'messages:read', 'messages:write', 'agent:run']);
  const mcp = await f.connect();
  const tools = (await mcp.listTools()).tools;
  for (const name of ['tormie_notes_create', 'tormie_messages_create', 'tormie_conversations_create', 'tormie_agent_run', 'tormie_message_react']) {
    assert.ok(tools.find(tool => tool.name === name).inputSchema.required.includes('idempotency_key'), name);
  }
  const call = args => mcp.callTool({ name: 'tormie_notes_create', arguments: args });
  assert.equal((await call({ text: 'Synthetic missing key.' })).isError, true);
  assert.equal((await call({ text: 'Synthetic blank key.', idempotency_key: '   ' })).isError, true);
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 0);
  const originalFetch = f.client.fetch;
  let drop = true;
  f.client.fetch = async (url, options) => {
    const response = await originalFetch(url, options);
    if (drop && options.method === 'POST' && url.endsWith('/records')) { drop = false; await response.arrayBuffer(); throw new Error('Synthetic lost reply, private sentinel.'); }
    return response;
  };
  const args = { text: 'Synthetic exact original 你好🦦\n', idempotency_key: 'synthetic-recover-original' };
  const uncertain = await call(args);
  assert.equal(uncertain.isError, true);
  assert.equal(uncertain.structuredContent.data.error.code, 'connection_failed');
  assert.equal(uncertain.structuredContent.data.error.write_outcome, 'unknown');
  assert.equal(uncertain.structuredContent.data.error.retryable, true);
  assert.equal(uncertain.structuredContent.data.error.next_action, 'retry_same_input_and_key');
  assert.ok(!JSON.stringify(uncertain).includes('private sentinel'));
  const retry = await call(args);
  assert.equal(retry.isError, undefined);
  assert.equal(retry.structuredContent.data.saved, true);
  assert.deepEqual(retry.structuredContent.data.verification, { state: 'read_back_required', tool: 'tormie_notes_read', arguments: { id: retry.structuredContent.data.record.id, version: 1 } });
  const detail = await mcp.callTool({ name: 'tormie_notes_read', arguments: { id: retry.structuredContent.data.record.id, version: 1 } });
  assert.equal(detail.structuredContent.data.record.text, args.text);
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 1);
  const conflict = await call({ ...args, text: 'Synthetic changed payload.' });
  assert.equal(conflict.isError, true);
  assert.equal(conflict.structuredContent.data.error.http_status, 409);
  assert.equal(conflict.structuredContent.data.error.retryable, false);
  assert.ok(f.requests.filter(request => request.path.endsWith('/records')).every(request => request.owner === f.user.id));
  assert.equal(f.app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n, 0);
});

test('agent observation separates available reads and writes from unavailable provider actions', async t => {
  const f = await fixture(t, ['records:read', 'records:write', 'messages:read', 'messages:write', 'agent:run']);
  const mcp = await f.connect();
  const result = await mcp.callTool({ name: 'tormie_workspace_status', arguments: {} });
  const actions = result.structuredContent.data.actions;
  const save = actions.find(action => action.tool === 'tormie_notes_create');
  assert.equal(save.primitive, 'act');
  assert.equal(save.available, true);
  assert.equal(save.requires_idempotency_key, true);
  assert.equal(save.requires_user_authorization, true);
  const model = actions.find(action => action.tool === 'tormie_agent_run');
  assert.equal(model.available, false);
  assert.equal(model.unavailable_reason, 'service_capability_unavailable');
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 0);
  assert.equal(f.app.store.listMessages(f.user.id).messages.length, 0);
});

test('MCP updates one saved note version and can replay a lost acknowledgement', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const tools = (await mcp.listTools()).tools;
  const update = tools.find(tool => tool.name === 'tormie_notes_update');
  assert.ok(update?.inputSchema.required.includes('expected_version'));
  assert.ok(update.inputSchema.required.includes('idempotency_key'));

  const text = '# Synthetic starting title\n\nAn original thought.';
  const tags = ['#Project/Studio', '#ProductDesign'];
  const created = await mcp.callTool({ name: 'tormie_notes_create', arguments: {
    text, tags, idempotency_key: 'synthetic-create-card',
  } });
  assert.equal(created.isError, undefined);
  const id = created.structuredContent.data.record.id;
  assert.equal(created.structuredContent.data.open_url, 'tormie://record/' + id + '?version=1');

  const fetch = f.client.fetch;
  let drop = true;
  f.client.fetch = async (url, options) => {
    const response = await fetch(url, options);
    if (drop && options.method === 'PATCH' && url.endsWith('/records/' + id)) {
      drop = false;
      await response.arrayBuffer();
      throw new Error('Synthetic acknowledgement lost after commit');
    }
    return response;
  };
  const call = input => mcp.callTool({ name: 'tormie_notes_update', arguments: input });
  const revisedText = '# Synthetic revised title\n\nAn original thought.';
  const args = { id, text: revisedText, expected_version: 1, idempotency_key: 'synthetic-retitle-card' };
  const uncertain = await call(args);
  assert.equal(uncertain.structuredContent.data.error.write_outcome, 'unknown');
  const saved = await call(args);
  assert.equal(saved.isError, undefined);
  assert.equal(saved.structuredContent.data.record.id, id);
  assert.equal(saved.structuredContent.data.record.version, 2);
  assert.equal(saved.structuredContent.data.open_url, 'tormie://record/' + id + '?version=2');
  const { verification } = saved.structuredContent.data;
  const opened = await mcp.callTool({ name: verification.tool, arguments: verification.arguments });
  assert.equal(opened.structuredContent.data.record.text, revisedText);
  assert.deepEqual(opened.structuredContent.data.record.tags, tags);
  const original = await mcp.callTool({ name: verification.tool, arguments: { id, version: 1 } });
  assert.equal(original.structuredContent.data.record.text, text);
  assert.equal((await call({ ...args, text: '# A different change' })).structuredContent.data.error.code, 'idempotency_mismatch');
  const stale = (await call({ ...args, idempotency_key: 'synthetic-stale-edit' })).structuredContent.data.error;
  assert.equal(stale.code, 'version_conflict');
  assert.equal(stale.next_action, 'read_current_note_and_review_new_edit');
  assert.equal((await call({ id, expected_version: 2, idempotency_key: 'synthetic-empty-edit' })).isError, true);
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 1);
  assert.deepEqual(f.app.store.getRecord(f.user.id, id).versions.map(record => record.version), [1, 2]);
  assert.ok(f.requests.filter(request => request.method === 'PATCH').every(request => request.owner === f.user.id));
});

test('an MCP text edit can retain a former inline tag as explicitly requested metadata', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const original = f.app.store.createRecord(f.user.id, {
    text: 'Synthetic original #topic #remove',
    tags: ['#topic', '#remove'],
  }, 'inline-tags-original');
  const text = 'Synthetic revised words #new';
  const update = () => mcp.callTool({ name: 'tormie_notes_update', arguments: {
    id: original.id, expected_version: original.version, text,
    tags: ['#topic', '#manual'], idempotency_key: 'explicit-metadata-tags',
  } });
  const noteVersion = f.client.noteVersion.bind(f.client);
  f.client.noteVersion = async (...args) => {
    const { record, current } = await noteVersion(...args);
    return { record, current };
  };
  const unsupported = await update();
  assert.equal(unsupported.structuredContent.data.error.code, 'metadata_tag_edit_unavailable');
  assert.equal(f.requests.some(request => request.method === 'PATCH'), false);
  f.client.noteVersion = noteVersion;

  const result = await update();
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.data.record.version, 2);
  const saved = f.app.store.getCurrentRecord(f.user.id, original.id);
  assert.equal(saved.text, text);
  assert.deepEqual([...saved.tags].sort(), ['#manual', '#new', '#topic']);
  assert.deepEqual(f.app.store.getRecordVersion(f.user.id, original.id, original.version).record.tags, original.tags);
});

test('MCP note updates require both granted scopes and an owned original', async t => {
  const f = await fixture(t);
  for (const scope of ['records:read', 'records:write']) {
    const scoped = await f.connect({ requestedScopes: [scope] });
    assert.ok(!(await scoped.listTools()).tools.some(tool => tool.name === 'tormie_notes_update'));
  }
  const mcp = await f.connect();
  const other = f.app.store.createUser('synthetic-card-other@example.invalid', 'synthetic-password');
  const record = f.app.store.createRecord(other.id, { text: 'An unrelated synthetic original.' }, 'other-record');
  const forbidden = await mcp.callTool({ name: 'tormie_notes_update', arguments: {
    id: record.id, expected_version: 1, tags: ['#Synthetic'], idempotency_key: 'forbidden-edit',
  } });
  assert.equal(forbidden.isError, true);
  assert.equal(forbidden.structuredContent.data.error.http_status, 404);
  assert.equal(f.app.store.getCurrentRecord(other.id, record.id).version, 1);
});

test('MCP written-text updates cannot overwrite a derived voice transcript', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const record = f.app.store.createRecord(f.user.id, {
    kind: 'audio', text: 'Synthetic derived words.',
    meta: { source: 'ios', text_layer: 'derived_transcript', transcript: { derived: true } },
  }, 'synthetic-derived-note');
  const result = await mcp.callTool({ name: 'tormie_notes_update', arguments: {
    id: record.id, expected_version: 1, text: 'Replacement written words.', idempotency_key: 'replace-derived-note',
  } });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.data.error.code, 'source_coordinate_missing');
  assert.equal(f.app.store.getCurrentRecord(f.user.id, record.id).text, record.text);
  assert.equal(f.app.store.getCurrentRecord(f.user.id, record.id).version, 1);
  assert.ok(!f.requests.some(request => request.method === 'PATCH'));
});

test('invalid header retry keys are nonretryable input errors before any request is sent', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const before = f.requests.length;
  for (const key of ['synthetic-你好', 'synthetic\nkey', 'synthetic\rkey', 'synthetic key', 'x'.repeat(201)]) {
    await assert.rejects(f.client.createNote({ text: 'Synthetic invalid key.' }, key), error => error.code === 'invalid_idempotency_key' && error.status === 400);
    const result = await mcp.callTool({ name: 'tormie_notes_create', arguments: { text: 'Synthetic invalid key.', idempotency_key: key } });
    assert.equal(result.isError, true);
  }
  assert.equal(f.requests.length, before);
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 0);
});

test('a write-only receipt does not suggest a read tool outside its local scope', async t => {
  const f = await fixture(t, ['records:write']);
  const mcp = await f.connect();
  const result = await mcp.callTool({ name: 'tormie_notes_create', arguments: { text: 'Synthetic write-only original.', idempotency_key: 'synthetic-write-only' } });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.data.saved, true);
  assert.deepEqual(result.structuredContent.data.verification, { state: 'unavailable', required_scope: 'records:read' });
  assert.equal(result.structuredContent.data.open_url, undefined);
  assert.ok(!f.requests.some(request => request.method === 'GET' && request.path.startsWith('/api/v1/records')));
});

test('save verification follows the current token grant after same-account scope narrowing', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  f.client.token = f.app.store.issueSession(f.user.id, { kind: 'api', scopes: ['records:write'] }).token;
  const result = await mcp.callTool({ name: 'tormie_notes_create', arguments: { text: 'Synthetic narrowed grant.', idempotency_key: 'synthetic-narrowed' } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.data.verification, { state: 'unavailable', required_scope: 'records:read' });
});

test('feedback filing with unknown service configuration is not advertised as available', async t => {
  const f = await fixture(t, ['feedback:read', 'feedback:write']);
  const mcp = await f.connect();
  const result = await mcp.callTool({ name: 'tormie_workspace_status', arguments: {} });
  const actions = result.structuredContent.data.actions;
  assert.equal(actions.find(action => action.action === 'feedback_check').available, true);
  assert.equal(actions.find(action => action.action === 'feedback_draft').available, true);
  assert.equal(actions.find(action => action.action === 'feedback_file').available, null);
  assert.equal(actions.find(action => action.action === 'feedback_file').unavailable_reason, 'service_capability_unknown');
});

test('MCP pins the verified account even if its client is accidentally given another account token', async t => {
  const f = await fixture(t);
  const mcp = await f.connect();
  const other = f.app.store.createUser('synthetic-other@example.invalid', 'synthetic-password');
  f.client.token = f.app.store.issueSession(other.id, { kind: 'api', scopes: ['records:read', 'records:write'] }).token;
  const result = await mcp.callTool({ name: 'tormie_notes_create', arguments: { text: 'Synthetic cross-account guard.', idempotency_key: 'synthetic-guard' } });
  assert.equal(result.isError, true);
  assert.equal(f.app.store.listRecords(other.id).records.length, 0);
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 0);
});

test('MCP-only writes appear in Web and semantic record actions preserve an unsent draft', async t => {
  const { chromium, webkit } = await import('playwright');
  const engine = process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium;
  const f = await fixture(t);
  const mcp = await f.connect({ expectedUserId: f.user.id, expectedEmail: f.user.email });
  const browser = await engine.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const guide=f.app.onboarding.get(f.user.id);
  f.app.onboarding.save(f.user.id,{expected_version:guide.version,status:'skipped',step:'finish'},'synthetic-returning-user');
  await page.goto(f.client.origin);
  await page.getByLabel('Email', { exact: true }).fill(f.user.email);
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('[data-card-nav="records"]').click();
  const session = await (await page.request.get(f.client.origin + '/api/v1/auth/session')).json();
  assert.equal(session.user.id, f.user.id);
  const configuration = await (await page.request.get(f.client.origin + '/api/v1/config')).json();
  assert.equal(configuration.capabilities.shared_workspace, true, 'exercise the actual primary shared workspace');
  const status = await mcp.callTool({ name: 'tormie_workspace_status', arguments: {} });
  assert.equal(status.structuredContent.data.account.id, f.user.id);
  const text = 'Synthetic agent interface acceptance 你好🦦. Original words stay exact.';
  const args = { text, idempotency_key: 'synthetic-web-background-save' };
  const saved = await mcp.callTool({ name: 'tormie_notes_create', arguments: args });
  assert.equal(saved.isError, undefined);
  const again = await mcp.callTool({ name: 'tormie_notes_create', arguments: args });
  assert.equal(again.structuredContent.data.record.id, saved.structuredContent.data.record.id);
  // An independent UI observes the tool write through the existing sync path.
  await page.getByText(text, { exact: true }).waitFor();
  await page.locator('[data-record="'+saved.structuredContent.data.record.id+'"] [data-card-menu]').click();
  await page.getByRole('menuitem',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name:'Original and versions',exact:true}).click();
  await page.locator('.account-records [data-record-text]').waitFor();
  assert.equal(await page.locator('.account-records [data-record-text]').textContent(), text);
  await page.getByRole('button', { name: 'Close workspace', exact: true }).click();
  await page.locator('.desktop-more > summary').evaluate(node=>node.parentElement.open=true);await page.locator('.desktop-more [data-desktop-route="conversation"]').click();
  await page.locator('.account-conversation').getByRole('textbox', { name: 'Message', exact: true }).fill('Synthetic unsent draft.');
  await page.locator('[data-card-nav="records"]').click();
  await page.locator('[data-record="'+saved.structuredContent.data.record.id+'"] [data-card-menu]').click();
  await page.getByRole('menuitem',{name:'Discuss',exact:true}).click();
  const conversation = page.locator('.account-conversation');
  assert.equal(await conversation.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), '');
  await page.getByRole('button',{name:'View source',exact:true}).click();
  await page.getByRole('heading',{name:'Source · version 1',exact:true}).waitFor();
  assert.equal(await page.locator('.discussion-inspection p').textContent(),text);
  const lookup=f.app.agents.contexts.lookupCard(f.user.id,'tormie',{record_id:saved.structuredContent.data.record.id,version:1});
  assert.equal(lookup.conversation,null);
  await page.getByRole('button',{name:'Back to note'}).click();
  await page.locator('.desktop-more > summary').evaluate(node=>node.parentElement.open=true);await page.locator('.desktop-more [data-desktop-route="conversation"]').click();
  await page.waitForFunction(()=>document.querySelector('.conversation-composer textarea')?.value==='Synthetic unsent draft.');
  assert.equal(f.app.store.listRecords(f.user.id).records.length, 1);
  assert.equal(f.app.store.listMessages(f.user.id).messages.length, 0);
  assert.equal(f.app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n, 0);
  assert.deepEqual(errors, []);
});

test('a proposal-only MCP token can request a reviewed save and read its receipt without an original write tool', async t => {
  const { app, user, client, connect } = await fixture(t, ['notes:propose']);
  const mcp = await connect();
  const names = (await mcp.listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes('tormie_notes_propose_create'));
  assert.ok(names.includes('tormie_note_request_status'));
  assert.ok(!names.includes('tormie_notes_create'));
  assert.ok(!names.includes('tormie_notes_propose_update'));
  const args = { text: 'Synthetic pending note.', idempotency_key: 'mcp-review-note' };
  const result = await mcp.callTool({ name: 'tormie_notes_propose_create', arguments: args });
  assert.equal(result.isError, undefined);
  const request = result.structuredContent.data.request;
  assert.equal(request.status, 'awaiting_review');
  assert.equal(Object.hasOwn(request, 'text'), false);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM records WHERE user_id=?').get(user.id).n, 0);
  const reviewer = new TormieClient({ baseUrl: client.origin, expectedUserId: user.id, token: app.store.issueSession(user.id).token });
  const approved = await reviewer.request('/note-action-requests/' + request.id + '/decision', {
    method: 'POST', body: { decision: 'approve', text: 'Synthetic reviewed note.' },
  });
  const status = await mcp.callTool({ name: 'tormie_note_request_status', arguments: { id: request.id } });
  assert.deepEqual(status.structuredContent.data.request.result, approved.request.result);
  assert.equal(app.store.getCurrentRecord(user.id, approved.request.result.record_id).text, 'Synthetic reviewed note.');
});
