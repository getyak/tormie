import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { RunService } from '../../server/runs.mjs';
import { RunTools, publicToolRequests } from '../../server/run-tools.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-cursor-recovery-'));
  const store = new Store(directory), agents = new AgentModule(store), cards = new CardToolRoutes({ store, agents });
  const user = store.createUser('synthetic-cursor-recovery@example.invalid', 'synthetic-password');
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, agents, cards, user };
}
function grant(f, extra = {}) {
  return f.cards.save(f.user.id, 'tormie', {
    expected_generation: f.cards.snapshot(f.user.id).generation,
    enabled: true,
    tools: ['tormie_notes_search', 'tormie_notes_read', 'tormie_notes_on_date', 'tormie_notes_list'],
    scope: { kind: 'library' },
    ...extra
  }, randomUUID());
}
function runtimeFor(f) {
  const session = f.store.issueSession(f.user.id);
  const service = new RunService({
    store: f.store, agents: f.agents, connections: { searchTools: async () => [] }, cardTools: f.cards,
    config: { ai: { enabled: false, input_budget: 96000 } }
  });
  const message = f.store.createMessage(f.user.id, { text: 'Synthetic cursor recovery.' }, 'cursor-' + randomUUID());
  const run = service.insert(f.user.id, { kind: 'conversation', message_id: message.id, tools_authorized: true, tool_session_hash: sha(session.token) });
  f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run('cursor-lease-' + randomUUID(), run.id);
  const row = service.owned(f.user.id, run.id), runtime = new RunTools(service, row, JSON.parse(row.input));
  runtime.checkBudget({ messages: [{ role: 'user', content: 'Synthetic cursor recovery.' }] });
  const call = (name, args) => [{ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  const signal = new AbortController().signal;
  return { runtime, call, signal };
}
async function discover(runtime, call, signal) {
  await runtime.accept(call('search_tools', { query: 'notes on date' }), '', signal);
  assert.ok(runtime.definitions().some(tool => tool.function.name === 'tormie_notes_on_date'));
}
function seedDateNotes(f, count = 12) {
  const ids = [];
  for (let i = 1; i <= count; i++) {
    const hour = String(i).padStart(2, '0');
    const record = f.store.createRecord(f.user.id, {
      text: 'Synthetic Christmas Eve note ' + i,
      captured_at: '2025-12-24T' + hour + ':00:00.000Z'
    }, 'date-note-' + i);
    ids.push(record.id);
  }
  f.store.createRecord(f.user.id, { text: 'Synthetic Christmas Day note', captured_at: '2025-12-25T01:00:00.000Z' }, 'date-note-25');
  return ids;
}

test('date paging uses short handles, supports next and never exposes raw cursors to the model', async t => {
  const f = fixture(t);
  const ids = seedDateNotes(f);
  grant(f);
  const { runtime, call, signal } = runtimeFor(f);
  await discover(runtime, call, signal);
  const query = { date: '2025-12-24', timezone: 'UTC', limit: 10 };
  await runtime.accept(call('tormie_notes_on_date', query), '', signal);
  const first = runtime.state.requests[0];
  assert.equal(first.status, 'complete');
  assert.ok(first.result.items.length > 0);
  assert.equal(first.result.next_cursor, 'page_1');
  assert.equal(first.arguments.cursor, undefined, 'the ledger keeps what the model sent');
  const raw = runtime.state.card_cursors.handles.page_1;
  assert.ok(raw.length > 200);
  assert.equal(JSON.stringify(runtime.state.turns).includes(raw), false);
  const seen = new Set(first.result.items.map(item => item.ref.record_id));
  let cursor = first.result.next_cursor;
  for (let pages = 0; cursor && pages < 10; pages++) {
    const args = { date: '2025-12-24', timezone: 'UTC', limit: 20, cursor: 'next' };
    await runtime.accept(call('tormie_notes_on_date', args), '', signal);
    const request = runtime.state.requests.at(-1);
    assert.equal(request.status, 'complete');
    assert.equal(request.arguments.cursor, 'next');
    for (const item of request.result.items) seen.add(item.ref.record_id);
    cursor = request.result.next_cursor;
  }
  assert.equal(cursor, null);
  assert.deepEqual([...seen].sort(), [...ids].sort());
  const exposed = JSON.stringify(publicToolRequests(runtime.input));
  for (const value of Object.values(runtime.state.card_cursors.handles)) {
    assert.equal(exposed.includes(value), false, 'public tool requests and results never carry a raw cursor');
    assert.equal(JSON.stringify(runtime.state.turns).includes(value), false, 'model-visible turns never carry a raw cursor');
  }
});

test('a search page keeps its own sort when omitted without weakening cursor validation', async t => {
  const f = fixture(t);
  const ids = seedDateNotes(f, 4);
  grant(f);
  const { runtime, call, signal } = runtimeFor(f);
  await discover(runtime, call, signal);
  const search = async args => {
    await runtime.accept(call('tormie_notes_search', args), '', signal);
    return runtime.state.requests.at(-1);
  };
  const filters = { captured_at: { gte: '2025-12-24T00:00:00.000Z', lt: '2025-12-25T00:00:00.000Z' } };
  const first = await search({ filters, sort: 'captured_asc', limit: 1 });
  assert.equal(first.result.items[0].ref.record_id, ids[0]);
  const cursor = first.result.next_cursor;
  await search({ filters, sort: 'captured_desc', limit: 1 });
  const second = await search({ filters, cursor, limit: 1 });
  assert.equal(second.status, 'complete');
  assert.equal(second.result.query_info.sort, 'captured_asc');
  assert.equal(second.result.items[0].ref.record_id, ids[1]);
  assert.deepEqual(second.arguments, { filters, cursor, limit: 1 });
  const last = await search({ filters, cursor: second.result.next_cursor, limit: 2 });
  assert.deepEqual(last.result.items.map(item => item.ref.record_id), ids.slice(2));
  assert.equal(last.result.next_cursor, null);
  for (const changed of [{ filters, sort: 'captured_desc' }, {}, { filters, query: 'Christmas' }]) {
    const failed = await search({ ...changed, cursor, limit: 1 });
    assert.equal(failed.result.error.code, 'invalid_card_cursor');
  }
  f.store.createRecord(f.user.id, { text: 'Synthetic new revision.' }, 'changed-library');
  const stale = await search({ filters, cursor, limit: 1 });
  assert.equal(stale.result.error.code, 'invalid_card_cursor');
});

test('a corrupted real cursor returns corrective guidance and repeated identical calls are called out', async t => {
  const f = fixture(t);
  seedDateNotes(f, 4);
  grant(f);
  const { runtime, call, signal } = runtimeFor(f);
  await discover(runtime, call, signal);
  const query = { date: '2025-12-24', timezone: 'UTC', limit: 1 };
  await runtime.accept(call('tormie_notes_on_date', query), '', signal);
  const first = runtime.state.requests[0];
  assert.equal(first.status, 'complete');
  const raw = runtime.state.card_cursors.handles.page_1;
  const state = JSON.parse(Buffer.from(raw, 'base64url').toString());
  const corrupted = Buffer.from(JSON.stringify({ ...state, i: state.i.slice(0, 4) + state.i.slice(5) })).toString('base64url');
  await runtime.accept(call('tormie_notes_on_date', { ...query, cursor: corrupted }), '', signal);
  const failed = runtime.state.requests[1];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result.error.code, 'invalid_card_cursor');
  assert.match(failed.result.error.message, /cursor does not match/);
  assert.doesNotMatch(failed.result.error.message, /access limits/);
  assert.equal(failed.result.error.retryable, true);
  assert.match(failed.result.error.hint, /omit cursor/i);
  assert.equal(failed.result.error.repeated_failures, undefined);
  assert.match(runtime.state.turns.at(-1).content, /omit cursor/i);
  await runtime.accept(call('tormie_notes_on_date', { ...query, cursor: corrupted }), '', signal);
  const repeated = runtime.state.requests[2];
  assert.equal(repeated.status, 'failed');
  assert.equal(repeated.result.error.repeated_failures, 2);
  assert.match(repeated.result.error.hint, /already failed 2 times/);
  await runtime.accept(call('tormie_notes_on_date', query), '', signal);
  const restarted = runtime.state.requests[3];
  assert.equal(restarted.status, 'complete');
  assert.equal(restarted.result.next_cursor, 'page_1');
});

test('unknown handles and a next cursor without a prior page fail with restart guidance', async t => {
  const f = fixture(t);
  seedDateNotes(f, 4);
  grant(f);
  const { runtime, call, signal } = runtimeFor(f);
  await discover(runtime, call, signal);
  await runtime.accept(call('tormie_notes_on_date', { date: '2025-12-24', timezone: 'UTC', limit: 1, cursor: 'next' }), '', signal);
  const first = runtime.state.requests[0];
  assert.equal(first.status, 'failed');
  assert.equal(first.result.error.code, 'invalid_card_cursor');
  assert.match(first.result.error.hint, /omit cursor/i);
  await runtime.accept(call('tormie_notes_on_date', { date: '2025-12-24', timezone: 'UTC', limit: 1 }), '', signal);
  const page = runtime.state.requests[1];
  assert.equal(page.status, 'complete');
  assert.equal(page.result.next_cursor, 'page_1');
  await runtime.accept(call('tormie_notes_on_date', { date: '2025-12-24', timezone: 'UTC', limit: 1, cursor: 'page_9' }), '', signal);
  const typo = runtime.state.requests[2];
  assert.equal(typo.status, 'failed');
  assert.equal(typo.result.error.code, 'invalid_card_cursor');
  assert.match(typo.result.error.hint, /omit cursor/i);
});

test('card budget failures name the size problem instead of access limits', async t => {
  const f = fixture(t);
  f.store.createRecord(f.user.id, { text: 'Synthetic budget target note. ' + 'Long evidence sentence. '.repeat(40) }, 'budget-note');
  grant(f);
  const { runtime, call, signal } = runtimeFor(f);
  await discover(runtime, call, signal);
  // An ordinary hosted search reserves space for a card. An expanded note
  // edit instead has to fit the result alongside the complete note.
  runtime.context.expanded_note_edit = true;
  const used = runtime.service.inputBudget(runtime.input) - runtime.remainingInputBytes;
  runtime.service.config.ai.input_budget = used + 1800;
  const calls = call('tormie_notes_search', { query: 'Synthetic budget target', mode: 'literal', limit: 10 });
  const budget = runtime.noteResultBudget(calls, '');
  assert.ok(budget >= 512 && budget < 800, 'small but admissible result budget: ' + budget);
  await runtime.accept(calls, '', signal);
  const failed = runtime.state.requests.at(-1);
  assert.equal(failed.result_budget, budget);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result.error.code, 'card_budget_too_small');
  assert.match(failed.result.error.message, /result size budget/);
  assert.doesNotMatch(failed.result.error.message, /access limits/);
  assert.equal(failed.result.error.retryable, true);
  assert.match(failed.result.error.hint, /smaller limit|Reduce/);
});
