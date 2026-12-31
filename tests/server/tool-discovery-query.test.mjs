import test from 'node:test';
import assert from 'node:assert/strict';
import { selectTools } from '../../server/connection-catalog.mjs';
import { WebSearchTools } from '../../server/web-search.mjs';
import { queryTerms } from '../../server/tool-query.mjs';
import { localMatches } from '../../server/tool-exposure.mjs';

const schema = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false };
const row = (id, name, tools) => ({ id, name, generation: 1, preset_id: null, auto_approved_tools: '[]', tools: JSON.stringify(tools) });
const english = [row('conn-synthetic', 'Notion', [
  { name: 'search_pages', description: 'Search pages and notes in the workspace by title.', inputSchema: schema },
  { name: 'create_page', description: 'Create a new page with a title and content.', inputSchema: schema },
])];
const chinese = [row('conn-local', 'Local service', [
  { name: 'local_lookup', description: '在本地库里查找资料。', inputSchema: schema },
])];
const names = (rows, query) => selectTools(rows, query).map(tool => tool.name);
const web = new WebSearchTools({ config: { web_search: { enabled: true, key: 'synthetic-key', timeout_ms: 1000 } } });
const webNames = query => web.searchTools('owner', 'tormie', query).map(tool => tool.name);

test('a Chinese request reaches connected tools that describe themselves in English', () => {
  assert.equal(names(english, '搜索页面')[0], 'search_pages');
  assert.equal(names(english, '在 Notion 里搜索页面')[0], 'search_pages');
  assert.deepEqual(names(english, '帮我找找笔记'), ['search_pages']);
  assert.equal(names(english, '新建一个页面')[0], 'create_page');
  assert.deepEqual(names(english, '搜索'), ['search_pages']);
  // "查一下" is the most common spoken search verb and has to behave like
  // "搜索" and "搜一下".
  assert.equal(names(english, '查一下页面')[0], 'search_pages');
  assert.equal(names(english, '查一查页面')[0], 'search_pages');
});

test('Chinese speech requests reach a connected text-to-speech tool', () => {
  const voice=[row('conn-fish','Fish Audio',[{
    name:'text_to_speech',
    description:'Generate speech audio from text using Fish Audio.',
    inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text']},
  }])];
  assert.deepEqual(names(voice,'用语音回复我'),['text_to_speech']);
  assert.deepEqual(names(voice,'把这段文字读出来'),['text_to_speech']);
  assert.deepEqual(names(voice,'朗读这段'),['text_to_speech']);
});

test('English discovery, Chinese descriptions and bounded queries stay unchanged', () => {
  assert.deepEqual(names(english, 'search pages'), ['search_pages']);
  assert.deepEqual(names(english, 'does-not-match'), []);
  assert.deepEqual(names(english, '嗯嗯'), []);
  assert.deepEqual(names(chinese, '查找资料'), ['local_lookup']);
  assert.deepEqual(names(english, 'x'.repeat(1001)), []);
  assert.deepEqual(names(english, 42), []);
});

test('web discovery answers a Chinese request without changing its English ranking', () => {
  assert.ok(webNames('联网搜索').includes('web_search'));
  assert.deepEqual(webNames('帮我搜一下今天的新闻'), ['web_search']);
  assert.deepEqual(webNames('抓取这个网页'), ['web_fetch']);
  assert.deepEqual(webNames('web search fetch'), ['web_search', 'web_fetch']);
  assert.deepEqual(webNames('search'), ['web_search']);
  assert.deepEqual(webNames('unrelated counter'), []);
  assert.deepEqual(webNames('嗯嗯'), []);
});

const workspace = [row('conn-workspace', 'Synthetic workspace', [
  { name: 'search_pages', description: 'Search pages and notes in the workspace by title.', inputSchema: schema },
  { name: 'send_message', description: 'Send a message to a teammate or a channel.', inputSchema: schema },
  { name: 'get_contact', description: 'Look up a contact in the workspace directory.', inputSchema: schema },
  { name: 'add_comment', description: 'Add a comment to a page or a discussion thread.', inputSchema: schema },
  { name: 'upload_file', description: 'Upload a file attachment to a page.', inputSchema: schema },
])];

test('a Chinese request reaches connected tools whose only description is English', () => {
  assert.equal(names(workspace, '搜索页面')[0], 'search_pages');
  assert.equal(names(workspace, '把附件传到页面上')[0], 'upload_file');
  assert.equal(names(workspace, '给页面留个言')[0], 'add_comment');
  assert.equal(names(workspace, '给同事发个消息')[0], 'send_message');
  assert.equal(names(workspace, '查一下某个联系人')[0], 'get_contact');
});

