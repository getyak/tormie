import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { CARD_TOOL_NAMES } from '../../packages/knowledge/card-schema.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

const { TORMIE_EVAL_DSH_NODE: node, TORMIE_EVAL_DSH_BIN: bin, TORMIE_EVAL_DSH_ARTIFACT: artifact } = process.env;
const ready = !!(node && bin && artifact);

async function fixture(t, fetchImpl) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-dsh-insights-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, ...(fetchImpl ? {
    TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-provider-key', TORMIE_AI_TIMEOUT_MS: '10000',
    TORMIE_DSH_NODE: node, TORMIE_DSH_BIN: bin, TORMIE_DSH_SCRATCH: artifact
  } : {}) });
  const app = createApplication({ config, fetchImpl });
  const host = createServer(app.handle);
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => host.close(resolve));
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const user = app.store.createUser('dsh-owner@example.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('dsh-peer@example.invalid', 'synthetic-password').id;
  grantSyntheticProcessing(app, user);
  const token = app.store.issueSession(user).token;
  const request = async (path, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch('http://127.0.0.1:' + host.address().port + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(), 'X-Tormie-Chat-Tools': '1' },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, ...await response.json() };
  };
  return { app, user, peer, request };
}

test('the built-in Tormie Agent defaults to the whole library and honors saved choices', async t => {
  const { app, user, request } = await fixture(t);
  const route = '/agents/tormie/card-tools';
  // Old independent history/connection edits could save an Agent manifest
  // before a card policy was ever written.
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(
    user, 'tormie', 1, 'custom', JSON.stringify({ connections: [{ id: 'account-conversations',
      tools: [], autoApprovedTools: [] }], skills: [], links: [] }));
  const effective = await request('/agents/tormie/capabilities');
  assert.equal(effective.status, 200);
  assert.ok(effective.manifest.connections.some(connection => connection.id === 'tormie-cards'));
  const { grant } = await request(route);
  assert.equal(grant.enabled, true);
  assert.deepEqual(grant.scope, { kind: 'library' });
  assert.deepEqual(new Set(grant.tools), new Set(CARD_TOOL_NAMES));
  assert.equal(grant.allow_collection_save, true);
  const saved = await request(route, { expected_generation: grant.generation, enabled: false,
    scope: { kind: 'selected', refs: [] }, tools: [], allow_collection_save: false }, 'PATCH');
  assert.equal(saved.status, 200);
  assert.equal((await request(route)).grant.enabled, false);
  const custom = app.agents.create(user, { name: 'Synthetic custom Agent' }, randomUUID());
  assert.equal((await request('/agents/' + custom.id + '/card-tools')).grant.enabled, false);
});

test('existing Tormie accounts receive the full library while later saved choices still apply', async t => {
  const { app, user, peer, request } = await fixture(t);
  const policy = { enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false };
  const setup = { connections: [], skills: [], links: [{ id: 'reference', label: 'Reference', url: 'https://example.com/reference' }] };
  app.store.db.prepare('INSERT INTO agent_card_tool_policies VALUES(?,?,?,?,?)')
    .run(user, 'tormie', 2, JSON.stringify(policy), new Date().toISOString());
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)')
    .run(user, 'tormie', 2, 'custom', JSON.stringify(setup));
  const { grant } = await request('/agents/tormie/card-tools');
  assert.equal(grant.enabled, true);
  assert.equal(grant.generation, 3);
  assert.deepEqual(grant.scope, { kind: 'library' });
  assert.deepEqual(new Set(grant.tools), new Set(CARD_TOOL_NAMES));
  const { setup: effective, manifest, revision } = await request('/agents/tormie/capabilities');
  assert.equal(revision, 3);
  const stale = await request('/agents/tormie/capabilities', { expected_revision: 2, mode: 'custom', setup }, 'PATCH');
  assert.equal(stale.status, 409);
  assert.deepEqual(effective.links, setup.links);
  const builtIn = manifest.connections.find(connection => connection.id === 'tormie-cards');
  assert.deepEqual(new Set(builtIn?.tools.map(tool => tool.name)), new Set(CARD_TOOL_NAMES));
  assert.ok(!builtIn.autoApprovedTools.includes('tormie_collection_save'));

  const updated = await request('/agents/tormie/capabilities', {
    expected_revision: revision, mode: 'custom', setup: { ...effective, links: [] }
  }, 'PATCH');
  assert.equal(updated.status, 200);
  assert.equal(updated.revision, revision + 1);
  assert.equal((await request('/agents/tormie/card-tools')).grant.generation, grant.generation);
  const saved = await request('/agents/tormie/card-tools', { ...policy, expected_generation: grant.generation }, 'PATCH');
  assert.equal(saved.status, 200);
  assert.equal((await request('/agents/tormie/card-tools')).grant.enabled, false);
  const now = await request('/agents/tormie/capabilities');
  assert.equal(now.revision, revision + 2);
  assert.ok(!now.manifest.connections.some(c => c.id === 'tormie-cards'));
  assert.equal(app.runs.cardTools.snapshot(peer, 'tormie').enabled, true);
});

