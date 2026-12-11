import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { sha } from '../../server/store.mjs';
import { CARD_TOOL_NAMES } from '../../server/card-tools.mjs';
import { conversationDefinitions } from '../../server/conversation-tools.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(read) { for (let n = 0; n < 600; n++) { const value = read(); if (value) return value; await pause(10); } throw Error('The synthetic discovery run did not settle.'); }
const response = message => Response.json({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
const call = (name, args, id = randomUUID()) => ({ content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

test('a Chinese request discovers a granted connected service beside the note tools and runs it once after approval', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-discovery-chinese-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' });
  config.connections = { ...config.connections, test_network: { allow_loopback: true } };
  const app = createApplication({ config, startBackgroundWork: false });
  const http = createServer(app.handle);
  await new Promise(done => http.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${http.address().port}`;

  let remoteCalls = 0;
  const remote = createServer(async (req, res) => {
    const mcp = new McpServer({ name: 'synthetic-notion', version: '1.0.0' });
    mcp.registerTool('search_pages', { description: 'Search pages and notes in the workspace by title.', inputSchema: { query: z.string() } },
      async ({ query }) => { remoteCalls++; return { content: [{ type: 'text', text: 'pages for ' + query }] }; });
    mcp.registerTool('create_page', { description: 'Create a new page with a title and content.', inputSchema: { title: z.string() } },
      async ({ title }) => { remoteCalls++; return { content: [{ type: 'text', text: 'created ' + title }] }; });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  const localURL = `http://127.0.0.1:${remote.address().port}/mcp`;
  t.after(async () => {
    http.closeAllConnections(); remote.closeAllConnections();
    await new Promise(done => http.close(done));
    await new Promise(done => remote.close(done));
    await app.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  const owner = app.store.createUser('synthetic-discovery-chinese@example.invalid', 'synthetic-password').id;
  const session = app.store.issueSession(owner).token;
  const api = app.store.issueSession(owner, { kind: 'api', scopes: ['connections:read', 'connections:write', 'tools:run'], name: 'discovery-chinese' }).token;
  let sequence = 0;
  const request = async (method, path, input, token = session) => {
    const result = await fetch(origin + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, ...(input ? { 'Content-Type': 'application/json', 'Idempotency-Key': 'discovery-' + (++sequence) } : {}) },
      ...(input ? { body: JSON.stringify(input) } : {}),
      signal: AbortSignal.timeout(60000),
    });
    return { status: result.status, body: await result.json() };
  };

  const proposed = await request('POST', '/connection-requests', { agent_id: 'tormie', name: 'Synthetic Notion', url: localURL, auth_type: 'none' }, api);
  assert.equal(proposed.status, 201);
  const requestID = proposed.body.request.id;
  const approved = await request('POST', `/connection-requests/${requestID}/decision`, { approved: true, expected_revision: 0 });
  const connection = approved.body.request.connection;
  assert.equal(connection.status, 'connected');
  assert.deepEqual(connection.tools.map(tool => tool.name), ['search_pages', 'create_page']);
  const granted = await request('POST', `/connection-requests/${requestID}/grant`, {
    expected_revision: approved.body.request.revision, expected_generation: connection.generation, expected_agent_revision: approved.body.request.agent_revision,
    tools: connection.tools.map(tool => tool.name), schema_hashes: Object.fromEntries(connection.tools.map(tool => [tool.name, tool.schemaHash])),
  });
  assert.equal(granted.status, 200);

  app.cardTools.save(owner, 'tormie', { enabled: true, expected_generation: 0, tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true }, 'discovery-cards');
  Object.assign(app.runs.config.ai, { enabled: true, model: 'synthetic', base_url: 'http://127.0.0.1', key: 'synthetic' });
  grantSyntheticProcessing(app, owner);

  const bodies = [];
  app.runs.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    const turns = body.messages.filter(message => message.role === 'tool');
    if (!turns.length) return response(call('search_tools', { query: '在 Notion 里搜索笔记' }));
    if (turns.length === 1) {
      const connected = body.tools.map(tool => tool.function.name).filter(name => !['search_tools', 'load_tool_namespace'].includes(name) && !name.startsWith('tormie_'));
      return response(call(connected[0] ?? 'missing_tool', { query: 'synthetic' }, 'discovery-connected-call'));
    }
    return response({ content: 'The synthetic connected search finished.' });
  };

  const conversation = app.agents.contexts.topic(owner, 'tormie', { title: 'Synthetic discovery' });
  const message = app.store.createMessage(owner, { text: '在 Notion 里搜索笔记', conversation_id: conversation.id }, randomUUID());
  const run = app.runs.insert(owner, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session) });
  app.runs.start();

  const waiting = await until(() => { const current = app.runs.get(owner, run.id); if (current.status === 'failed') throw Error(JSON.stringify(current.error)); return current.status === 'awaiting_approval' && current; });
  const discovery = JSON.parse(bodies[1].messages.findLast(message => message.role === 'tool').content);
  const names = discovery.tools.map(tool => tool.name);
  assert.equal(discovery.discovery_only, true);
  assert.ok(names.some(name => name.startsWith('mcp_search_pages_')), JSON.stringify(names));
  assert.ok(names.some(name => name.startsWith('tormie_notes_')), JSON.stringify(names));
  assert.equal(waiting.tool_requests[0].tool, 'search_pages');
  assert.equal(remoteCalls, 0);

  app.runs.decideTool(owner, run.id, waiting.tool_requests[0].id, true, 'discovery-approval', sha(session));
  const done = await until(() => { const current = app.runs.get(owner, run.id); return ['complete', 'failed'].includes(current.status) && current; });
  assert.equal(done.status, 'complete', JSON.stringify(done.error));
  assert.equal(remoteCalls, 1);
  assert.equal(done.tool_requests[0].status, 'complete');
});

test('a Chinese request reaches the web tools only when it names the public web', async () => {
  // Discovery only: the synthetic model asks for tools and then answers, so no
  // web request ever leaves the process. Each request gets its own application
  // because a started run service does not pick up later queued runs.
  const discover = async text => {
    const directory = mkdtempSync(join(tmpdir(), 'tormie-discovery-web-'));
    const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' });
    const app = createApplication({ config, startBackgroundWork: false });
    const http = createServer(app.handle);
    await new Promise(done => http.listen(0, '127.0.0.1', done));
    try {
      const owner = app.store.createUser('synthetic-discovery-web@example.invalid', 'synthetic-password').id;
      const session = app.store.issueSession(owner).token;
      app.webTools.config.web_search = { enabled: true, key: 'synthetic-key', timeout_ms: 1000 };
      Object.assign(app.runs.config.ai, { enabled: true, model: 'synthetic', base_url: 'http://127.0.0.1', key: 'synthetic' });
      grantSyntheticProcessing(app, owner);

      const conversation = app.agents.contexts.topic(owner, 'tormie', { title: 'Synthetic web discovery' });
      const message = app.store.createMessage(owner, { text, conversation_id: conversation.id }, randomUUID());
      const bodies = [];
      let asked = false;
      app.runs.fetch = async (_url, options) => {
        const body = JSON.parse(options.body); bodies.push(body);
        if (!asked) { asked = true; return response(call('search_tools', { query: text })); }
        return response({ content: 'The synthetic discovery finished.' });
      };
      const run = app.runs.insert(owner, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session) });
      app.runs.start();
      const done = await until(() => { const current = app.runs.get(owner, run.id); if (current.status === 'failed') throw Error(JSON.stringify(current.error)); return ['complete', 'failed'].includes(current.status) && current; });
      assert.equal(done.status, 'complete', JSON.stringify(done.error));
      return JSON.parse(bodies[1].messages.findLast(entry => entry.role === 'tool').content).tools.map(tool => tool.name);
    } finally {
      http.closeAllConnections();
      await new Promise(done => http.close(done));
      await app.close?.();
      rmSync(directory, { recursive: true, force: true });
    }
  };

  for (const text of ['在 Notion 里搜索笔记', '我有多少条笔记', '帮我搜一下']) {
    const names = await discover(text);
    assert.equal(names.some(name => name.startsWith('web_')), false, `${text}: ${JSON.stringify(names)}`);
  }
  for (const text of ['联网搜索今天的新闻', '今天天气怎么样', '抓取这个网页']) {
    const names = await discover(text);
    assert.ok(names.some(name => name.startsWith('web_')), `${text}: ${JSON.stringify(names)}`);
  }
});