test('a Chinese request reaches the web tools only when it names the public web', () => {
  // The bridge adds generic verbs so connected services can be found. Those
  // verbs alone must never offer a tool that sends the request to a provider.
  for (const query of ['在 Notion 里搜索笔记', '我有多少条笔记', '读一下那条笔记', '列出所有会话', '查看任务状态', '智能体列表', '帮我搜一下',
    // A drive, a public course and a link to keep are not the public web, and a
    // link only counts when the request also wants what the link holds.
    '把外部硬盘的笔记读出来', '查一下公开课的信息', '把这个链接存到笔记里',
    // A web address and a URL are the same kind of thing as a link.
    '把这个网址存到笔记里', '把这个 url 存到笔记里'])
    assert.deepEqual(webNames(query), [], query);
  // "公开" and "外部" count only when a network word follows.
  for (const query of ['在公开网络上查一下', '去外部网站找找', '外网能查到吗']) assert.ok(webNames(query).length > 0, query);
  for (const query of ['联网搜索', '上网查一下', '打开这个网址看看', '查一下这个链接里写了什么', '搜一下最近的科技新闻', '上网找找资料', '今天天气怎么样', '帮我 search 一下 web'])
    assert.ok(webNames(query).length > 0, query);
});

test('an English request keeps its existing ranking', () => {
  // The Chinese gate is deliberately not mirrored onto English: reviewed product
  // flows reach public search and web transfer through English requests.
  assert.deepEqual(webNames('search'), ['web_search']);
  assert.deepEqual(webNames('web search fetch'), ['web_search', 'web_fetch']);
  assert.deepEqual(webNames('unrelated counter'), []);
});

test('query terms stay bounded and only expand Han script', () => {
  assert.deepEqual(queryTerms('search pages'), ['search', 'pages']);
  assert.deepEqual(queryTerms(''), []);
  assert.deepEqual(queryTerms(undefined), []);
  assert.equal(queryTerms('搜索').includes('search'), true);
  assert.equal(queryTerms('搜索').includes('搜索'), true);
  assert.ok(queryTerms('search '.repeat(400)).length <= 20);
  assert.ok(queryTerms('搜索 笔记 邮件 页面 任务 项目 代码 图片 视频 表格 联系人 统计 翻译 联网 网址 知识库 评论 审批 新闻 天气 地图 订单 发票 客户 报告').length <= 40);
});

test('the broker can page past the public search limit and reach every operation by service name',()=>{
  const rows=[row('conn-archive','Archive',Array.from({length:12},(_,i)=>({name:'read_'+i,inputSchema:schema})))];
  assert.equal(selectTools(rows,'Archive').length,5);
  assert.equal(selectTools(rows,'Archive',5,{catalog:true}).length,12);
  assert.equal(selectTools(rows,'read_11',5,{catalog:true})[0].name,'read_11');
});

test('film and book requests promote the collections tool family', () => {
  for (const query of [
    'i watched spirited away. four stars, and i loved the score.',
    'log this film in my film diary',
    '把《千与千寻》记到电影里',
    '想读这本书，放进书单',
    'add book to my reading list',
  ]) assert.ok(localMatches('tormie_collection_log_film', null, query), query);
  assert.ok(localMatches('tormie_contact_propose', null, 'add my friend jules as a contact'));
  assert.ok(localMatches('tormie_contacts_related', null, 'people mentioned together'));
  assert.equal(localMatches('tormie_collection_log_film', null, 'summarize my notes'), false);
});


test('place questions promote the Places summary tool family and stay scoped', () => {
  for (const query of [
    'where have i saved places in my notes?',
    'which locations did i visit last year?',
    '我去过哪些地方',
    '把这张照片的地点记下来',
  ]) assert.ok(localMatches('tormie_places_summary', null, query), query);
  assert.ok(localMatches('tormie_places_summary', 'places'));
  assert.ok(localMatches('tormie_places_summary', 'places', 'where did I visit?'));
  assert.equal(localMatches('tormie_places_summary', 'collections', 'where did I visit?'), false);
  assert.equal(localMatches('tormie_places_summary', null, 'summarize my notes'), false);
});

test('reminder requests promote the Reminder proposal tool and stay scoped', () => {
  for (const query of [
    'remind me about my Kyoto note tomorrow morning',
    'set a reminder for this note',
    '明天提醒我再看这条笔记',
    '到点告诉我',
  ]) assert.ok(localMatches('tormie_reminder_propose', null, query), query);
  assert.ok(localMatches('tormie_reminder_propose', 'reminders'));
  assert.ok(localMatches('tormie_reminder_propose', 'reminders', 'remind me tomorrow'));
  assert.equal(localMatches('tormie_reminder_propose', 'places', 'remind me tomorrow'), false);
  assert.equal(localMatches('tormie_reminder_propose', null, 'summarize my notes'), false);
});