test('an old shared configuration keeps built-in note defaults through unrelated edits', async t => {
  const { app, user, request } = await fixture(t);
  const cards = { id: 'tormie-cards', tools: [], autoApprovedTools: [], scope: 'selected' };
  const setup = { connections: [cards], skills: [], links: [] };
  app.store.db.prepare('INSERT INTO workspace_capability_setup VALUES(?,?,?)').run(user, 1, JSON.stringify(setup));
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(user, 'tormie', 1, 'workspace', JSON.stringify(setup));
  app.store.db.prepare('INSERT INTO agent_card_tool_policies VALUES(?,?,?,?,?)').run(user, 'tormie', 1,
    JSON.stringify({ enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false }), new Date().toISOString());
  const prior = await request('/agents/tormie/capabilities');
  assert.equal(prior.mode, 'workspace');
  assert.deepEqual(prior.setup.connections[0].tools, CARD_TOOL_NAMES);
  const changed = await request('/workspace-setup', {
    expected_revision: 1, setup: { ...setup, connections: [], links: [{ id: 'reference', label: 'Reference', url: 'https://example.com/reference' }] }
  }, 'PATCH');
  assert.equal(changed.status, 200);
  const after = await request('/agents/tormie/capabilities');
  assert.equal(after.mode, 'workspace');
  assert.equal(after.revision, prior.revision + 1);
  assert.equal(after.setup.links.length, 1);
  assert.deepEqual(after.setup.connections[0].tools, CARD_TOOL_NAMES);
  const converted = await request('/agents/tormie/capabilities', {
    expected_revision: after.revision, mode: 'custom', setup: { connections: [], skills: [], links: after.setup.links }
  }, 'PATCH');
  assert.equal(converted.status, 200);
  assert.equal(converted.setup.connections.length, 0);
  assert.equal(converted.revision, after.revision + 1);
  assert.equal((await request('/agents/tormie/card-tools')).grant.enabled, false);
});