test('a Chinese request without an action verb still reaches history through the conversations namespace', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-discovery-namespace-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' });
  const app = createApplication({ config, startBackgroundWork: false });
  const http = createServer(app.handle);
  await new Promise(done => http.listen(0, '127.0.0.1', done));
  try {
    const owner = app.store.createUser('synthetic-discovery-namespace@example.invalid', 'synthetic-password').id;
    const session = app.store.issueSession(owner).token;
    app.conversationTools.save(owner, 'tormie', { enabled: true, expected_generation: app.conversationTools.snapshot(owner, 'tormie').generation, tools: conversationDefinitions.map(definition => definition.name), auto_approved_tools: [] }, 'namespace-history');
    Object.assign(app.runs.config.ai, { enabled: true, model: 'synthetic', base_url: 'http://127.0.0.1', key: 'synthetic', tool_namespaces: true });
    grantSyntheticProcessing(app, owner);

    const text = '上次咱们聊的那个事';
    const conversation = app.agents.contexts.topic(owner, 'tormie', { title: 'Synthetic namespace history' });
    const message = app.store.createMessage(owner, { text, conversation_id: conversation.id }, randomUUID());
    const bodies = [];
    let asked = false;
    app.runs.fetch = async (_url, options) => {
      const body = JSON.parse(options.body); bodies.push(body);
      if (!asked) { asked = true; return response(call('load_tool_namespace', { namespace: 'conversations' })); }
      return response({ content: 'The synthetic namespace check finished.' });
    };
    const run = app.runs.insert(owner, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session) });
    app.runs.start();
    const done = await until(() => { const current = app.runs.get(owner, run.id); if (current.status === 'failed') throw Error(JSON.stringify(current.error)); return ['complete', 'failed'].includes(current.status) && current; });
    assert.equal(done.status, 'complete', JSON.stringify(done.error));
    const loaded = JSON.parse(bodies[1].messages.findLast(entry => entry.role === 'tool').content);
    assert.equal(loaded.namespace, 'conversations');
    assert.ok(loaded.tools.some(tool => tool.name === 'tormie_conversations_search'), JSON.stringify(loaded.tools));
  } finally {
    http.closeAllConnections();
    await new Promise(done => http.close(done));
    await app.close?.();
    rmSync(directory, { recursive: true, force: true });
  }
});
