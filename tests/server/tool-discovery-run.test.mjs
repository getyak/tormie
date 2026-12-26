import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { RunService } from '../../server/runs.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { cardToolDefinitions, CARD_TOOL_NAMES } from '../../server/card-tools.mjs';
import { ConversationTools } from '../../server/conversation-tools.mjs';
import { selectTools, toolIdentity } from '../../server/connection-catalog.mjs';

const response = message => new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }), { headers: { 'content-type': 'application/json' } });
const call = (name, args, id = randomUUID()) => ({ content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(read) { for (let n = 0; n < 300; n++) { const value = read(); if (value) return value; await pause(5); } throw Error('Synthetic discovery run did not settle.'); }

const inputSchema = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false };
const remoteTools = [
  { name: 'search_pages', description: 'Search pages and notes in the workspace by title.', inputSchema },
  { name: 'create_page', description: 'Create a new page with a title and content.', inputSchema },
];
const row = { id: 'conn-synthetic', name: 'Notion', generation: 1, preset_id: null, auto_approved_tools: '[]', tools: JSON.stringify(remoteTools) };
const identity = name => toolIdentity(row, remoteTools.find(tool => tool.name === name));

function fixture(t, { withCards = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-discovery-run-')), store = new Store(directory), agents = new AgentModule(store);
  const user = store.createUser('discovery@example.invalid', 'synthetic-password').id;
  const session = store.issueSession(user), sessionHash = sha(session.token);
  const cards = new CardToolRoutes({ store, agents }), history = new ConversationTools(store, agents);
  if (withCards) cards.save(user, 'tormie', { expected_generation: 0, enabled: true, tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true }, randomUUID());
  const manifest = {
    user_id: user, agent_id: 'tormie', revision: 1, setup_revision: 0, mode: 'custom', skills: [], links: [], unavailable: [],
    connections: [
      { id: row.id, name: row.name, kind: 'mcp', location: 'account', generation: row.generation, status: 'connected', auth_type: 'none', autoApprovedTools: [], grantRevision: 1,
        tools: remoteTools.map(tool => ({ ...tool, schemaHash: identity(tool.name).schema_hash, requiresConfirmation: false })) },
      { id: 'tormie-cards', name: 'Tormie notes', kind: 'cards', location: 'account', generation: cards.snapshot(user, 'tormie').generation, status: 'connected', autoApprovedTools: [], scope: { kind: 'library' }, allowCollectionSave: true,
        tools: cardToolDefinitions.map(definition => ({ ...definition, schemaHash: sha(JSON.stringify(definition.inputSchema)), requiresConfirmation: definition.name === 'tormie_collection_save' })) },
      { id: 'account-conversations', name: 'Account conversations', kind: 'conversations', location: 'account', generation: 0, status: 'connected', autoApprovedTools: [], tools: [] },
    ],
  };
  const invocations = [], bodies = [];
  const connections = {
    searchTools: async (_user, _agent, query, limit) => selectTools([row], query, limit),
    toolPolicy: (_user, _agent, _connectionID, name) => ({ enabled: true, auto_approved: false, generation: row.generation, schema_hash: identity(name).schema_hash }),
    invokeTool: async input => { invocations.push(input); return { content: [{ type: 'text', text: 'Synthetic connected result.' }] }; },
  };
  const fetchImpl = async (_url, options) => { bodies.push(JSON.parse(options.body)); return response({ content: 'Synthetic reply.' }); };
  const config = { ai: { enabled: true, base_url: 'https://provider.invalid', key: 'synthetic', model: 'synthetic', concurrency: 1, timeout_ms: 5000, input_budget: 24000 } };
  const capabilities = { resolve: () => manifest, assertCurrent: () => manifest };
  const service = new RunService({ store, config, connections, fetchImpl, cardTools: cards, conversationTools: history, capabilities });
  t.after(async () => { await service.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  const start = text => {
    const message = store.createMessage(user, { text }, randomUUID());
    const run = service.insert(user, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sessionHash });
    service.start();
    return run;
  };
  const loaded = run => JSON.parse(service.owned(user, run.id).input).tool_state?.tools?.map(tool => tool.name) || [];
  return { service, user, sessionHash, bodies, invocations, start, loaded };
}

test('a Chinese search_tools request loads the connected tool, waits for approval and then runs it', async t => {
  const f = fixture(t);
  f.service.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); f.bodies.push(body);
    const turns = body.messages.filter(x => x.role === 'tool');
    if (!turns.length) return response(call('search_tools', { query: '搜索页面' }));
    if (turns.length === 1) {
      const loaded = body.tools.map(tool => tool.function.name).filter(name => name !== 'search_tools');
      assert.equal(loaded[0], identity('search_pages').function_name);
      return response(call(loaded[0], { query: 'synthetic' }, 'connected-call-1'));
    }
    return response({ content: 'The synthetic connected search finished.' });
  };
  const run = f.start('synthetic');
  const waiting = await until(() => { const r = f.service.get(f.user, run.id); if (r.status === 'failed') throw Error(JSON.stringify(r.error)); return r.status === 'awaiting_approval' && r; });
  assert.equal(f.invocations.length, 0);
  const request = waiting.tool_requests[0];
  assert.equal(request.connection_id, row.id);
  assert.equal(request.tool, 'search_pages');
  assert.deepEqual(request.arguments, { query: 'synthetic' });
  assert.equal(f.bodies[0].tools.map(tool => tool.function.name).join(), 'search_tools');

  f.service.decideTool(f.user, run.id, request.id, true, 'approve-connected-call', f.sessionHash);
  const done = await until(() => { const r = f.service.get(f.user, run.id); return r.status === 'complete' && r; });
  assert.equal(f.invocations.length, 1);
  assert.equal(f.invocations[0].name, 'search_pages');
  assert.equal(done.tool_requests[0].status, 'complete');
  assert.match(done.partial_text, /synthetic connected search finished/);
});

test('a request that names a connected service keeps its tools beside the note tools', async t => {
  const f = fixture(t, { withCards: true });
  f.service.fetch = async (_url, options) => {
    const body = JSON.parse(options.body); f.bodies.push(body);
    const turns = body.messages.filter(x => x.role === 'tool');
    return response(turns.length ? { content: 'Synthetic reply.' } : call('search_tools', { query: '在 Notion 里搜索笔记' }));
  };
  const run = f.start('synthetic');
  const done = await until(() => { const r = f.service.get(f.user, run.id); if (r.status === 'failed') throw Error(JSON.stringify(r.error)); return r.status === 'complete' && r; });
  assert.equal(done.status, 'complete');
  const discovery = JSON.parse(f.bodies[1].messages.findLast(message => message.role === 'tool').content);
  const names = discovery.tools.map(tool => tool.name);
  assert.equal(names.length, 5);
  assert.ok(names.includes(identity('search_pages').function_name), JSON.stringify(names));
  assert.ok(names.includes(identity('create_page').function_name), JSON.stringify(names));
  assert.ok(names.some(name => name.startsWith('tormie_notes_')), JSON.stringify(names));
  assert.deepEqual(f.loaded(run).sort(), ['create_page', 'search_pages', 'tormie_notes_on_date', 'tormie_notes_read', 'tormie_notes_search', 'tormie_notes_stats'].sort());
  assert.equal(f.invocations.length, 0);
});
