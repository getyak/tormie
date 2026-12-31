import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { CARD_TOOL_NAMES } from '../../server/card-tools.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-precision-'));
  const store = new Store(directory), agents = new AgentModule(store);
  const user = store.createUser('card-precision@example.invalid', 'synthetic-password').id;
  const cards = new CardToolRoutes({ store, agents });
  cards.save(user, 'tormie', { expected_generation: 0, enabled: true, tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true }, randomUUID());
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const frozen = cards.snapshot(user, 'tormie');
  const names = query => cards.searchTools(user, 'tormie', query, 5, frozen).map(tool => tool.name);
  // Every card tool at once, so a check cannot pass only because the intended
  // tools filled the result page.
  const wide = query => cards.searchTools(user, 'tormie', query, CARD_TOOL_NAMES.length, frozen).map(tool => tool.name);
  return { names, wide };
}

test('an English word that only contains a tool keyword does not select that tool', t => {
  const f = fixture(t);
  for (const query of ['unrelated', 'unrelated counter', 'encode', 'today', 'playlist', 'Monday'])
    assert.deepEqual(f.names(query), [], query);
});

test('the intended English and Chinese requests still select their tools', t => {
  const f = fixture(t);
  assert.ok(f.names('related notes').includes('tormie_notes_related'));
  assert.ok(f.names('similar notes').includes('tormie_notes_related'));
  assert.ok(f.names('how many notes').includes('tormie_notes_stats'));
  assert.ok(f.names('calculate the totals').includes('tormie_eval'));
  assert.ok(f.names('list all notes').includes('tormie_notes_list'));
  assert.ok(f.names('notes on that date').includes('tormie_notes_on_date'));
  assert.ok(f.names('相似的笔记').includes('tormie_notes_related'));
  assert.ok(f.names('我有多少条笔记').includes('tormie_notes_stats'));
  assert.ok(f.names('用代码计算笔记').includes('tormie_eval'));
  assert.ok(f.names('某天的笔记').includes('tormie_notes_on_date'));
  assert.ok(f.names('全部笔记').includes('tormie_notes_list'));
});

test('a generic listing request without a card noun does not select the note list', t => {
  const f = fixture(t);
  for (const query of ['列出所有会话', '把所有历史会话列出来', '列出工作区里的所有页面', 'Notion 里所有的数据库都列出来'])
    assert.deepEqual(f.names(query), [], query);
  assert.ok(f.names('把所有笔记列出来').includes('tormie_notes_list'));
});

test('a Chinese request reaches the card tools that describe themselves in English', t => {
  const f = fixture(t);
  assert.ok(f.names('这条笔记的旧版本').includes('tormie_notes_compare_versions'));
  assert.ok(f.names('把这条笔记和上次那版对比一下').includes('tormie_notes_compare_versions'));
  assert.ok(f.names('从这条笔记里提取关键词').includes('tormie_notes_terms'));
  assert.ok(f.names('把这些笔记按主题分组').includes('tormie_groups_preview'));
  assert.ok(f.names('把这些笔记整理成上下文').includes('tormie_context_build'));
  assert.ok(f.names('把这些笔记存成一个合集').includes('tormie_collection_save'));
  for (const query of ['对比两个版本', '提取关键词', '按主题分组', '整理成上下文', '存成一个合集'])
    assert.deepEqual(f.names(query), [], query);
});

test('ordinary English words only reach a card tool when the request names cards', t => {
  const f = fixture(t);
  // "list" and "every" occur in these English descriptions, so without a card
  // noun they must not select the note family.
  for (const query of ['list every conversation', 'read every conversation', 'list all conversations'])
    assert.deepEqual(f.wide(query), [], query);
  // "Agent" in the grouping description names the product, not the request.
  assert.ok(f.wide('agent notes').includes('tormie_notes_search'));
  assert.ok(!f.wide('agent notes').includes('tormie_groups_preview'));
  // "记录" names records unless a chat, call or history record precedes it.
  assert.ok(f.names('列出所有记录').includes('tormie_notes_list'));
  assert.deepEqual(f.names('列出所有聊天记录'), []);
  // Other kinds of records are not notes, and counting them is not a note count.
  for (const query of ['列出所有语音记录', '列出所有邮件记录', '统计一下今天的聊天记录'])
    assert.deepEqual(f.wide(query), [], query);
  assert.ok(f.wide('帮我算个数').includes('tormie_eval'));
});

test('a record noun reaches the card tools unless another kind of record precedes it', t => {
  const f = fixture(t);
  assert.equal(f.names('把这条记录和上次那版对比一下')[0], 'tormie_notes_compare_versions');
  assert.equal(f.names('把记录整理成上下文')[0], 'tormie_context_build');
  assert.equal(f.names('把记录分组')[0], 'tormie_groups_preview');
  assert.equal(f.names('从这条记录里提取关键词')[0], 'tormie_notes_terms');
  assert.equal(f.names('把记录存成一个合集')[0], 'tormie_collection_save');
  for (const query of ['把聊天记录整理成上下文', '搜索记录都列出来', '统计一下今天的聊天'])
    assert.deepEqual(f.wide(query), [], query);
});

test('a request about Agents does not pull in a card tool', t => {
  const f = fixture(t);
  for (const query of ['有哪些 agent 在线', '让另一个 agent 去处理', '让别的 agent 帮忙', 'delegate this task to another agent'])
    assert.deepEqual(f.names(query), [], query);
  assert.ok(f.names('让 agent 把笔记分组').includes('tormie_groups_preview'));
});

test('an English request reaches the same card tools', t => {
  const f = fixture(t);
  assert.equal(f.names('compare two versions of my note')[0], 'tormie_notes_compare_versions');
  assert.equal(f.names('extract the key terms from this note')[0], 'tormie_notes_terms');
  assert.equal(f.names('group these notes by topic')[0], 'tormie_groups_preview');
  assert.equal(f.names('build a context pack from these notes')[0], 'tormie_context_build');
  assert.equal(f.names('save these notes as a collection')[0], 'tormie_collection_save');
});

test('colloquial counting and note-recall requests still select their tools', t => {
  const f = fixture(t);
  assert.ok(f.names('帮我算个数').includes('tormie_eval'));
  assert.ok(f.names('用代码算一下').includes('tormie_eval'));
  assert.ok(f.names('我记过什么').length > 0);
  assert.deepEqual(f.names('帮我发个消息'), []);
});

test('saved collection retrieval tools are discoverable only with saved-collection intent', t => {
  const f = fixture(t);
  for (const query of ['之前保存的合集', '之前整理的合集', '已保存的合集'])
    assert.ok(f.wide(query).includes('tormie_saved_collections_search'), query);
  assert.ok(f.wide('read the saved collection').includes('tormie_saved_collections_read'));
  assert.ok(!f.wide('read every conversation').includes('tormie_saved_collections_read'));
});
