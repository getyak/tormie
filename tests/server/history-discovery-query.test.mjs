import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { ConversationTools, conversationDefinitions } from '../../server/conversation-tools.mjs';

const all = ['tormie_conversations_list', 'tormie_conversations_search', 'tormie_conversations_read'];

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-history-discovery-'));
  const store = new Store(directory), agents = new AgentModule(store);
  const user = store.createUser('history-discovery@example.invalid', 'synthetic-password').id;
  const history = new ConversationTools(store, agents);
  history.save(user, 'tormie', { expected_generation: 0, enabled: true, tools: conversationDefinitions.map(d => d.name), auto_approved_tools: [] }, randomUUID());
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const frozen = history.snapshot(user, 'tormie');
  const names = query => history.searchTools(user, 'tormie', query, 5, frozen).map(tool => tool.name);
  return { history, user, frozen, names };
}

test('a Chinese request that names an action reaches the intended history tool', t => {
  const f = fixture(t);
  assert.deepEqual(f.names('查找之前的消息'), ['tormie_conversations_search']);
  assert.deepEqual(f.names('搜一下之前的对话'), ['tormie_conversations_search']);
  assert.deepEqual(f.names('读一下上次那个会话'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('看看之前的聊天记录'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('列出所有会话'), ['tormie_conversations_list']);
  assert.deepEqual(f.names('全部聊天记录'), ['tormie_conversations_list']);
  assert.deepEqual(f.names('回顾一下之前的会话'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('我们上次聊到哪了'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('之前那个话题的聊天记录还在吗'), ['tormie_conversations_search']);
  assert.deepEqual(f.names('tormie_conversations_read'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('把以前的聊天记录翻出来'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('之前说的那个方案在哪'), ['tormie_conversations_search']);
  // An explicit action beats a bare quantifier, so "所有" never turns a
  // search or a read into a list.
  assert.deepEqual(f.names('搜索所有对话记录'), ['tormie_conversations_search']);
  assert.deepEqual(f.names('读一下所有会话'), ['tormie_conversations_read']);
  // "查一下" is a search, in the history family as well.
  assert.deepEqual(f.names('查一下之前的消息'), ['tormie_conversations_search']);
  assert.deepEqual(f.names('查一下所有对话记录'), ['tormie_conversations_search']);
  // Asking what was said is a read, the same way asking how far the talk went is.
  assert.deepEqual(f.names('上次聊了什么'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('最近聊了什么'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('之前聊过的那件事再说一遍'), ['tormie_conversations_read']);
  assert.deepEqual(f.names('帮我找找上次说的那个数字'), ['tormie_conversations_search']);
});

test('a bare reference without an action still discovers nothing', t => {
  const f = fixture(t);
  for (const query of ['对话', '聊天记录', '历史消息', '之前说的方案', '我们之前讨论的内容', '历史会话', '上次那个话题', '上次咱们聊的那个事'])
    assert.deepEqual(f.names(query), [], query);
});

test('unrelated and English requests keep their previous behaviour', t => {
  const f = fixture(t);
  for (const query of ['unrelated counter', '帮我发个消息', '今天天气怎么样', 'send a message']) assert.deepEqual(f.names(query), [], query);
  assert.deepEqual(f.names('conversation history'), all);
});

test('a revoked or stale grant still returns nothing', t => {
  const f = fixture(t);
  f.history.save(f.user, 'tormie', { expected_generation: f.frozen.generation, enabled: false, tools: [] }, randomUUID());
  assert.deepEqual(f.history.searchTools(f.user, 'tormie', '查找之前的消息', 5, f.frozen), []);
});
