import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { searchCuratedMemory } from '../../server/memory-search.mjs';
import { historyQueryPlan, historyTextMatch } from '../../packages/conversation-tools/contract.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-search-simplified-'));
  const store = new Store(directory);
  const user = store.createUser('simplified-search@example.invalid', 'synthetic-password');
  const tools = new CardTools(store);
  let sequence = 0;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, user, tools,
    add: (text, extra = {}) => store.createRecord(user.id, { text, ...extra }, 'simplified-' + (++sequence)),
    run: (name, args = {}) => tools.execute(user.id, name, args, { scope: { kind: 'library' } }) };
}

test('keyword list and card search fold traditional and simplified Chinese symmetrically', t => {
  const f = fixture(t);
  const traditional = f.add('整理記憶卡備份。', { captured_at: '2026-12-30T10:00:00Z' });
  const simplified = f.add('整理记忆卡备份。', { captured_at: '2026-12-30T11:00:00Z' });
  const budget = f.add('前文 年度預算表 後文。', { captured_at: '2026-12-30T12:00:00Z' });
  const ids = (q, match = 'keywords') => f.store.listRecords(f.user.id, { q, match, limit: 20 }).records.map(record => record.id).sort();
  assert.deepEqual(ids('记忆卡'), [traditional.id, simplified.id].sort());
  assert.deepEqual(ids('記憶卡'), [traditional.id, simplified.id].sort());
  assert.deepEqual(ids('记忆卡', 'literal'), [simplified.id]);
  assert.deepEqual(ids('記憶卡', 'literal'), [traditional.id]);

  const found = f.run('tormie_notes_search', { query: '记忆卡', mode: 'auto', limit: 10 });
  const traditionalItem = found.items.find(item => item.ref.record_id === traditional.id);
  const simplifiedItem = found.items.find(item => item.ref.record_id === simplified.id);
  assert.ok(traditionalItem && simplifiedItem);
  assert.match(traditionalItem.preview, /記憶卡/);
  const match = traditionalItem.match_details[0];
  assert.equal(match.matched_text, '記憶卡');
  assert.equal([...traditional.text].slice(...match.range_codepoints).join(''), '記憶卡');

  const budgetFound = f.run('tormie_notes_search', { query: '预算', mode: 'auto', limit: 10 });
  const budgetItem = budgetFound.items.find(item => item.ref.record_id === budget.id);
  assert.ok(budgetItem);
  assert.match(budgetItem.preview, /預算/);
  const budgetMatch = budgetItem.match_details[0];
  assert.equal(budgetMatch.matched_text, '預算');
  assert.equal([...budget.text].slice(...budgetMatch.range_codepoints).join(''), '預算');

  const concept = f.run('tormie_notes_search', { query: 'budgeting', mode: 'hybrid', limit: 10 });
  const conceptItem = concept.items.find(item => item.ref.record_id === budget.id);
  assert.ok(conceptItem);
  assert.match(conceptItem.preview, /預算/);
});

test('conversation and curated Memory matching fold traditional and simplified Chinese', () => {
  const traditionalPlan = historyQueryPlan('記憶卡');
  const simplifiedPlan = historyQueryPlan('记忆卡');
  assert.ok(historyTextMatch('整理记忆卡备份', traditionalPlan));
  assert.ok(historyTextMatch('整理記憶卡備份', simplifiedPlan));
  assert.equal(historyTextMatch('整理記憶卡備份', simplifiedPlan).kind, 'literal');
  assert.equal(historyTextMatch('整理記憶卡備份', simplifiedPlan).position, 2);

  const items = [
    { id: 'trad', title: '記憶卡備份', text: '整理記憶卡備份。' },
    { id: 'simp', title: '记忆卡备份', text: '整理记忆卡备份。' },
  ];
  assert.deepEqual(searchCuratedMemory(items, '记忆卡').map(item => item.id).sort(), ['simp', 'trad']);
  assert.deepEqual(searchCuratedMemory(items, '記憶卡').map(item => item.id).sort(), ['simp', 'trad']);
  assert.deepEqual(searchCuratedMemory(items, '預算'), []);
});
