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
import { AgentCollaboration } from '../../server/agent-collaboration.mjs';
import { ConversationTools, conversationDefinitions } from '../../server/conversation-tools.mjs';
import { WebSearchTools } from '../../server/web-search.mjs';
import { selectTools } from '../../server/connection-catalog.mjs';

const schema = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false };
const workspace = {
  id: 'conn-workspace', name: 'Synthetic workspace', generation: 1, preset_id: null, auto_approved_tools: '[]',
  tools: JSON.stringify([
    ['search_pages', 'Search pages and notes in the workspace by title.'],
    ['send_message', 'Send a message to a teammate or a channel.'],
    ['add_comment', 'Add a comment to a page or a discussion thread.'],
    ['upload_file', 'Upload a file attachment to a page.'],
  ].map(([name, description]) => ({ name, description, inputSchema: schema }))),
};

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-discovery-reach-'));
  const store = new Store(directory), agents = new AgentModule(store);
  const user = store.createUser('discovery-reach@example.invalid', 'synthetic-password').id;
  const cards = new CardToolRoutes({ store, agents });
  cards.save(user, 'tormie', { expected_generation: 0, enabled: true, tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true }, randomUUID());
  const cardGrant = cards.snapshot(user, 'tormie');
  const history = new ConversationTools(store, agents);
  history.save(user, 'tormie', { expected_generation: 0, enabled: true, tools: conversationDefinitions.map(definition => definition.name), auto_approved_tools: [] }, randomUUID());
  const historyGrant = history.snapshot(user, 'tormie');
  const collaboration = new AgentCollaboration({ store, agents, runs: {}, config: { ai: { enabled: true, key: 'synthetic', base_url: 'https://provider.synthetic.invalid', model: 'synthetic' } } });
  const web = new WebSearchTools({ config: { web_search: { enabled: true, key: 'synthetic-key', timeout_ms: 1000 } } });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return {
    cards: query => cards.searchTools(user, 'tormie', query, 5, cardGrant).map(tool => tool.name),
    history: query => history.searchTools(user, 'tormie', query, 5, historyGrant).map(tool => tool.name),
    agents: query => collaboration.searchTools(user, 'tormie', query, 5).map(tool => tool.name),
    web: query => web.searchTools(user, 'tormie', query, 5).map(tool => tool.name),
    connected: query => selectTools([workspace], query, 5).map(tool => tool.name),
  };
}

// [request, family, intended tool]. A null tool means the family must offer nothing.
const cases = [
  ['联网搜索今天的新闻', 'web', 'web_search'], ['抓取这个网页', 'web', 'web_fetch'], ['今天天气怎么样', 'web', 'web_search'],
  ['在 Notion 里搜索笔记', 'web', null], ['我有多少条笔记', 'web', null], ['帮我搜一下', 'web', null],
  ['搜索页面', 'connected', 'search_pages'], ['把附件传到页面上', 'connected', 'upload_file'],
  ['给页面留个言', 'connected', 'add_comment'], ['给同事发个消息', 'connected', 'send_message'],
  ['这条笔记的旧版本', 'cards', 'tormie_notes_compare_versions'], ['从这条笔记里提取关键词', 'cards', 'tormie_notes_terms'],
  ['把这些笔记按主题分组', 'cards', 'tormie_groups_preview'], ['把这些笔记整理成上下文', 'cards', 'tormie_context_build'],
  ['把这些笔记存成一个合集', 'cards', 'tormie_collection_save'], ['我有多少条笔记', 'cards', 'tormie_notes_stats'],
  ['帮我算个数', 'cards', 'tormie_eval'], ['列出全部笔记', 'cards', 'tormie_notes_list'], ['我记过什么', 'cards', 'tormie_notes_search'],
  ['group these notes by topic', 'cards', 'tormie_groups_preview'], ['compare two versions of my note', 'cards', 'tormie_notes_compare_versions'],
  ['有哪些 agent 在线', 'cards', null], ['列出所有会话', 'cards', null],
  ['查找之前的消息', 'history', 'tormie_conversations_search'], ['把以前的聊天记录翻出来', 'history', 'tormie_conversations_read'],
  ['之前说的那个方案在哪', 'history', 'tormie_conversations_search'], ['列出所有会话', 'history', 'tormie_conversations_list'],
  ['历史会话', 'history', null], ['上次咱们聊的那个事', 'history', null],
  ['那个任务跑完了吗', 'agents', 'tormie_agent_task_status'], ['把任务停掉', 'agents', 'tormie_agent_task_cancel'],
  ['别让那个任务跑了', 'agents', 'tormie_agent_task_cancel'], ['智能体列表', 'agents', 'tormie_agents_list'],
  ['让另一个 agent 去处理这件事', 'agents', 'tormie_agent_delegate'],
  ['Notion 里有没有关于旅行的页面', 'connected', 'search_pages'], ['网上对这个说法怎么看', 'web', 'web_search'],
  ['帮我查查这个网页', 'web', 'web_fetch'], ['把上次那个会话打开看看', 'history', 'tormie_conversations_read'],
  ['搜索我上个月的笔记', 'cards', 'tormie_notes_search'], ['笔记里出现最多的词', 'cards', 'tormie_notes_terms'],
  ['把这些笔记按标签归类', 'cards', 'tormie_groups_preview'], ['帮我把笔记整理成一份材料', 'cards', 'tormie_context_build'],
  ['这条笔记和上次有什么不同', 'cards', 'tormie_notes_compare_versions'], ['帮我找找那条关于旅行的笔记', 'cards', 'tormie_notes_search'],
  ['我的 agent 叫什么', 'agents', 'tormie_agents_list'], ['那个 agent 现在忙吗', 'agents', 'tormie_agents_list'],
  ['让 agent 别跑了', 'agents', 'tormie_agent_task_cancel'], ['刚才那个委派取消掉', 'agents', 'tormie_agent_task_cancel'],
  ['看看委派的结果', 'agents', 'tormie_agent_task_status'], ['有几个 agent 可用', 'agents', 'tormie_agents_list'],
];

test('every family still reaches its intended tool for Chinese and English requests', t => {
  const search = fixture(t);
  for (const [query, family, tool] of cases) {
    const names = search[family](query);
    if (tool === null) assert.deepEqual(names, [], `${family} must offer nothing for ${query}`);
    else assert.ok(names.includes(tool), `${family} must reach ${tool} for ${query}: ${JSON.stringify(names)}`);
  }
});

test('an unrelated request reaches no family at all', t => {
  const search = fixture(t);
  // "帮我发个消息" is deliberately absent: a service that can send messages
  // should answer it.
  // "消息" alone names an incoming message, so a request that only mentions
  // news, a chat record or a session link reaches no send tool either.
  for (const query of ['你好呀', '在吗', '哈哈', 'unrelated counter', '上次那个会话的链接', '我和某人的对话记录', '外面有什么新消息', '你觉得这个方案怎么样', '帮我写个周报', '现在几点了']) {
    for (const [family, run] of Object.entries(search)) assert.deepEqual(run(query), [], `${family} must offer nothing for ${query}`);
  }
});
