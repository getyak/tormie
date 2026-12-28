import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { CARD_TOOL_NAMES } from '../../server/card-tools.mjs';
import { libraryAgentFetch, viewing } from '../fixtures/library-agent.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';
import { TormieClient } from '../../packages/cli/client.mjs';
import { MCP_SCOPES } from '../../packages/cli/workspace.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ids = { project: '00000000-0000-4000-8000-000000000001', team: '00000000-0000-4000-8000-000000000002', workspace: '00000000-0000-4000-8000-000000000003' };
const states = [{ id: 'backlog', name: 'Backlog', type: 'backlog' }, { id: 'todo', name: 'Todo', type: 'unstarted' }, { id: 'done', name: 'Done', type: 'completed' }];
const labelNames = ['Feedback', 'Bug', 'Feature', 'AI Ready', 'Needs Human', 'Improvement'];
const pause = ms => new Promise(done => setTimeout(done, ms));

test('scoped MCP tools reach their success paths with a stubbed provider, destination, approval and organized Library', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-mcp-success-'));
  const linear = { issues: new Map(), comments: new Map() };
  let providerCalls = 0, remoteCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target.startsWith('https://api.linear.app/graphql')) {
      const { query, variables: v } = JSON.parse(options.body);
      const send = data => new Response(JSON.stringify({ data }));
      if (query.includes('query FeedbackDestination')) return send({ organization: { id: ids.workspace }, project: { id: ids.project, name: 'Tormie', teams: { nodes: [{ id: ids.team }] } }, team: { id: ids.team, states: { nodes: states } } });
      if (query.includes('query FeedbackLabels')) return send({ issueLabels: { nodes: labelNames.map(name => ({ id: name, name, team: null, retiredAt: null })), pageInfo: { hasNextPage: false } } });
      if (query.includes('query FeedbackIssue(')) return send({ issues: { nodes: [...linear.issues.values()].filter(x => x.title.startsWith(v.prefix)) } });
      if (query.includes('query FeedbackIssueID')) return send({ issues: { nodes: [...linear.issues.values()].filter(x => x.id === v.id) } });
      if (query.includes('mutation FeedbackCreate')) {
        const i = v.input;
        const issue = { id: i.id, title: i.title, project: { id: i.projectId }, team: { id: i.teamId }, state: states.find(x => x.id === i.stateId), labels: { nodes: i.labelIds.map(id => ({ id, name: id })) } };
        linear.issues.set(i.id, issue);
        return send({ issueCreate: { success: true, issue } });
      }
      if (query.includes('query FeedbackComment')) return send({ comments: { nodes: linear.comments.has(v.id) ? [{ id: v.id }] : [] } });
      if (query.includes('mutation FeedbackCommentCreate')) { linear.comments.set(v.input.id, v.input); return send({ commentCreate: { success: true, comment: { id: v.input.id } } }); }
      if (query.includes('mutation FeedbackUpdate')) {
        const issue = linear.issues.get(v.id);
        if (v.input.stateId) issue.state = states.find(x => x.id === v.input.stateId);
        issue.labels.nodes = issue.labels.nodes.filter(x => !v.input.removedLabelIds.includes(x.id));
        for (const id of v.input.addedLabelIds) if (!issue.labels.nodes.some(x => x.id === id)) issue.labels.nodes.push({ id, name: id });
        return send({ issueUpdate: { success: true } });
      }
      if (query.includes('query FeedbackFavorite')) return send({ favorites: { nodes: [], pageInfo: { hasNextPage: false } } });
      if (query.includes('mutation FeedbackFavoriteCreate')) return send({ favoriteCreate: { success: true } });
      throw new Error('Unexpected synthetic Linear operation: ' + query.slice(0, 80));
    }
    if (target.startsWith('https://api.deepseek.com')) {
      if (JSON.parse(options.body).stream === false) {
        return libraryAgentFetch('https://model.example.invalid/chat/completions', options);
      }
      providerCalls++;
      const event = (delta, finish_reason = null) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';
      return new Response(event({ content: 'Synthetic provider reply.' }) + event({}, 'stop') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    }
    // The connection layer reuses this implementation for its own transport, so loopback MCP traffic must pass through.
    return fetch(url, options);
  };

  const config = configuration({
    TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic',
    TORMIE_FEEDBACK_LINEAR_API_KEY: 'synthetic-key', TORMIE_FEEDBACK_LINEAR_TEAM_ID: ids.team,
    TORMIE_FEEDBACK_LINEAR_PROJECT_ID: ids.project, TORMIE_FEEDBACK_LINEAR_WORKSPACE_ID: ids.workspace, TORMIE_FEEDBACK_THRESHOLD: '1',
  });
  config.connections = { ...config.connections, test_network: { allow_loopback: true } };
  const app = createApplication({ config, fetchImpl });
  const http = createServer(app.handle);
  await new Promise(done => http.listen(0, '127.0.0.1', done));
  const baseUrl = `http://127.0.0.1:${http.address().port}`;

  const remote = createServer(async (req, res) => {
    const mcp = new McpServer({ name: 'synthetic-success', version: '1.0.0' });
    mcp.registerTool('echo', { description: 'Synthetic echo', inputSchema: { value: z.string() } }, async ({ value }) => { remoteCalls++; return { content: [{ type: 'text', text: 'echo:' + value }] }; });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  const localURL = `http://127.0.0.1:${remote.address().port}/mcp`;

  let client = null;
  t.after(async () => {
    await client?.close().catch(() => {});
    http.closeAllConnections(); remote.closeAllConnections();
    await new Promise(done => http.close(done));
    await new Promise(done => remote.close(done));
    await app.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  const owner = app.store.createUser('synthetic-mcp-success@example.invalid', 'synthetic-password');
  const session = app.store.issueSession(owner.id).token;
  const api = new TormieClient({ baseUrl, token: session });
  const apiToken = app.store.issueSession(owner.id, { kind: 'api', scopes: ['connections:read', 'connections:write', 'tools:run'], name: 'mcp-success-connections' }).token;
  grantSyntheticProcessing(app, owner.id);
  app.library.setSettings(owner.id, { enabled: true, disclosure_version: app.store.privacy.disclosure().version });

  const record = app.store.createRecord(owner.id, { text: 'Synthetic success note about collections and refs.', tags: ['synthetic'] }, 'success-record-1');
  const conversation = (await api.createConversation('Synthetic success conversation', 'success-conversation-1')).conversation;
  app.cardTools.save(owner.id, 'tormie', {
    enabled: true, expected_generation: app.cardTools.snapshot(owner.id, 'tormie').generation,
    tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true,
  }, 'success-cards');

  const dataScopes = MCP_SCOPES.filter(scope => !scope.startsWith('agent-workspace:'));
  const dataToken = app.store.issueSession(owner.id, { kind: 'api', scopes: dataScopes, name: 'mcp-success-data' });
  client = new Client({ name: 'tormie-mcp-success', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(root, 'packages/mcp/index.mjs')],
    env: { ...process.env, TORMIE_API_URL: baseUrl, TORMIE_TOKEN: dataToken.token, TORMIE_MCP_SCOPES: dataScopes.join(','), TORMIE_EXPECTED_USER_ID: owner.id },
    stderr: 'pipe',
  }));

  const callTool = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, name + ': ' + JSON.stringify(result.content ?? '').slice(0, 300));
    return result.structuredContent?.data ?? result.structuredContent;
  };
  const key = name => `success-${name}-${Date.now()}`;
  let sequence = 0;
  const request = async (method, path, input, token = session) => {
    const response = await fetch(baseUrl + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, ...(input ? { 'Content-Type': 'application/json', 'Idempotency-Key': 'success-' + (++sequence) } : {}) },
      ...(input ? { body: JSON.stringify(input) } : {}),
      signal: AbortSignal.timeout(60000),
    });
    const text = await response.text();
    let body = null; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
    return { status: response.status, body };
  };

  // The advertised schema must tell a caller which exact id each change operation targets.
  const advertised = (await client.listTools()).tools.find(tool => tool.name === 'tormie_library_propose_change');
  assert.match(advertised.inputSchema.properties.target_id.description, /entry id/i);
  assert.match(advertised.inputSchema.properties.target_id.description, /entity id is rejected/i);

  const abilities = await callTool('tormie_workspace_status', {});
  const actions = [...abilities.actions];
  let next = abilities.next_offset;
  while (next !== null) {
    assert.equal(next, actions.length);
    const page = await callTool('tormie_workspace_status', {offset: next});
    assert.ok(page.actions.length > 0);
    actions.push(...page.actions);
    next = page.next_offset;
  }
  assert.equal(actions.length, abilities.total_actions);
  const names = new Set(actions.map(action => action.tool));
  assert.deepEqual(names, new Set((await client.listTools()).tools.map(tool => tool.name)));
  assert.ok(names.has('tormie_attachments_list'));
  const inventory = await callTool('tormie_attachments_list', { record_id: record.id, version: record.version });
  assert.deepEqual(inventory.attachments, []);
  const memory = await callTool('tormie_memory_list', {});
  assert.equal(memory.layer, 'curated_memory');

  // An intentional AI request creates a real run this credential can read.
  const accepted = await callTool('tormie_agent_run', { conversation_id: conversation.id, text: 'Synthetic success AI request.', idempotency_key: key('run') });
  assert.equal(accepted.accepted, true);
  const runId = accepted.run?.id ?? accepted.id;
  assert.ok(runId, 'the accepted request returns a run id');
  let status = null;
  for (let attempt = 0; attempt < 20 && !['complete', 'failed'].includes(status); attempt++) {
    status = (await callTool('tormie_runs_read', { id: runId })).run?.status ?? null;
    if (!['complete', 'failed'].includes(status)) await pause(250);
  }
  assert.equal(status, 'complete');
  assert.equal(providerCalls, 1);

  // A confirmed feedback sentence reaches the configured destination exactly once.
  const draft = await callTool('tormie_feedback', { action: 'feedback_draft', kind: 'broken-behavior', subject: 'mcp-success-sweep', summary: 'Synthetic success feedback sentence.', idempotency_key: key('feedback-draft') });
  const draftId = draft.draft?.id ?? draft.draft_id ?? draft.id;
  assert.ok(draftId, 'the draft returns its id');
  const filed = await callTool('tormie_feedback', { action: 'feedback_file', draft_id: draftId, confirmed_summary: 'Synthetic success feedback sentence.', idempotency_key: key('feedback-file') });
  assert.equal(filed.filed, true);
  assert.equal(linear.issues.size, 1);
  assert.equal(linear.comments.size, 1);

  // An external tool call is proposed through MCP, approved by the owner session and read back by the same credential.
  const proposed = await request('POST', '/connection-requests', { agent_id: 'tormie', name: 'Synthetic success MCP', url: localURL, auth_type: 'none' }, apiToken);
  assert.equal(proposed.status, 201);
  const setupId = proposed.body.request.id;
  const approved = await request('POST', `/connection-requests/${setupId}/decision`, { approved: true, expected_revision: 0 });
  const connection = approved.body.request.connection;
  assert.equal(connection.status, 'connected');
  const tool = connection.tools.find(item => item.name === 'echo');
  const granted = await request('POST', `/connection-requests/${setupId}/grant`, {
    expected_revision: approved.body.request.revision, expected_generation: connection.generation, expected_agent_revision: approved.body.request.agent_revision,
    tools: [tool.name], schema_hashes: { [tool.name]: tool.schemaHash },
  });
  assert.equal(granted.status, 200);
  const proposal = await callTool('tormie_tool_propose', { agent_id: 'tormie', connection_id: connection.id, name: tool.name, arguments: { value: 'success-path' }, idempotency_key: key('tool-propose') });
  const callId = proposal.request?.id ?? proposal.id;
  assert.ok(callId, 'the proposal returns its request id');
  assert.equal(remoteCalls, 0, 'a proposal never dispatches the remote tool');
  const decided = await request('POST', `/connection-requests/${callId}/decision`, { approved: true, expected_revision: 0 });
  assert.equal(decided.body.request.status, 'complete');
  const receipt = await callTool('tormie_connection_status', { id: callId });
  assert.equal(receipt.request.status, 'complete');
  assert.match(JSON.stringify(receipt.request.result), /echo:success-path/);
  assert.equal(remoteCalls, 1);

  // An owner-approved collection save uses the exact ref returned by a note read.
  const read = await callTool('tormie_notes_read', { record_id: record.id, version: record.version });
  assert.ok(read.ref?.source_hash, 'the read returns an exact source ref');
  const preview = Array.from(read.text ?? '').slice(0, 20).join('');
  const saved = await callTool('tormie_collection_save', {
    title: 'Synthetic success collection', reviewed: true, expected_revision: 0, approved: true, idempotency_key: key('collection'),
    draft: { refs: [read.ref], evidence: [{ ref: read.ref, preview, range_codepoints: [0, Math.min(20, Array.from(read.text ?? '').length)] }] },
  });
  assert.equal(saved.collection.revision, 1);
  assert.equal(saved.collection.source_count, 1);

  // A Library original is organized, read as an entity and corrected through an exact entry id.
  await callTool('tormie_library_capture', { text: viewing, idempotency_key: key('library-capture') });
  let entity = null;
  for (let attempt = 0; attempt < 20 && !entity; attempt++) {
    entity = (await callTool('tormie_library_search', { query: '夜王', limit: 5 })).entities?.[0] ?? null;
    if (!entity) await pause(250);
  }
  assert.ok(entity, 'the organized Library exposes the film entity');
  const timeline = await callTool('tormie_library_read', { target: 'entity', id: entity.id, limit: 5 });
  const entry = timeline.entries?.[0];
  assert.ok(entry, 'the entity timeline exposes its entries');
  const change = await callTool('tormie_library_propose_change', { operation: 'correct', target_id: entry.id, expected_revision: entry.revision ?? 1, summary: 'Synthetic success correction proposal.', idempotency_key: key('library-change') });
  assert.equal(change.status, 'pending');
  assert.equal(change.target_id, entry.id);
});