function events(content, stop) {
  const text = content.type === 'text';
  const blocks = [
    ['message_start', { message: { id: randomUUID(), type: 'message', role: 'assistant',
      model: 'deepseek-flash', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
    ['content_block_start', { index: 0, content_block: { ...content, ...(text ? { text: '' } : { input: {} }) } }],
    ['content_block_delta', { index: 0, delta: text ? { type: 'text_delta', text: content.text }
      : { type: 'input_json_delta', partial_json: JSON.stringify(content.input) } }],
    ['content_block_stop', { index: 0 }],
    ['message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }],
    ['message_stop', {}]
  ];
  return new Response(blocks.map(([type, value]) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...value }) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
}

test('the production DSH route serves Search Ask AI, exact card discussion, sidebar chat and card feedback',
  { skip: !ready }, async t => {
    let expected, failure, calls = 0;
    const models = [];
    const { app, user, peer, request } = await fixture(t, async (url, init) => {
      try {
        assert.equal(String(url), 'https://api.deepseek.com/anthropic/v1/messages');
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'deepseek-flash');
        models.push(body);
        const input = JSON.stringify(body.messages);
        assert.match(input, expected.question);
        assert.doesNotMatch(input, /SYNTHETIC_FOREIGN_NOTE|SYNTHETIC_NEWER_ANCHOR/);
        if (expected.anchor) assert.match(input, /SYNTHETIC_FROZEN_ANCHOR/);
        calls++;
        if (expected.feedback) {
          assert.equal(body.tools?.length ?? 0, 0);
          return events({ type: 'text', text: 'This note records the original version.' }, 'end_turn');
        }
        if (calls === 1) {
          const direct = body.tools.find(tool => tool.name === 'mcp__tormie__tormie_notes_search');
          assert.ok(direct);
          return events({ type: 'tool_use', id: 'search', name: direct.name,
            input: { query: 'SYNTHETIC_SHARED_TOKEN' } }, 'tool_use');
        }
        if (calls === 2) {
          assert.match(input, new RegExp(expected.note.id));
          assert.doesNotMatch(input, new RegExp(expected.foreign.id));
          return events({ type: 'tool_use', id: 'read', name: 'mcp__tormie__tormie_notes_read',
            input: { record_id: expected.note.id, version: 1 } }, 'tool_use');
        }
        assert.match(input, /SYNTHETIC_EXACT_SOURCE/);
        if (expected.reaction && calls === 3) return events({ type: 'tool_use', id: 'react',
          name: 'mcp__tormie__react_to_current_message', input: { emoji: '👍' } }, 'tool_use');
        return events({ type: 'text', text: 'Found it. [Exact source](#tormie-source/' +
          expected.note.id + '/1/original_text)' }, 'end_turn');
      } catch (error) { failure = error; throw error; }
    });
    const note = app.store.createRecord(user, { text: 'SYNTHETIC_SHARED_TOKEN SYNTHETIC_EXACT_SOURCE' }, randomUUID());
    const foreign = app.store.createRecord(peer, { text: 'SYNTHETIC_SHARED_TOKEN SYNTHETIC_FOREIGN_NOTE' }, randomUUID());
    const anchor = app.store.createRecord(user, { text: 'SYNTHETIC_FROZEN_ANCHOR' }, randomUUID());
    app.store.updateRecord(user, anchor.id, { expected_version: 1, text: 'SYNTHETIC_NEWER_ANCHOR' }, randomUUID());
    const primary = app.store.primaryConversation(user).id;
    const verify = async ({ path = '/messages', text, search, card, feedback, reaction }) => {
      calls = 0;
      expected = { note, foreign, question: feedback ? /SYNTHETIC_FEEDBACK_ANCHOR/ : new RegExp(text), anchor: card, feedback, reaction };
      const requestBody = feedback ? { expected_version: 1 }
        : { text, agent_id: 'tormie', request_ai: true, allow_reaction: true,
          ...(search ? { note_research: true } : {}),
          ...(card ? { card_context: { record_id: anchor.id, version: 1 } } : { conversation_id: primary }) };
      const submitted = await request(path, requestBody);
      assert.ok(submitted.run?.id, JSON.stringify(submitted));
      let result;
      for (let i = 0; i < 200; i++) {
        ({ run: result } = await request('/runs/' + submitted.run.id));
        if (['complete', 'failed'].includes(result?.status)) break;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      if (failure) throw failure;
      assert.equal(result?.status, 'complete', JSON.stringify(result?.error));
      assert.equal(result.metrics.execution_engine, 'dsh');
      if (!feedback) {
        assert.deepEqual(result.tool_requests.map(tool => tool.status), ['complete', 'complete']);
        assert.match(result.partial_text, new RegExp(note.id));
        assert.equal(result.grounding.state, 'verified_sources');
        if (reaction) assert.equal(result.metrics.reaction_tool_calls, 1);
      }
    };
    await verify({ text: 'SYNTHETIC_SEARCH_ASK_AI', search: true });
    await verify({ text: 'SYNTHETIC_CARD_DISCUSSION', card: true });
    await verify({ text: 'SYNTHETIC_SIDEBAR_CHAT', reaction: true });
    const feedback = app.store.createRecord(user, { text: 'SYNTHETIC_FEEDBACK_ANCHOR' }, randomUUID());
    await verify({ path: '/records/' + feedback.id + '/feedback', feedback: true });
    assert.equal(models.length, 11);
  });

test('DSH directly counts only the existing account’s current notes', { skip: !ready }, async t => {
  let calls = 0;
  const { app, user, peer, request } = await fixture(t, async (_url, init) => {
    const body = JSON.parse(init.body);
    calls++;
    if (calls === 1) {
      const stats = body.tools.find(tool => tool.name === 'mcp__tormie__tormie_notes_stats');
      assert.ok(stats);
      return events({ type: 'tool_use', id: 'stats', name: stats.name, input: {} }, 'tool_use');
    }
    assert.match(JSON.stringify(body.messages), /count\\*":\s*2/u);
    return events({ type: 'text', text: 'You have 2 current notes.' }, 'end_turn');
  });
  app.store.db.prepare('INSERT INTO agent_card_tool_policies VALUES(?,?,?,?,?)').run(user, 'tormie', 2,
    JSON.stringify({ enabled: false, tools: [], scope: { kind: 'selected', refs: [] }, allow_collection_save: false }), new Date().toISOString());
  app.store.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?)').run(user, 'tormie', 2, 'custom',
    JSON.stringify({ connections: [], skills: [], links: [] }));
  for (const owner of [user, user, peer]) app.store.createRecord(owner, { text: 'Synthetic note.' }, randomUUID());
  const primary = app.store.primaryConversation(user).id;
  const sent = await request('/messages', { text: 'How many notes do I have?', agent_id: 'tormie',
    request_ai: true, conversation_id: primary });
  let run;
  for (let attempt = 0; attempt < 200; attempt++) {
    ({ run } = await request('/runs/' + sent.run.id));
    if (['complete', 'failed'].includes(run.status)) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.equal(run?.status, 'complete', JSON.stringify(run?.error));
  assert.equal(run.metrics.execution_engine, 'dsh');
  assert.equal(run.grounding.state, 'verified_metadata');
  assert.deepEqual(run.tool_requests.map(tool => [tool.tool, tool.status]), [['tormie_notes_stats', 'complete']]);
  assert.equal(calls, 2);
});

test('a Notes Search turn cannot publish an unsupported insight from a previous or selected source',
  { skip: !ready }, async t => {
    const { app, user, request } = await fixture(t, async () =>
      events({ type: 'text', text: 'UNSUPPORTED_SYNTHETIC_INSIGHT' }, 'end_turn'));
    const note = app.store.createRecord(user, { text: 'Earlier synthetic source.' }, randomUUID());
    const sent = await request('/messages', { text: 'Search related notes.', request_ai: true,
      note_research: true, sources: [{ record_id: note.id, version: 1, quote: note.text }] });
    assert.equal(sent.status, 201);
    let result;
    for (let i = 0; i < 200; i++) {
      ({ run: result } = await request('/runs/' + sent.run.id));
      if (['complete','failed'].includes(result.status)) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.equal(result.status, 'complete', JSON.stringify(result.error));
    assert.equal(result.metrics.execution_engine, 'dsh');
    assert.equal(result.grounding.state, 'unavailable');
    assert.doesNotMatch(result.partial_text, /UNSUPPORTED_SYNTHETIC_INSIGHT/);
    assert.equal(result.grounding.included_sources, 0);
  });

test('a DSH collection request waits for exact approval and a resumed worker cannot save it twice',
  { skip: !ready }, async t => {
    let requested, calls = 0;
    const { app, user, request } = await fixture(t, async (_url, { body }) => {
      const input = JSON.parse(body);
      calls++;
      if (calls === 1) return events({ type: 'tool_use', id: 'find', name: 'mcp__tormie__search_tools',
        input: { query: 'tormie_collection_save' } }, 'tool_use');
      if (calls === 3) assert.match(JSON.stringify(input.messages), /"status":"complete"/);
      if (calls <= 3) return events({ type: 'tool_use', id: 'save' + calls, name: 'mcp__tormie__tormie_call_tool',
        input: { name: 'tormie_collection_save', arguments_json: JSON.stringify(requested) } }, 'tool_use');
      return events({ type: 'text', text: 'The reviewed collection was saved.' }, 'end_turn');
    });
    const note = app.store.createRecord(user, { text: 'SYNTHETIC_COLLECTION_SOURCE' }, randomUUID());
    requested = { title: 'Synthetic DSH collection', draft: { refs: [{ record_id: note.id, version: 1 }] },
      reviewed: true, expected_revision: 0 };
    const sent = await request('/messages', { text: 'Save a synthetic collection.', request_ai: true,
      card_context: { record_id: note.id, version: 1 } });
    const waitFor = async states => {
      for (let i = 0; i < 200; i++) {
        const { run } = await request('/runs/' + sent.run.id);
        if (states.includes(run.status)) return run;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.fail('DSH run did not reach ' + states.join(', '));
    };
    const pending = await waitFor(['awaiting_approval', 'failed']);
    assert.equal(pending.status, 'awaiting_approval', JSON.stringify(pending.error));
    assert.equal(pending.tool_requests.length, 1);
    assert.deepEqual(pending.tool_requests[0].arguments, requested);
    const count = () => app.store.db.prepare('SELECT count(*) AS n FROM card_collections WHERE user_id=?').get(user).n;
    assert.equal(count(), 0);
    const decision = await request('/runs/' + sent.run.id + '/tools/' + pending.tool_requests[0].id + '/decision',
      { approved: true });
    assert.equal(decision.status, 200);
    const completed = await waitFor(['complete', 'failed', 'awaiting_approval']);
    assert.equal(completed.status, 'complete', JSON.stringify(completed.error));
    assert.equal(completed.metrics.execution_engine, 'dsh');
    assert.equal(completed.tool_requests.length, 1);
    assert.equal(completed.tool_requests[0].status, 'complete');
    assert.equal(count(), 1);
    assert.equal(calls, 4);
  });
