// Offline holdout-style retrieval benchmark. Synthetic scenario, no credentials,
// no provider calls. Measures the deterministic retrieval surfaces end to end.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { aliasQueryPlan } from '../../server/card-search.mjs';
import { searchCuratedMemory } from '../../server/memory-search.mjs';
import { searchRecords } from '../../apps/web/mac-note-search-model.mjs';
import { readLocalConversationTool } from '../../apps/macos-prototype/local-conversation-reader.mjs';

const directory = mkdtempSync(join(tmpdir(), 'tormie-retrieval-holdout-'));
const store = new Store(directory);
try {
  store.library = new Library(store);
  const tools = new CardTools(store);
  const owner = store.createUser('holdout-owner@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('holdout-peer@example.invalid', 'synthetic-password').id;
  const notes = new Map();
  function add(label, text, extra = {}, user = owner) {
    const day = String(notes.size + 1).padStart(2, '0');
    const captured_at = extra.captured_at ?? '2027-01-' + day + 'T01:00:00Z';
    const record = store.createRecord(user, { text, captured_at, ...extra }, randomUUID());
    notes.set(record.id, label);
    return record;
  }
  const budget = add('budget', '整理三月开销：房租、水电、记账和预算表。');
  const ferry = add('ferry', '青石湾的渡轮晚点两小时，只好改坐慢船。');
  const run = add('run', '林晚秋（阿晚）在松风堤晨跑，她跑完请我喝桂花拿铁。');
  const sick = add('sick', '这两天发烧咳嗽，下午去社区诊所挂号。');
  const sleep = add('sleep', '最近总是失眠，晚上睡不好，白天没精神。');
  const career = add('career', '决定跳槽，换一份新工作，先更新简历。');
  const move = add('move', '周末搬家，周景明借了推车，还送了一个陶瓷罐。');
  const film = add('film', '周末重看《雾港来信》，结尾很喜欢。');
  const voice = add('voice', '录音备忘', { kind: 'audio', meta: { text_layer: 'original_text', transcript: { text: '记得给林晚秋带一本摄影集。', derived: true, provider: 'doubao' } } });
  const screenshotAsset = store.createAsset(owner, { filename: 'receipt.png', mimeType: 'image/png', bytes: Buffer.from([137, 80, 78, 71, 1, 2, 3]) });
  const screenshot = add('screenshot', '一张截图', { kind: 'image', assets: [screenshotAsset] });
  store.saveAssetText(owner, screenshotAsset.id, 'macos-vision', '截图文字：蓝莓酸奶订单 42 元');
  const pdfAsset = store.createAsset(owner, { filename: '海雾手记.txt', mimeType: 'text/plain', bytes: Buffer.from('青石湾民宿预订确认，附赠《海雾手记》。') });
  const pdf = add('pdf', '附件归档', { kind: 'file', assets: [pdfAsset] });
  const place = add('place', '傍晚风很大，绕着堤岸走了一圈。');
  store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)').run(owner, place.id, 'captured', 'osm:node/9',
    JSON.stringify({ id: 'osm:node/9', label: '青石湾', aliases: ['青石湾'] }), JSON.stringify(['青石湾']));
  const old = add('old', '去年冬天办理了年度证件更新。', { captured_at: '2026-11-15T01:00:00Z' });
  add('peer', '林晚秋 桂花拿铁 隔壁账号标记', {}, peer);
  add('unrelated', '周末在家整理书架。');
  const clueNow = Date.now();
  const recentClue = add('recentClue', '周末海边看潮。', { captured_at: new Date(clueNow - 3600_000).toISOString() });
  const oldClue = add('oldClue', '周末海边看潮。', { captured_at: new Date(clueNow - 15 * 86400000).toISOString() });
  const traditionalCard = add('traditionalCard', '整理記憶卡備份。');
  const simplifiedCard = add('simplifiedCard', '整理记忆卡备份。');
  const libraryRecent = add('libraryRecent', '圖書館借閱清單。', { captured_at: new Date(Date.now() - 3600_000).toISOString(), tags: ['#library'] });
  const libraryOld = add('libraryOld', '图书馆借阅清单。', { captured_at: new Date(Date.now() - 15 * 86400000).toISOString(), tags: ['#library'] });
  const dated = add('dated', '合成日期笔记。', { captured_at: '2026-11-15T08:00:00Z' });
  const planned = add('planned', '计划在 2026-11-11 露营。', { captured_at: '2027-01-18T01:00:00Z' });
  const placeMeta = add('placeMeta', '傍晚在堤边散步。', { captured_at: '2027-01-18T02:00:00Z', meta: { capture_context: { place_text: '青石湾' } } });
  const aliasPlacePhoto = add('aliasPlacePhoto', '林晚秋拍的海边照片。', { kind: 'image', captured_at: '2027-01-18T03:00:00Z', meta: { capture_context: { place_text: '青石湾' } } });

  const contacts = store.library.contacts;
  store.library.collections.settings(owner, { mode: 'read' });
  const blank = { alias: '', tags: [], relationship: '', company: '', email: '', phone: '', notes: '' };
  contacts.decide(owner, 'save', { profile: { ...blank, name: '林晚秋', alias: '阿晚', relationship: '书友', notes: '喜欢桂花拿铁，住在青石湾附近。' } }, randomUUID());
  contacts.decide(owner, 'save', { profile: { ...blank, name: '周景明', relationship: '同事', notes: '喜欢摄影，借给我推车。' } }, randomUUID());
  contacts.decide(owner, 'save', { profile: { ...blank, name: '沈青', alias: '小满', notes: '书友群里的朋友。' } }, randomUUID());
  contacts.decide(owner, 'save', { profile: { ...blank, name: '陆遥', alias: '小满', notes: '摄影课同学。' } }, randomUUID());
  const directoryRows = contacts.identities(owner);

  function summarize(rows) {
    let hit = 0, total = 0, returned = 0, extra = 0, positive = 0, complete = 0, negatives = 0, negativeClean = 0;
    for (const row of rows) {
      const found = new Set(row.found);
      total += row.expected.length;
      returned += found.size;
      hit += row.expected.filter(key => found.has(key)).length;
      extra += [...found].filter(key => !row.expected.includes(key)).length;
      if (row.expected.length) { positive++; if (row.expected.every(key => found.has(key))) complete++; }
      else { negatives++; if (!found.size) negativeClean++; }
    }
    const round = value => Math.round(value * 10000) / 10000;
    return { hit, total, returned, extra, positive, complete, negatives, negative_clean: negativeClean,
      recall: round(hit / Math.max(1, total)), precision: round(returned ? hit / returned : 1),
      complete_rate: round(complete / Math.max(1, positive)), negative_clean_rate: negatives ? round(negativeClean / negatives) : 1 };
  }
  function percentile(values, p) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b), index = (sorted.length - 1) * p;
    const low = Math.floor(index), high = Math.ceil(index);
    return Math.round((sorted[low] + (sorted[high] - sorted[low]) * (index - low)) * 100) / 100;
  }
  function lane(name, cases, search, expectedKeys) {
    const samples = [], results = [];
    for (const row of cases) {
      const started = performance.now();
      const found = search(row);
      samples.push(performance.now() - started);
      const expected = expectedKeys(row);
      const foundKeys = [...new Set(found)];
      results.push({ type: row.type ?? row.query, query: row.query, expected, found: foundKeys });
    }
    const summary = summarize(results.map(row => ({ expected: row.expected, found: row.found })));
    return { name, ...summary, toolCalls: cases.length, modelCalls: 0,
      latency_ms: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), samples: samples.length }, results };
  }
  function labelSearch(query, mode, extra = {}) {
    const result = tools.execute(owner, 'tormie_notes_search', { query, mode, limit: 5, ...extra }, { scope: { kind: 'library' }, inlineSearch: true, budget: 16384 });
    return result.items.map(item => notes.get(item.ref.record_id)).filter(Boolean);
  }
  const noteCases = [
    { type: '原词', query: '松风堤', expected: ['run'] },
    { type: '概念', query: 'sleep quality', expected: ['sleep'] },
    { type: '概念', query: 'new role', expected: ['career'] },
    { type: '多概念', query: 'ferry delay', expected: ['ferry'] },
    { type: '别名', query: '阿晚 摄影集', expected: ['voice'] },
    { type: '关系', query: '书友 桂花拿铁', expected: ['run'] },
    { type: '地点', query: '青石湾 风很大', expected: ['place'] },
    { type: '媒体转写', query: '语音 摄影集', expected: ['voice'] },
    { type: '媒体图片', query: '照片 蓝莓酸奶', expected: ['screenshot'] },
    { type: '附件正文', query: '预订确认', expected: ['pdf'] },
    { type: 'OCR正文', query: '蓝莓酸奶', expected: ['screenshot'] },
    { type: '时间范围', query: '证件', expected: ['old'], filters: { captured_at: { gte: '2026-11-01T00:00:00Z', lt: '2026-12-01T00:00:00Z' } } },
    { type: '负例锚点', query: 'budgeting coffee', expected: [] },
    { type: '歧义别名', query: '小满 胶片', expected: [] },
    { type: '其他账号', query: '隔壁账号标记', expected: [] },
    { type: '时间线索', query: '最近7天 海边', expected: ['recentClue'] },
    { type: '时间线索近几天', query: '最近几天 海边', expected: ['recentClue'] },
    { type: '时间线索英文', query: 'last few days 海边', expected: ['recentClue'] },
    { type: '繁简', query: '记忆卡', expected: ['traditionalCard', 'simplifiedCard'] },
    { type: '时间线索繁简', query: '最近7天 图书馆', expected: ['libraryRecent'] },
    { type: '显式日期', query: '2026-11-15 合成日期', expected: ['dated'] },
    { type: '显式日期正文回退', query: '2026-11-11 露营', expected: ['planned'] },
    { type: '采集地点元数据', query: '青石湾 散步', expected: ['placeMeta'] },
    { type: '别名地点媒体', query: '阿晚 青石湾 照片', expected: ['aliasPlacePhoto'] }
  ];
  const noteLiteral = lane('notes.literal', noteCases, row => labelSearch(row.query, 'literal', row.filters ? { filters: row.filters } : {}), row => row.expected);
  const noteAuto = lane('notes.auto', noteCases, row => labelSearch(row.query, 'auto', row.filters ? { filters: row.filters } : {}), row => row.expected);
  const noteHybrid = lane('notes.hybrid', noteCases, row => labelSearch(row.query, 'hybrid', row.filters ? { filters: row.filters } : {}), row => row.expected);
  const noteTimeMiss = lane('notes.time_mismatch', [{ query: '证件', expected: [] }],
    row => labelSearch(row.query, 'hybrid', { filters: { captured_at: { gte: '2027-01-01T00:00:00Z', lt: '2027-02-01T00:00:00Z' } } }), row => row.expected);

  const listCases = [
    { query: 'budgeting', expected: ['budget'] },
    { query: 'see a doctor', expected: ['sick'] },
    { query: 'moving house', expected: ['move'] },
    { query: 'ferry delay', expected: ['ferry'] },
    { query: 'budgeting coffee', expected: [] },
    { query: '最近7天 海边', expected: ['recentClue'] },
    { query: '記憶卡', expected: ['traditionalCard', 'simplifiedCard'] },
    { query: '最近7天 图书馆', expected: ['libraryRecent'] },
    { query: '图书馆', tag: '#library', expected: ['libraryRecent', 'libraryOld'] },
    { query: '2026-11-15 合成日期', expected: ['dated'] }
  ];
  const listSearch = (match, row) => store.listRecords(owner, { q: row.query, match, limit: 20, ...(row.tag ? { tag: row.tag } : {}) }).records.map(record => notes.get(record.id)).filter(Boolean);
  const listKeyword = lane('list.keywords', listCases, row => listSearch('keywords', row), row => row.expected);
  const listLiteral = lane('list.literal', listCases, row => listSearch('literal', row), row => row.expected);

  const peopleCases = [
    { type: '别名', query: '阿晚', expected: ['林晚秋'] },
    { type: '原名', query: '林晚秋', expected: ['林晚秋'] },
    { type: '多条件', query: '摄影 同事', expected: ['周景明'] },
    { type: '关系记忆', query: '书友 桂花拿铁', expected: ['林晚秋'] },
    { type: '无此记录', query: '咖啡', expected: [] }
  ];
  const people = lane('people', peopleCases, row => contacts.search(owner, { query: row.query }).items.map(item => item.profile.name), row => row.expected);
  const ambiguousAliasResolved = aliasQueryPlan('小满 胶片', directoryRows)?.alternate ?? null;

  const memoryItems = [
    { id: 'm1', title: '青石湾周末', text: '阿晚推荐周末去青石湾旅行，带《海雾手记》。' },
    { id: 'm2', title: '预算复盘', text: '三月房租和预算需要重新安排。' },
    { id: 'm3', title: '睡眠', text: '最近失眠，晚上睡得不好。' },
  ];
  const memoryCases = [
    { query: 'travel', expected: ['m1'] },
    { query: '林晚秋', expected: ['m1'] },
    { query: 'sleep quality', expected: ['m3'] },
    { query: 'budgeting coffee', expected: [] },
  ];
  const memory = lane('memory', memoryCases, row => searchCuratedMemory(memoryItems, row.query, { aliasDirectory: directoryRows }).map(item => item.id), row => row.expected);

  const historyStore = {
    directory: '/synthetic-holdout', data: {
      runs: [],
      threads: [
        { id: 't1', agentId: 'pi', title: '季度预算复盘', messages: [
          { id: 'u1', role: 'user', status: 'complete', text: '下个月房租和记账要重新安排，预算先控制住。', at: '2027-01-10T10:00:00Z' },
          { id: 'u2', role: 'user', status: 'complete', text: '周末去青石湾坐渡轮，顺便买桂花拿铁。', at: '2027-02-02T10:00:00Z' },
        ] },
        { id: 't2', agentId: 'pi', title: '健康安排', messages: [
          { id: 'u3', role: 'user', status: 'complete', text: '最近总是失眠，晚上睡不好。', at: '2027-01-20T10:00:00Z' },
        ] },
        { id: 't3', agentId: 'pi', title: '規劃討論', messages: [
          { id: 'u4', role: 'user', status: 'complete', text: 'Synthetic 最近討論規劃與行程。', at: new Date(Date.now() - 3600_000).toISOString() },
          { id: 'u5', role: 'user', status: 'complete', text: 'Synthetic 早期討論規劃與行程。', at: new Date(Date.now() - 15 * 86400000).toISOString() },
        ] },
      ]
    }
  };
  const localCases = [
    { query: 'budgeting', expected: ['u1'] },
    { query: 'sleep quality', expected: ['u3'] },
    { query: '渡轮', expected: ['u2'] },
    { query: 'budgeting coffee', expected: [] },
    { query: undefined, since: '2027-01-01T00:00:00Z', until: '2027-02-01T00:00:00Z', expected: ['u1', 'u3'] },
    { query: '最近7天 规划', timezone: 'UTC', expected: ['u4'] },
    { query: '最近7天 雪山', timezone: 'UTC', expected: [] },
  ];
  const localConversations = lane('local.conversations', localCases, row => {
    const args = {
      limit: 10,
      ...(row.query !== undefined ? { query: row.query } : {}),
      ...(row.timezone ? { timezone: row.timezone } : {}),
      ...(row.since ? { since: row.since } : {}),
      ...(row.until ? { until: row.until } : {}),
    };
    return readLocalConversationTool(historyStore, 'tormie_conversations_search', args).matches.map(item => item.message_id).filter(Boolean);
  }, row => row.expected);
  const libraryCases = [
    { type: '时间线索', question: '最近7天 图书馆', expected: ['libraryRecent'] },
    { type: '繁简', question: '图书馆', expected: ['libraryRecent', 'libraryOld'] },
    { type: '负例', question: '最近7天 博物馆', expected: [] },
  ];
  const libraryRecall = lane('library.recall', libraryCases, row => store.library.recall(owner, { question: row.question, timezone: 'UTC' }).evidence.map(item => notes.get(item.source?.record_id)).filter(Boolean), row => row.expected);

  const offlineRecords = [
    { id: 'o1', text: '整理三月开销：预算表。' },
    { id: 'o2', text: '材料', assets: [{ id: 'oa1', filename: '预算报告.pdf' }, { id: 'oa2', filename: '旅行清单.txt', derived_text: '海风与日落' }] },
    { id: 'o3', text: '随手记', kind: 'audio', meta: { text_layer: 'original_text', transcript: { text: '季度预算复盘', derived: true, provider: 'doubao' } } },
    { id: 'o4', text: '周末', kind: 'image', assets: [{ id: 'oa4', filename: '发票照片.jpg' }] },
    { id: 'o5', text: '傍晚绕着水岸走了一圈，风很大。', meta: { capture_context: { selected_place: { id: 'osm:node/5', label: '月牙湾公园', detail: '南岸步道', category: 'park', aliases: ['月牙湾绿地'] } } } },
    { id: 'o6', text: '出差整理材料。', meta: { capture_context: { place: { city: '临川', district: '东湖区' } } } },
    { id: 'o7', text: '周末海边看潮。', captured_at: new Date(Date.now() - 3600_000).toISOString() },
    { id: 'o8', text: '周末海边看潮。', captured_at: new Date(Date.now() - 15 * 86400000).toISOString() },
    { id: 'o9', text: '整理記憶卡備份。' },
    { id: 'o10', text: '整理记忆卡备份。' },
    { id: 'o11', text: '圖書館借閱清單。', captured_at: new Date(Date.now() - 3600_000).toISOString() },
    { id: 'o12', text: '图书馆借阅清单。', captured_at: new Date(Date.now() - 15 * 86400000).toISOString() },
    { id: 'o13', text: '合成日期笔记。', captured_at: '2026-11-15T08:00:00Z' },
  ];
  const offlineCases = [
    { query: '预算报告', expected: ['o2'] },
    { query: 'budgeting', expected: ['o1', 'o2', 'o3'] },
    { query: 'trip', expected: ['o2'] },
    { query: '语音 budgeting', expected: ['o3'] },
    { query: '照片 发票', expected: ['o4'] },
    { query: 'budgeting coffee', expected: [] },
    { query: '月牙湾绿地 傍晚', expected: ['o5'] },
    { query: '南岸步道', expected: ['o5'] },
    { query: '临川 出差', expected: ['o6'] },
    { query: '预算 复盘', expected: ['o3'] },
    { query: '语音 季度 复盘', expected: ['o3'] },
    { query: '临川 预算', expected: [] },
    { query: '最近7天 海边', expected: ['o7'] },
    { query: '最近7天 雪山', expected: [] },
    { query: '记忆卡', expected: ['o9', 'o10'] },
    { query: '記憶卡', expected: ['o9', 'o10'] },
    { query: '最近7天 图书馆', expected: ['o11'] },
    { query: '图书馆', expected: ['o11', 'o12'] },
    { query: '2026-11-15 合成日期', expected: ['o13'] },
  ];
  const macOffline = lane('mac.offline', offlineCases, row => searchRecords(offlineRecords, { query: row.query }).map(record => record.id), row => row.expected);
  const timeRange = lane('conversations.time_window', [{ query: 'budgeting', expected: ['u1'] }], row => {
    const args = { query: row.query, since: '2027-01-01T00:00:00Z', until: '2027-02-01T00:00:00Z', limit: 10 };
    return readLocalConversationTool(historyStore, 'tormie_conversations_search', args).matches.map(item => item.message_id).filter(Boolean);
  }, row => row.expected);

  assert.equal(ambiguousAliasResolved, null, 'Ambiguous aliases must not resolve');
  console.log(JSON.stringify({
    synthetic: true, holdoutStyle: true, generatedAt: new Date().toISOString(),
    scorecard: { notes: { literal: noteLiteral, auto: noteAuto, hybrid: noteHybrid, time_mismatch: noteTimeMiss },
      list: { literal: listLiteral, keywords: listKeyword }, people, memory, localConversations, libraryRecall,
      macOffline, timeRange, ambiguousAliasResolved },
    lanes: { noteLiteral, noteAuto, noteHybrid, noteTimeMiss, listLiteral, listKeyword, people, memory, localConversations, libraryRecall, macOffline, timeRange }
  }, null, 2));
} finally {
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
