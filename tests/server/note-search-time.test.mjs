import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools, resolveRelativeRange } from '../../server/card-tools.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-search-time-'));
  const store = new Store(directory);
  const user = store.createUser('time-search@example.invalid', 'synthetic-password');
  const tools = new CardTools(store);
  let sequence = 0;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, user, tools,
    add: (text, extra = {}) => store.createRecord(user.id, { text, ...extra }, 'time-' + (++sequence)),
    run: (name, args = {}, options = {}) => tools.execute(user.id, name, args, { scope: { kind: 'library' }, ...options }) };
}

test('list keyword search resolves relative time clues, capture scope and literal boundaries', t => {
  const f = fixture(t);
  const fixedNow = Date.parse('2026-12-31T12:00:00Z');
  const recentBudget = f.add('整理周末预算表。', { captured_at: '2026-12-24T10:00:00Z' });
  const oldBudget = f.add('整理周末预算表。', { captured_at: '2026-12-10T10:00:00Z' });
  const recentSea = f.add('海边散步，风很大。', { captured_at: '2026-12-25T10:00:00Z' });
  const oldSea = f.add('海边散步，风很大。', { captured_at: '2026-11-20T10:00:00Z' });
  const yesterday = f.add('昨天去了图书馆。', { captured_at: '2026-12-30T10:00:00Z' });

  const concept = f.store.listRecords(f.user.id, { q: '上周 budgeting', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(concept.records.map(record => record.id), [recentBudget.id]);
  assert.deepEqual(concept.capture_scope, { from: '2026-12-21T00:00:00.000Z', before: '2026-12-28T00:00:00.000Z' });
  assert.equal(concept.total, 1);

  const allWeek = f.store.listRecords(f.user.id, { q: '上周', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(allWeek.records.map(record => record.id).sort(), [recentBudget.id, recentSea.id].sort());
  const firstPage = f.store.listRecords(f.user.id, { q: '上周', match: 'keywords', timezone: 'UTC', limit: 1 }, { now: fixedNow });
  assert.equal(firstPage.records.length, 1);
  assert.equal(firstPage.total, 2);
  assert.ok(firstPage.next_cursor);
  const secondPage = f.store.listRecords(f.user.id, { q: '上周', match: 'keywords', timezone: 'UTC', limit: 1, cursor: firstPage.next_cursor }, { now: fixedNow });
  assert.equal(secondPage.records.length, 1);
  assert.notEqual(secondPage.records[0].id, firstPage.records[0].id);

  const explicitRange = f.store.listRecords(f.user.id, {
    q: '上周 海边', match: 'keywords', captured_from: '2026-11-01T00:00:00Z', captured_before: '2027-01-01T00:00:00Z',
  }, { now: fixedNow });
  assert.deepEqual(explicitRange.records, []);

  const literal = f.store.listRecords(f.user.id, { q: '上周', match: 'literal' }, { now: fixedNow });
  assert.deepEqual(literal.records, []);
  const literalSea = f.store.listRecords(f.user.id, { q: '昨天', match: 'literal' }, { now: fixedNow });
  assert.deepEqual(literalSea.records.map(record => record.id), [yesterday.id]);

  const explicitYmd = f.store.listRecords(f.user.id, { q: '昨天', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(explicitYmd.records.map(record => record.id), [yesterday.id]);

  assert.throws(() => f.store.listRecords(f.user.id, { q: '上周', match: 'keywords', timezone: 'Mars/Olympus' }, { now: fixedNow }),
    error => error.status === 400 && error.code === 'invalid_record_timezone');
});

test('list keyword search falls back to explicit date text when no notes were captured that day', t => {
  const f = fixture(t);
  const fixedNow = Date.parse('2026-12-31T12:00:00Z');
  const planned = f.add('计划在 2026-11-11 露营。', { captured_at: '2026-12-31T10:00:00Z' });
  const other = f.add('计划在 2026-11-11 聚餐。', { captured_at: '2026-12-31T10:00:00Z' });
  const captured = f.add('当天写的露营记录。', { captured_at: '2026-11-10T10:00:00Z' });
  const primary = f.store.listRecords(f.user.id, { q: '2026-11-10 露营', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(primary.records.map(record => record.id), [captured.id]);
  assert.equal(primary.time_clue_fallback, undefined);
  const fallback = f.store.listRecords(f.user.id, { q: '2026-11-11 露营', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(fallback.records.map(record => record.id), [planned.id]);
  assert.equal(fallback.time_clue_fallback, 'content_date');
  assert.equal(fallback.records.some(record => record.id === other.id), false);
  assert.equal(fallback.capture_scope, undefined);
  const empty = f.store.listRecords(f.user.id, { q: '2026-11-11 滑雪', match: 'keywords', timezone: 'UTC' }, { now: fixedNow });
  assert.deepEqual(empty.records, []);
  assert.equal(empty.time_clue_fallback, undefined);
});

test('CardTools auto and hybrid search combine relative time clues with content and concept fallback', t => {
  const f = fixture(t);
  const now = Date.now();
  const recentAt = new Date(now - 3600_000).toISOString();
  const oldAt = new Date(now - 12 * 86400000).toISOString();
  const recentSea = f.add('海边散步，风很大。', { captured_at: recentAt });
  const oldSea = f.add('海边散步，风很大。', { captured_at: oldAt });
  const recentBudget = f.add('整理预算表。', { captured_at: new Date(now - 1800_000).toISOString() });
  const oldBudget = f.add('整理预算表。', { captured_at: oldAt });

  const sea = f.run('tormie_notes_search', { query: '最近7天 海边', mode: 'auto', filters: { timezone: 'UTC' } });
  assert.deepEqual(sea.items.map(item => item.ref.record_id), [recentSea.id]);
  assert.equal(sea.resolved_bounds.field, 'captured_at');
  assert.equal(sea.resolved_bounds.timezone, 'UTC');
  assert.ok(Date.parse(sea.resolved_bounds.gte) < Date.parse(recentAt));
  assert.ok(Date.parse(sea.resolved_bounds.lt) > Date.parse(recentAt));
  assert.equal(sea.items.some(item => item.ref.record_id === oldSea.id), false);

  const concept = f.run('tormie_notes_search', { query: '最近7天 budgeting', mode: 'hybrid', filters: { timezone: 'UTC' } });
  assert.deepEqual(concept.items.map(item => item.ref.record_id), [recentBudget.id]);
  assert.equal(concept.items.some(item => item.ref.record_id === oldBudget.id), false);

  const literal = f.run('tormie_notes_search', { query: '最近7天 海边', mode: 'literal', filters: { timezone: 'UTC' } });
  assert.deepEqual(literal.items, []);

  const pure = f.run('tormie_notes_search', { query: '最近7天', mode: 'hybrid', filters: { timezone: 'UTC' } });
  assert.deepEqual(pure.items.map(item => item.ref.record_id).sort(), [recentSea.id, recentBudget.id].sort());
  assert.equal(pure.items.some(item => item.ref.record_id === oldSea.id || item.ref.record_id === oldBudget.id), false);

  const explicit = f.run('tormie_notes_search', { query: '上周 海边', mode: 'auto', filters: { relative: { range: 'last_month', timezone: 'UTC' } } });
  assert.deepEqual(explicit.items, []);
  assert.deepEqual(explicit.resolved_bounds, { field: 'captured_at', timezone: 'UTC', ...resolveRelativeRange('last_month', 'UTC') });
});

test('Agent card search defaults relative time and calendar dates to the run timezone', t => {
  const f = fixture(t);
  const recent = f.add('海边散步，风很大。', { captured_at: new Date().toISOString() });
  const clue = f.run('tormie_notes_search', { query: '最近7天 海边', mode: 'auto' }, { contextTimeZone: 'Asia/Shanghai' });
  assert.deepEqual(clue.items.map(item => item.ref.record_id), [recent.id]);
  assert.equal(clue.resolved_bounds.timezone, 'Asia/Shanghai');
  const explicit = f.run('tormie_notes_search', { query: '最近7天 海边', mode: 'auto', filters: { timezone: 'UTC' } }, { contextTimeZone: 'Asia/Shanghai' });
  assert.equal(explicit.resolved_bounds.timezone, 'UTC');
  const relative = f.run('tormie_notes_search', { filters: { relative: { range: 'last_7_days' } } }, { contextTimeZone: 'Asia/Shanghai' });
  assert.equal(relative.resolved_bounds.timezone, 'Asia/Shanghai');
  assert.ok(relative.items.some(item => item.ref.record_id === recent.id));
  const day = f.run('tormie_notes_on_date', { date: '2026-12-31' }, { contextTimeZone: 'Asia/Shanghai' });
  assert.equal(day.resolved_bounds.timezone, 'Asia/Shanghai');
});

test('Agent card search falls back to explicit date text when no note was captured that day', t => {
  const f = fixture(t);
  const planned = f.add('计划在 2026-11-11 露营。', { captured_at: '2026-12-31T10:00:00Z' });
  const other = f.add('计划在 2026-11-11 聚餐。', { captured_at: '2026-12-31T10:00:00Z' });
  const captured = f.add('当天写的露营记录。', { captured_at: '2026-11-10T10:00:00Z' });
  const primary = f.run('tormie_notes_search', { query: '2026-11-10 露营', mode: 'auto', filters: { timezone: 'UTC' } });
  assert.deepEqual(primary.items.map(item => item.ref.record_id), [captured.id]);
  assert.equal(primary.resolved_bounds.gte, '2026-11-10T00:00:00.000Z');
  assert.equal(primary.time_clue_fallback, undefined);
  const fallback = f.run('tormie_notes_search', { query: '2026-11-11 露营', mode: 'auto', filters: { timezone: 'UTC' } });
  assert.ok(fallback.items.some(item => item.ref.record_id === planned.id));
  assert.equal(fallback.time_clue_fallback, 'content_date');
  assert.equal(fallback.items.some(item => item.ref.record_id === other.id), false);
  const empty = f.run('tormie_notes_search', { query: '2026-11-11 滑雪', mode: 'auto', filters: { timezone: 'UTC' } });
  assert.equal(empty.items.length, 0);
  assert.equal(empty.time_clue_fallback, undefined);
  const literal = f.run('tormie_notes_search', { query: '2026-11-11 露营', mode: 'literal' });
  assert.deepEqual(literal.items.map(item => item.ref.record_id), [planned.id]);
  assert.equal(literal.time_clue_fallback, undefined);
});

for (const search_order of [undefined, 'exact_first']) test('event date fallback pages keep the original keyword query in '+(search_order||'normal')+' order', async t=>{
  const f=fixture(t);
  const q='2026-11-11 露营';
  const expected=[1,2,3].map(day=>f.add('计划在 '+q+' 第'+day+'次', {captured_at:'2026-12-0'+day+'T10:00:00Z'}).id).reverse();
  const params={q,match:'keywords',search_order,timezone:'UTC',limit:1};
  let cursor;
  for(const id of expected){
    const page=await f.store.listRecords(f.user.id,{...params,cursor});
    assert.equal(page.time_clue_fallback,'content_date');
    assert.deepEqual(page.records.map(row=>row.id),[id]);
    cursor=page.next_cursor;
    if(id!==expected.at(-1))assert.ok(cursor);
  }
  const first=f.store.listRecords(f.user.id,params);
  assert.throws(()=>f.store.listRecords(f.user.id,{...params,q:'2026-11-12 露营',cursor:first.next_cursor}),{code:'invalid_cursor'});
});

for(const mode of ['auto','hybrid']) test('event date card cursors retain the fallback mode and scope for '+mode,t=>{
  const f=fixture(t);
  const query='2026-11-11 露营',args={query,mode,limit:1,filters:{timezone:'UTC'}};
  const expected=[1,2,3].map(day=>f.add('计划在 '+query+' 第'+day+'次',{captured_at:'2026-12-0'+day+'T10:00:00Z'}).id);
  const seen=[];
  let cursor;
  do {
    const page=f.run('tormie_notes_search',{...args,cursor});
    assert.equal(page.time_clue_fallback,'content_date');
    assert.equal(page.items.length,1);
    seen.push(page.items[0].ref.record_id);
    assert.ok(seen.length<=expected.length);
    cursor=page.next_cursor;
    if(cursor)assert.throws(()=>f.run('tormie_notes_search',{...args,cursor,query:'2026-11-12 露营'}),{code:'invalid_card_cursor'});
  }while(cursor);
  assert.deepEqual(seen.sort(),expected.sort());
});

test('disconnecting during a fallback spelling page preserves cancellation',async t=>{
  const f=fixture(t),q='2026-11-11 budget';
  f.add(q,{captured_at:'2026-12-01T10:00:00Z'});
  const params={q,match:'keywords',search_order:'exact_first',timezone:'UTC',limit:1};
  const first=f.store.listRecords(f.user.id,params);
  assert.equal(first.next_search_stage,'spelling');
  const next=await f.store.listRecords(f.user.id,{...params,cursor:first.next_cursor},{canContinue:()=>false});
  assert.equal(next,null);
});
