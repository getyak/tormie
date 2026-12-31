// Scenario-derived retrieval benchmark with realistic multi-domain personal
// notebook usage. All content is synthetic and privacy-safe; no account data,
// credentials or remote providers are used. It is intentionally larger and more
// varied than the small holdout fixture so retrieval changes are measured on
// everyday workflows, not isolated feature probes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuration } from '../../server/config.mjs';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { SemanticIndex } from '../../server/semantic-index.mjs';
import { LibraryPages } from '../../server/library-pages.mjs';
import { pageTools } from '../../packages/knowledge/page-tools.mjs';
import { searchCuratedMemory } from '../../server/memory-search.mjs';
import { readLocalConversationTool } from '../../apps/macos-prototype/local-conversation-reader.mjs';

const directory = mkdtempSync(join(tmpdir(), 'tormie-retrieval-scenarios-'));
const store = new Store(directory);
try {
  store.library = new Library(store);
  const tools = new CardTools(store);
  const owner = store.createUser('scenario-owner@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('scenario-peer@example.invalid', 'synthetic-password').id;
  const notes = new Map();
  let sequence = 0;
  const defaultDay = index => {
    const day = new Date(Date.UTC(2026, 5, 1) + index * 86400000);
    return day.toISOString().replace('T00:00:00.000Z', 'T01:00:00Z');
  };
  function add(key, scenario, text, extra = {}, user = owner) {
    const record = store.createRecord(user, {
      text,
      captured_at: extra.captured_at ?? defaultDay(++sequence),
      ...(extra.kind ? { kind: extra.kind } : {}),
      ...(extra.tags ? { tags: extra.tags } : {}),
      ...(extra.meta ? { meta: extra.meta } : {}),
      ...(extra.assets ? { assets: extra.assets } : {}),
    }, randomUUID());
    if (user === owner) notes.set(record.id, key);
    return record;
  }
  function asset(filename, mimeType, content, derived) {
    const created = store.createAsset(owner, { filename, mimeType, bytes: Buffer.from(content) });
    if (derived) store.saveAssetText(owner, created.id, 'synthetic-test', derived);
    return created;
  }
  const now = Date.now();
  const recentAt = new Date(now - 3600_000).toISOString();
  const oldAt = new Date(now - 15 * 86400000).toISOString();

  // Work and release planning.
  add('workRetro', 'work', '季度复盘：预算方案已经定稿，下周一发布上线。', { captured_at: '2026-12-08T02:00:00Z', tags: ['#work'] });
  add('workBudget', 'work', '和财务核对预算表，差旅报销单还缺发票。', { captured_at: '2026-12-09T02:00:00Z', tags: ['#work'] });
  add('workMeetingVoice', 'work', '项目会议录音', {
    captured_at: '2026-12-10T02:00:00Z', kind: 'audio', tags: ['#work'],
    meta: { text_layer: 'original_text', transcript: { text: '项目复盘：预算方案下周发布，预算表发给周景明。', derived: true, provider: 'synthetic' } }
  });
  add('workDeadline', 'work', '产品发布定在 2026-12-18，发布前完成回归测试。', { captured_at: '2026-12-12T02:00:00Z', tags: ['#work'] });
  add('workInterview', 'work', '明天有个工作面试，要准备自我介绍。', { captured_at: '2026-12-14T02:00:00Z', tags: ['#career'] });
  add('workCareer', 'work', '决定跳槽，换一份新工作，先更新简历。', { captured_at: '2026-12-15T02:00:00Z', tags: ['#career'] });
  add('workReview', 'work', '绩效沟通：明年想尝试带项目。', { captured_at: '2026-12-16T02:00:00Z', tags: ['#work'] });
  add('workMentor', 'work', '陈老师建议我把复盘写成公开文章。', { captured_at: '2026-12-17T02:00:00Z', tags: ['#work'] });
  add('workOldColleague', 'work', '许工换了新工作，约我下个月喝咖啡。', { captured_at: '2026-12-18T02:00:00Z', tags: ['#work'] });
  add('workDoc', 'work', '附件归档', {
    captured_at: '2026-12-19T02:00:00Z', kind: 'file', tags: ['#work'],
    assets: [asset('工作交接清单.txt', 'text/plain', '交接清单：账号权限、预算表模板、发布流程。', '交接清单：账号权限、预算表模板、发布流程。')]
  });
  add('videoDemo', 'work', '产品演示录屏', {
    captured_at: '2026-12-20T02:00:00Z', kind: 'video', tags: ['#work'],
    meta: { text_layer: 'original_text', transcript: { text: '产品演示录屏：预算方案发布流程走查。', derived: true, provider: 'synthetic' } }
  });

  // Home and everyday errands.
  add('rent', 'home', '房东说下个月房租涨了，要重新记账。', { captured_at: '2026-11-20T02:00:00Z', tags: ['#home'] });
  add('rentContract', 'home', '租房合同续签到明年六月，需要提前一个月确认。', { captured_at: '2026-11-22T02:00:00Z', tags: ['#home'] });
  add('move', 'home', '周末搬家，周景明借了推车，还送了一个陶瓷罐。', { captured_at: '2026-11-28T02:00:00Z', tags: ['#home'] });
  add('expense', 'home', '弄坏了陶瓷盖子，花了三百五。', { captured_at: '2026-11-29T02:00:00Z', tags: ['#home'] });
  add('repair', 'home', '冰箱坏了，维修师傅上门换压缩机，花了 480 元，收据放在附件。', {
    captured_at: '2026-11-30T02:00:00Z', kind: 'image', tags: ['#home'],
    assets: [asset('维修收据.png', 'image/png', 'synthetic repair receipt', '维修收据：冰箱压缩机 480 元')]
  });
  add('grocery', 'home', '本周买菜和日用品记了账：牛奶、鸡蛋、青菜。', { captured_at: '2026-12-01T02:00:00Z', tags: ['#home'] });
  add('bill', 'home', '电费账单 186 元，记得月底前缴。', { captured_at: '2026-12-02T02:00:00Z', tags: ['#home'] });
  add('recipe', 'home', '周末做了番茄牛腩，牛腩要炖一个小时。', { captured_at: '2026-12-03T02:00:00Z', tags: ['#food'] });
  add('gift', 'home', '朋友生日我准备了伴手礼，还写了卡片。', { captured_at: '2026-12-04T02:00:00Z', tags: ['#life'] });
  add('sisterBirthday', 'home', '苏苏生日是下周三，准备送她一本相册。', { captured_at: '2026-12-05T02:00:00Z', tags: ['#family'] });

  // Health and appointments.
  add('sleep', 'health', '最近晚上总是失眠，凌晨三点还睡不着。', { captured_at: '2026-11-18T02:00:00Z', tags: ['#health'] });
  add('sleep2', 'health', '连续几天睡不好，白天没精神。', { captured_at: '2026-11-19T02:00:00Z', tags: ['#health'] });
  add('medical', 'health', '明天去诊所挂号，牙有点疼。', { captured_at: '2026-11-25T02:00:00Z', tags: ['#health'] });
  add('dental', 'health', '牙医说智齿要拔，预约在 2026-12-22 上午。', { captured_at: '2026-12-06T02:00:00Z', tags: ['#health'] });
  add('annualCheck', 'health', '年度体检报告出来了，血脂偏高，要多运动。', { captured_at: '2026-12-07T02:00:00Z', tags: ['#health'] });
  add('vaccine', 'health', '流感疫苗打完，手臂酸痛两天。', { captured_at: '2026-12-11T02:00:00Z', tags: ['#health'] });
  add('workout', 'health', '林晚秋约我周末晨跑，沿着松风堤跑了五公里。', { captured_at: '2026-12-13T02:00:00Z', tags: ['#health', '#run'] });
  add('doctorContact', 'health', '赵医生提醒我少吃夜宵。', { captured_at: '2026-12-14T02:00:00Z', tags: ['#health'] });

  // Travel, places, media and attachments.
  add('ferry', 'travel', '青石湾的渡轮晚点两小时，只好改坐慢船。', { captured_at: '2026-10-05T02:00:00Z', tags: ['#travel'] });
  add('travelPlan', 'travel', '计划十二月去青岛旅行，想坐渡轮看海。', { captured_at: '2026-10-10T02:00:00Z', tags: ['#travel'] });
  add('tripDelay', 'travel', '航班延误，机场等了三个小时才起飞。', { captured_at: '2026-10-12T02:00:00Z', tags: ['#travel'] });
  add('kyoto', 'travel', '京都旅行想去看红叶，住在鸭川附近。', { captured_at: '2026-10-15T02:00:00Z', tags: ['#travel'] });
  add('placeMeta', 'travel', '傍晚在堤边散步，风很大。', { captured_at: '2026-10-18T02:00:00Z', meta: { capture_context: { place_text: '青石湾' } } });
  add('placeKitchen', 'travel', '青石湾野餐，带了桂花拿铁和相机。', { captured_at: '2026-10-20T02:00:00Z', tags: ['#life'] });
  const placeLinked = add('placeLinked', 'travel', '今天散步很舒服，没有记住地点。', { captured_at: '2026-10-22T02:00:00Z' });
  store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)').run(
    owner, placeLinked.id, 'captured', 'osm:node/301',
    JSON.stringify({ id: 'osm:node/301', label: '云栖公园', aliases: ['云栖公园', '云栖绿地'] }),
    JSON.stringify(['云栖公园', '云栖绿地', 'yunqi'])
  );
  add('placeDetail', 'travel', '傍晚沿着湖畔步道散步。', {
    captured_at: '2026-10-24T02:00:00Z',
    meta: { capture_context: { selected_place: { id: 'osm:node/302', label: '云栖公园', detail: '湖畔步道', category: 'park', aliases: ['云栖绿地'], latitude: 31.2, longitude: 121.4, precision: 'place' } } }
  });
  add('cityTrip', 'travel', '临时出差行程。', { captured_at: '2026-10-26T02:00:00Z', meta: { capture_context: { place: { city: '杭州', district: '西湖区' } } } });
  add('oldPlace', 'travel', '老码头的清晨很安静，渔船刚回来。', { captured_at: '2026-10-28T02:00:00Z' });
  add('sfPlace', 'travel', '松风堤下修路，暂时不能骑车。', { captured_at: '2026-10-30T02:00:00Z' });
  add('photoOldWharf', 'travel', '码头照片', {
    captured_at: '2026-11-01T02:00:00Z', kind: 'image',
    meta: { capture_context: { place_text: '老码头' } },
    assets: [asset('老码头照片.jpg', 'image/jpeg', 'synthetic image', '老码头 渡轮 清晨')]
  });
  add('photoQing', 'travel', '林晚秋拍的海边照片。', { captured_at: '2026-11-02T02:00:00Z', kind: 'image', meta: { capture_context: { place_text: '青石湾' } } });
  add('audioQing', 'travel', '公园录音备忘', {
    captured_at: '2026-11-03T02:00:00Z', kind: 'audio',
    meta: { capture_context: { selected_place: { id: 'osm:node/302', label: '云栖公园', detail: '湖畔步道', category: 'park', aliases: ['云栖绿地'] } }, text_layer: 'original_text', transcript: { text: '在云栖公园录的备忘：周六野餐带相机。', derived: true, provider: 'synthetic' } }
  });
  add('photoReceipt', 'travel', '收据照片', {
    captured_at: '2026-11-04T02:00:00Z', kind: 'image',
    meta: { capture_context: { place_text: '老码头' } },
    assets: [asset('发票照片.jpg', 'image/jpeg', 'synthetic image', '发票号码 8821 金额 316 元 云栖书店')]
  });
  add('bookingFile', 'travel', '附件归档', {
    captured_at: '2026-11-05T02:00:00Z', kind: 'file',
    assets: [asset('青石湾民宿预订确认.txt', 'text/plain', '青石湾民宿预订确认，附赠海雾手记。', '青石湾民宿预订确认，附赠海雾手记。')]
  });
  add('travelExpense', 'work', '差旅附件', {
    captured_at: '2026-11-06T02:00:00Z', kind: 'file', tags: ['#work'],
    assets: [asset('差旅报销单.pdf', 'application/pdf', '%PDF-1.4 synthetic', '差旅报销：青岛渡轮票 120 元，酒店 680 元。')]
  });
  add('yogurtPhoto', 'travel', '一张截图', {
    captured_at: '2026-11-08T02:00:00Z', kind: 'image',
    assets: [asset('receipt.png', 'image/png', 'synthetic image', '截图文字：蓝莓酸奶订单 42 元')]
  });
  add('wharfWalk', 'travel', '林晚秋在老码头拍了几张照片。', { captured_at: '2026-11-07T02:00:00Z', kind: 'image', meta: { capture_context: { place_text: '老码头' } } });
  add('ticketPhoto', 'travel', '复映票照片', {
    captured_at: '2027-01-05T02:00:00Z', kind: 'image', tags: ['#movies'],
    assets: [asset('复映票.jpg', 'image/jpeg', 'synthetic image', '《千与千寻》复映票 2026-12-20')]
  });

  // Relationships and personal interests.
  add('filmPlan', 'media', '想看《千与千寻》，小林推荐的。', { captured_at: '2026-09-05T02:00:00Z', tags: ['#movies'] });
  add('filmView', 'media', 'Spirited Away 看过了，配乐很喜欢。', { captured_at: '2026-09-06T02:00:00Z', tags: ['#movies'] });
  add('princePlan', 'media', '想读《小王子》英文版。', { captured_at: '2026-09-07T02:00:00Z', tags: ['#reading'] });
  add('princeDone', 'media', 'The Little Prince 读完了，最喜欢狐狸那段。', { captured_at: '2026-09-08T02:00:00Z', tags: ['#reading'] });
  add('bladePlan', 'media', '重看《银翼杀手》，喜欢雨夜霓虹。', { captured_at: '2026-09-09T02:00:00Z', tags: ['#movies'] });
  add('bladeDone', 'media', 'Blade Runner 2049 看完了，摄影很美。', { captured_at: '2026-09-10T02:00:00Z', tags: ['#movies'] });
  add('bookHaze', 'media', '林晚秋推荐《海雾手记》，说适合冬天读。', { captured_at: '2026-09-11T02:00:00Z', tags: ['#reading'] });
  add('tea', 'relationships', '林晚秋喜欢桂花拿铁，跑完常去桥头那家茶馆。', { captured_at: '2026-09-12T02:00:00Z', tags: ['#people'] });
  add('voiceGift', 'relationships', '周六录音', {
    captured_at: '2026-09-13T02:00:00Z', kind: 'audio',
    meta: { text_layer: 'original_text', transcript: { text: '记得给林晚秋带一本摄影集，周六在青石湾野餐。', derived: true, provider: 'synthetic' } }
  });
  add('runTang', 'relationships', '和跑友唐宁沿着海边跑了五公里。', { captured_at: '2026-09-14T02:00:00Z', tags: ['#people'] });
  add('classmate', 'relationships', '顾同学问我借胶片相机。', { captured_at: '2026-09-15T02:00:00Z', tags: ['#people'] });
  add('neighbor', 'relationships', '沈青帮我收了快递。', { captured_at: '2026-09-16T02:00:00Z', tags: ['#people'] });
  add('photoClub', 'relationships', '陆遥也来上摄影课，借了胶片。', { captured_at: '2026-09-17T02:00:00Z', tags: ['#people'] });
  add('sister', 'relationships', '苏苏说周末回家吃饭。', { captured_at: '2026-09-18T02:00:00Z', tags: ['#family'] });
  add('mentorNote', 'relationships', '陈老师建议我把复盘写成公开文章。', { captured_at: '2026-09-19T02:00:00Z', tags: ['#people'] });

  // Dated, traditional/simplified and recent notes.
  add('traditional', 'text', '整理記憶卡備份。', { captured_at: '2026-08-01T02:00:00Z', tags: ['#tech'] });
  add('simplified', 'text', '整理记忆卡备份。', { captured_at: '2026-08-02T02:00:00Z', tags: ['#tech'] });
  add('dated', 'text', '合成日期笔记：办理年度证件更新。', { captured_at: '2026-11-15T08:00:00Z', tags: ['#life'] });
  add('planned', 'text', '计划在 2026-11-11 露营。', { captured_at: '2027-01-18T02:00:00Z', tags: ['#life'] });
  add('recentClue', 'text', '周末海边看潮。', { captured_at: recentAt });
  add('oldClue', 'text', '周末海边看潮。', { captured_at: oldAt });

  // Everyday noise makes retrieval precision meaningful.
  const noise = [
    '楼下新开了面包店，早上排队的人很多。',
    '会议改到三点，记得带笔记本。',
    '快递到了丰巢，取件码已经发到手机。',
    '周末整理书架，把旧杂志装进纸箱。',
    '给妈妈打电话，问她最近睡得怎么样。',
    '换季衣服收纳，把冬装拿出来晒一晒。',
    '电脑更新系统，重启后需要重新登录。',
    '周六看了映后谈，影院人不多。',
    '洗衣液和纸巾快用完了，周末补货。',
    '朋友推荐了一家新开的面馆，下次去试试。'
  ];
  noise.forEach((text, index) => add('noise' + (index + 1), 'noise', text, { captured_at: '2026-06-' + String(index + 5).padStart(2, '0') + 'T02:00:00Z' }));
  add('deleted', 'noise', '松风堤 野餐 已删除标记。', { captured_at: '2026-07-01T02:00:00Z' });
  store.deleteRecord(owner, [...notes].find(([, key]) => key === 'deleted')[0], { expected_version: 1 }, randomUUID());
  add('peer', 'noise', '林晚秋 桂花拿铁 隔壁账号标记。', { captured_at: '2026-07-02T02:00:00Z' }, peer);

  const contacts = store.library.contacts;
  store.library.collections.settings(owner, { mode: 'read' });
  const blank = { alias: '', tags: [], relationship: '', company: '', email: '', phone: '', notes: '' };
  const saveContact = (name, alias, relationship, notes) =>
    contacts.decide(owner, 'save', { profile: { ...blank, name, alias, relationship, notes } }, randomUUID());
  saveContact('林晚秋', '阿晚', '书友', '喜欢桂花拿铁，推荐了《海雾手记》。');
  saveContact('唐宁', '糖糖', '跑友', '周末晨跑搭档。');
  saveContact('周景明', '老周', '摄影搭子', '同事，摄影搭子，搬家时借过推车。');
  saveContact('苏禾', '苏苏', '家人', '妹妹，喜欢相册。');
  saveContact('陈默', '陈老师', '老师', '写作指导，建议把复盘公开发表。');
  saveContact('许知远', '许工', '前同事', '换了新工作，约我聊新项目。');
  saveContact('沈青', '小满', '邻居', '帮忙收快递。');
  saveContact('陆遥', '小满', '摄影课同学', '摄影课同学，借过胶片。');
  saveContact('赵川', '赵医生', '家庭医生', '提醒规律作息。');
  saveContact('顾言', '', '大学同学', '喜欢胶片相机。');
  const directoryRows = contacts.identities(owner);

  function summarize(rows) {
    let hit = 0, total = 0, returned = 0, extra = 0, positive = 0, complete = 0, negatives = 0, negativeClean = 0;
    const categories = {};
    for (const row of rows) {
      const found = new Set(row.found);
      total += row.expected.length;
      returned += found.size;
      hit += row.expected.filter(key => found.has(key)).length;
      extra += [...found].filter(key => !row.expected.includes(key)).length;
      if (row.expected.length) { positive++; if (row.expected.every(key => found.has(key))) complete++; }
      else { negatives++; if (!found.size) negativeClean++; }
      const bucket = categories[row.category ?? 'general'] ??= { hit: 0, total: 0, returned: 0, extra: 0, complete: 0, positive: 0, negativeClean: 0, negatives: 0 };
      bucket.total += row.expected.length; bucket.returned += found.size;
      bucket.hit += row.expected.filter(key => found.has(key)).length;
      bucket.extra += [...found].filter(key => !row.expected.includes(key)).length;
      if (row.expected.length) { bucket.positive++; if (row.expected.every(key => found.has(key))) bucket.complete++; }
      else { bucket.negatives++; if (!found.size) bucket.negativeClean++; }
    }
    const round = value => Math.round(value * 10000) / 10000;
    const ratios = bucket => ({
      recall: round(bucket.hit / Math.max(1, bucket.total)),
      precision: round(bucket.returned ? bucket.hit / bucket.returned : bucket.total ? 0 : 1),
      complete_rate: bucket.positive ? round(bucket.complete / bucket.positive) : null,
      negative_clean_rate: bucket.negatives ? round(bucket.negativeClean / bucket.negatives) : null,
      ...bucket
    });
    return { ...ratios({ hit, total, returned, extra, complete, positive, negativeClean, negatives }),
      categories: Object.fromEntries(Object.entries(categories).map(([name, bucket]) => [name, ratios(bucket)])) };
  }
  const percentile = (values, p) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b), index = (sorted.length - 1) * p;
    const low = Math.floor(index), high = Math.ceil(index);
    return Math.round((sorted[low] + (sorted[high] - sorted[low]) * (index - low)) * 100) / 100;
  };
  function lane(name, cases, search, expectedKeys) {
    const samples = [], results = [];
    for (const row of cases) {
      const started = performance.now();
      const found = search(row);
      samples.push(performance.now() - started);
      const expected = expectedKeys(row);
      results.push({ type: row.type ?? row.query, category: row.category ?? 'general', query: row.query, expected, found: [...new Set(found)] });
    }
    return { name, ...summarize(results), latency_ms: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), samples: samples.length },
      toolCalls: cases.length, modelCalls: 0, results };
  }
  function noteKey(id) {
    assert.ok(notes.has(id), 'A search returned a record outside the synthetic owner corpus');
    return notes.get(id);
  }
  function noteSearch(query, mode, extra = {}, semantic = null) {
    const result = tools.execute(owner, 'tormie_notes_search', { query, mode, limit: 10, ...extra }, { scope: { kind: 'library' }, inlineSearch: true, budget: 32768, ...(semantic ? { semantic } : {}) });
    return result.items.map(item => noteKey(item.ref.record_id));
  }

  const noteCases = [
    { category: 'literal', type: '原词', query: '松风堤', expected: ['workout', 'sfPlace'] },
    { category: 'concept', type: '概念', query: 'sleep quality', expected: ['sleep', 'sleep2'] },
    { category: 'concept', type: '概念', query: 'new role', expected: ['workCareer'] },
    { category: 'concept', type: '多概念', query: 'ferry delay', expected: ['ferry'] },
    { category: 'concept', type: '零词重叠', query: '替换餐具的开销', expected: ['expense'] },
    { category: 'semantic', type: '语义改写', query: 'how much did the broken lid cost me', expected: ['expense'] },
    { category: 'semantic', type: '跨语言医疗', query: 'annual health check results', expected: ['annualCheck'] },
    { category: 'semantic', type: '英文睡眠', query: 'how did I sleep lately', expected: ['sleep', 'sleep2'] },
    { category: 'semantic', type: '跨语言标题', query: '千与千寻', expected: ['filmPlan', 'filmView', 'ticketPhoto'] },
    { category: 'semantic', type: '跨语言标题', query: 'Spirited Away', expected: ['filmPlan', 'filmView'] },
    { category: 'semantic', type: '跨语言标题', query: '小王子', expected: ['princePlan', 'princeDone'] },
    { category: 'semantic', type: '跨语言标题', query: 'The Little Prince', expected: ['princePlan', 'princeDone'] },
    { category: 'semantic', type: '跨语言标题', query: 'Blade Runner', expected: ['bladePlan', 'bladeDone'] },
    { category: 'semantic', type: '跨语言标题', query: '银翼杀手', expected: ['bladePlan', 'bladeDone'] },
    { category: 'semantic', type: '语义描述', query: 'the bathhouse movie with the girl', expected: ['filmPlan', 'filmView'] },
    { category: 'alias', type: '别名', query: '阿晚', expected: ['workout', 'tea', 'bookHaze', 'voiceGift', 'photoQing', 'wharfWalk'] },
    { category: 'alias', type: '别名多词', query: '阿晚 桂花拿铁', expected: ['tea'] },
    { category: 'relationship', type: '关系', query: '书友 桂花拿铁', expected: ['tea'] },
    { category: 'relationship', type: '关系', query: '摄影搭子 推车', expected: ['move'] },
    { category: 'relationship', type: '关系', query: '跑友 海边', expected: ['runTang'] },
    { category: 'alias-place-media', type: '别名地点媒体', query: '阿晚 青石湾 照片', expected: ['photoQing'] },
    { category: 'alias-place-media', type: '别名地点', query: '阿晚 老码头', expected: ['wharfWalk'] },
    { category: 'place', type: '地点元数据', query: '青石湾 散步', expected: ['placeMeta'] },
    { category: 'place', type: '地点短语', query: '在青石湾野餐', expected: ['voiceGift', 'placeKitchen'] },
    { category: 'place', type: '地点别名', query: '云栖绿地 散步', expected: ['placeLinked', 'placeDetail'] },
    { category: 'place', type: '地点详情', query: '湖畔步道', expected: ['audioQing', 'placeDetail'] },
    { category: 'place', type: '城市出差', query: '杭州 出差', expected: ['cityTrip'] },
    { category: 'place', type: '旅行地点', query: '京都 红叶', expected: ['kyoto'] },
    { category: 'media', type: '媒体转写', query: '语音 摄影集', expected: ['voiceGift'] },
    { category: 'media', type: '媒体图片', query: '照片 蓝莓酸奶', expected: ['yogurtPhoto'] },
    { category: 'media', type: '媒体图片', query: '照片 发票', expected: ['photoReceipt'] },
    { category: 'media', type: '语音预算', query: '语音 预算', expected: ['workMeetingVoice'] },
    { category: 'media', type: '视频演示', query: '视频 演示', expected: ['videoDemo'] },
    { category: 'media', type: '媒体转写', query: '语音 带合照', expected: [] },
    { category: 'media', type: '冲突媒体', query: '语音 照片 预算', expected: [] },
    { category: 'attachment', type: '附件正文', query: '预订确认', expected: ['bookingFile'] },
    { category: 'attachment', type: 'OCR正文', query: '蓝莓酸奶', expected: ['yogurtPhoto'] },
    { category: 'attachment', type: '发票号码', query: '发票号码 8821', expected: ['photoReceipt'] },
    { category: 'attachment', type: '交接清单', query: '交接清单', expected: ['workDoc'] },
    { category: 'attachment', type: '差旅票', query: '渡轮票', expected: ['travelExpense'] },
    { category: 'time', type: '显式日期', query: '2026-11-15 证件', expected: ['dated'] },
    { category: 'time', type: '日期正文回退', query: '2026-11-11 露营', expected: ['planned'] },
    { category: 'time', type: '日期内容', query: '2026-12-20 复映票', expected: ['ticketPhoto'] },
    { category: 'time', type: '时间线索', query: '最近7天 海边', expected: ['recentClue'] },
    { category: 'time', type: '时间线索近几天', query: '最近几天 看潮', expected: ['recentClue'] },
    { category: 'time', type: '时间线索英文', query: 'last few days 海边', expected: ['recentClue'] },
    { category: 'script', type: '繁简', query: '记忆卡', expected: ['traditional', 'simplified'] },
    { category: 'script', type: '繁简', query: '記憶卡', expected: ['traditional', 'simplified'] },
    { category: 'negative', type: '负例概念冲突', query: 'budgeting coffee', expected: [] },
    { category: 'negative', type: '负例歧义别名', query: '小满 胶片', expected: [] },
    { category: 'negative', type: '负例其他账号', query: '隔壁账号标记', expected: [] },
  ];
  const noteAuto = lane('notes.auto', noteCases, row => noteSearch(row.query, 'auto'), row => row.expected);
  const noteHybrid = lane('notes.hybrid', noteCases, row => noteSearch(row.query, 'hybrid'), row => row.expected);
  const noteLiteral = lane('notes.literal', noteCases, row => noteSearch(row.query, 'literal'), row => row.expected);
  let semanticInfo = null, noteSemanticAuto = null, noteSemanticHybrid = null;
  if (process.env.TORMIE_EMBEDDING_URL && process.env.TORMIE_EMBEDDING_MODEL) {
    const { embeddings } = configuration({
      TORMIE_EMBEDDING_URL: process.env.TORMIE_EMBEDDING_URL,
      TORMIE_EMBEDDING_MODEL: process.env.TORMIE_EMBEDDING_MODEL,
      TORMIE_EMBEDDING_MIN_SIMILARITY: process.env.TORMIE_EMBEDDING_MIN_SIMILARITY,
      TORMIE_EMBEDDING_CONTEXT_MIN_SIMILARITY: process.env.TORMIE_EMBEDDING_CONTEXT_MIN_SIMILARITY
    });
    const { min_similarity: threshold, context_min_similarity: contextThreshold } = embeddings;
    const semanticIndex = new SemanticIndex(store, { config: { embeddings: {
      ...embeddings, timeout_ms: 60000, batch_size: 16, sync_limit: 256
    } } });
    const syncStarted = performance.now();
    const sync = await semanticIndex.syncAll(owner);
    const syncMs = Math.round((performance.now() - syncStarted) * 10) / 10;
    const queryCache = new Map(), embedSamples = [];
    for (const query of new Set(noteCases.map(row => row.query))) {
      const started = performance.now();
      const vector = await semanticIndex.queryVector(owner, query);
      embedSamples.push(performance.now() - started);
      queryCache.set(query, vector ? { model: semanticIndex.model, vector, threshold, contextThreshold } : null);
    }
    semanticInfo = { model: semanticIndex.model, threshold, contextThreshold, synced: sync.processed, pending: sync.pending,
      sync_ms: syncMs, query_embedding_ms: { p50: percentile(embedSamples, 0.5), p95: percentile(embedSamples, 0.95), samples: embedSamples.length,
        total_ms: Math.round(embedSamples.reduce((sum, value) => sum + value, 0) * 10) / 10 } };
    noteSemanticAuto = lane('notes.semantic_auto', noteCases, row => noteSearch(row.query, 'auto', {}, queryCache.get(row.query)), row => row.expected);
    noteSemanticHybrid = lane('notes.semantic_hybrid', noteCases, row => noteSearch(row.query, 'hybrid', {}, queryCache.get(row.query)), row => row.expected);
  }

  const listCases = [
    { category: 'keyword', query: '桂花拿铁', expected: ['tea', 'placeKitchen'] },
    { category: 'keyword', query: '老码头', expected: ['oldPlace', 'wharfWalk', 'photoOldWharf', 'photoReceipt'] },
    { category: 'keyword', query: '记忆卡', expected: ['traditional', 'simplified'] },
    { category: 'keyword', query: '2026-11-15 证件', expected: ['dated'] },
    { category: 'keyword', query: '最近7天 海边', expected: ['recentClue'] },
    { category: 'keyword', query: 'budgeting coffee', expected: [] },
  ];
  const listKeyword = lane('list.keywords', listCases, row => store.listRecords(owner, { q: row.query, match: 'keywords', limit: 20 }).records.map(record => noteKey(record.id)), row => row.expected);
  const listLiteral = lane('list.literal', listCases, row => store.listRecords(owner, { q: row.query, match: 'literal', limit: 20 }).records.map(record => noteKey(record.id)), row => row.expected);

  const peopleCases = [
    { type: '姓名', query: '林晚秋', expected: ['林晚秋'] },
    { type: '别名', query: '阿晚', expected: ['林晚秋'] },
    { type: '关系记忆', query: '喜欢桂花拿铁的书友', expected: ['林晚秋'] },
    { type: '多条件', query: '摄影 搭子', expected: ['周景明'] },
    { type: '别名', query: '苏苏', expected: ['苏禾'] },
    { type: '关系', query: '跑友', expected: ['唐宁'] },
    { type: '跨语言', query: 'ambient light', expected: [] },
    { type: '无此记录', query: '咖啡', expected: [] },
  ];
  const people = lane('people', peopleCases, row => contacts.search(owner, { query: row.query }).items.map(item => item.profile.name), row => row.expected);

  const memoryItems = [
    { id: 'window', title: '旅行偏好', text: '坐飞机时喜欢靠窗座位。' },
    { id: 'tea', title: '饮品', text: '平时喝乌龙茶，不太喝咖啡。' },
    { id: 'friend', title: '朋友', text: '林晚秋推荐了《海雾手记》，喜欢摄影集。' },
    { id: 'deadline', title: '工作习惯', text: '发布前一周要冻结范围并完成回归测试。' },
    { id: 'sleep', title: '作息', text: '最近睡得不好，晚上容易失眠。' },
  ];
  const memoryCases = [
    { category: 'memory', query: 'travel', expected: ['window'] },
    { category: 'memory', query: '靠窗座位', expected: ['window'] },
    { category: 'memory', query: '阿晚', expected: ['friend'] },
    { category: 'memory', query: 'sleep quality', expected: ['sleep'] },
    { category: 'memory', query: 'budgeting coffee', expected: [] },
  ];
  const memory = lane('memory', memoryCases, row => searchCuratedMemory(memoryItems, row.query, { aliasDirectory: directoryRows }).map(item => item.id), row => row.expected);

  const historyStore = {
    directory: '/synthetic-scenarios', data: {
      runs: [],
      threads: [
        { id: 't1', agentId: 'pi', title: '季度预算复盘', messages: [
          { id: 'u1', role: 'user', status: 'complete', text: '我们下周讨论预算方案和发布时间。', at: '2026-12-10T10:00:00Z' },
          { id: 'u2', role: 'user', status: 'complete', text: '林晚秋周五会带桂花茶和相册。', at: '2026-12-11T10:00:00Z' },
        ] },
        { id: 't2', agentId: 'pi', title: '周末出行', messages: [
          { id: 'u3', role: 'user', status: 'complete', text: '周末去青石湾坐渡轮，顺便买桂花拿铁。', at: '2026-12-12T10:00:00Z' },
          { id: 'u4', role: 'user', status: 'complete', text: '较早的露营路线讨论。', at: '2026-01-15T08:00:00Z' },
        ] },
        { id: 't3', agentId: 'pi', title: '規劃討論', messages: [
          { id: 'u5', role: 'user', status: 'complete', text: 'Synthetic 最近討論規劃與行程。', at: recentAt },
          { id: 'u6', role: 'user', status: 'complete', text: 'Synthetic 早期討論規劃與行程。', at: oldAt },
        ] },
      ]
    }
  };
  const conversationCases = [
    { category: 'conversation', query: '预算 发布', expected: ['u1'] },
    { category: 'conversation', query: 'little 小秋?', expected: [] },
    { category: 'conversation', query: '林晚秋 相册', expected: ['u2'] },
    { category: 'conversation', query: '渡轮', expected: ['u3'] },
    { category: 'conversation', query: 'budgeting coffee', expected: [] },
    { category: 'conversation', query: '露营', since: '2026-01-01T00:00:00Z', until: '2026-02-01T00:00:00Z', expected: ['u4'] },
    { category: 'conversation', query: '露营', since: '2026-02-01T00:00:00Z', until: '2026-03-01T00:00:00Z', expected: [] },
    { category: 'conversation', query: '最近7天 规划', timezone: 'UTC', expected: ['u5'] },
  ];
  const localConversations = lane('local.conversations', conversationCases, row => {
    const args = {
      limit: 10,
      ...(row.query !== undefined ? { query: row.query } : {}),
      ...(row.timezone ? { timezone: row.timezone } : {}),
      ...(row.since ? { since: row.since } : {}),
      ...(row.until ? { until: row.until } : {}),
    };
    return readLocalConversationTool(historyStore, 'tormie_conversations_search', args).matches.map(item => item.message_id).filter(Boolean);
  }, row => row.expected);

  const pageStorePages = new LibraryPages(store), pageTool = action => pageTools.find(item => item.action === action);
  pageStorePages.library = store.library;
  const pageCreate = (title, format, content) => pageStorePages.execute(owner, pageTool('create'), { title, format, content }, { key: randomUUID() }).id;
  const htmlPage = pageCreate('季度回顾', 'html', '<h1>预算规划</h1><p>报销流程说明会 &amp; 附件</p>');
  const blockPage = pageCreate('旅行清单', 'blocks', JSON.stringify([{ type: 'heading', text: '青岛行程' }, { type: 'text', text: '记得带充电器' }]));
  const aliasPage = pageCreate('朋友推荐', 'blocks', JSON.stringify([{ type: 'text', text: '林晚秋推荐了桂花拿铁和《海雾手记》' }]));
  const pageCases = [
    { category: 'page', query: '季度回顾', expected: [htmlPage] },
    { category: 'page', query: '报销流程', expected: [htmlPage] },
    { category: 'page', query: '预算 附件', expected: [htmlPage] },
    { category: 'page', query: '充电器', expected: [blockPage] },
    { category: 'page', query: '阿晚', expected: [aliasPage] },
    { category: 'page', query: 'trip 充电器', expected: [blockPage] },
    { category: 'page', query: '不存在的词', expected: [] },
  ];
  const pages = lane('pages', pageCases, row => pageStorePages.execute(owner, pageTool('list'), { query: row.query }).items.map(item => item.id), row => row.expected);

  store.library.collections.write(owner, 'put', { category: 'film', title: '桂花茶之夜', summary: '林晚秋推荐的生日礼物电影', fields_json: JSON.stringify({ status: 'Want to watch' }) }, 'owner');
  const collectionCases = [
    { category: 'collection', query: '林晚秋', expected: ['collection'] },
    { category: 'collection', query: '阿晚', expected: ['collection'] },
    { category: 'collection', query: 'birthday gift', expected: ['collection'] },
    { category: 'collection', query: '不存在的合集', expected: [] },
  ];
  const collections = lane('collections', collectionCases, row => {
    const found = store.library.collections.browse(owner, { query: row.query, category: 'film' }, store.library.collections.types(owner), 'owner').items;
    return found.map(item => item.title === '桂花茶之夜' ? 'collection' : 'other');
  }, row => row.expected);

  assert.ok(notes.size >= 80, 'Scenario corpus should remain substantial');
  const scorecard = { notes: { auto: noteAuto, hybrid: noteHybrid, literal: noteLiteral,
      ...(noteSemanticAuto ? { semantic_auto: noteSemanticAuto, semantic_hybrid: noteSemanticHybrid } : {}) }, list: { keywords: listKeyword, literal: listLiteral },
    people, memory, localConversations, pages, collections };
  const compact = value => ({ name: value.name, hit: value.hit, total: value.total, returned: value.returned, extra: value.extra,
    positive: value.positive, complete: value.complete, negatives: value.negatives, negative_clean: value.negativeClean,
    recall: value.recall, precision: value.precision, complete_rate: value.complete_rate,
    negative_clean_rate: value.negative_clean_rate, toolCalls: value.toolCalls, modelCalls: value.modelCalls,
    latency_ms: value.latency_ms, categories: value.categories, results: value.results });
  console.log(JSON.stringify({
    synthetic: true, scenarioDerived: true, generatedAt: new Date().toISOString(),
    provenance: {
      kind: 'scenario-derived-synthetic',
      description: 'Anonymized synthetic corpus modeled on documented Tormie workflows across work, home, health, travel, relationships, media, Memory, conversations, Library pages and saved collections. No real account data or provider calls are used.',
      scenarios: ['work', 'home', 'health', 'travel', 'relationships', 'media', 'text', 'noise', 'memory', 'conversations', 'pages', 'collections'],
      workflows: [
        { id: 'work', task: 'Recover a release deadline, budget review, handoff attachment and meeting transcript from months ago.' },
        { id: 'home', task: 'Find rent, moving, repair receipts and shared household expenses with partial clues.' },
        { id: 'health', task: 'Find sleep, dental, vaccination and check-up notes from vague symptoms or English phrases.' },
        { id: 'travel', task: 'Locate a ferry delay, trip plan, city stay, place-linked photos and booking documents.' },
        { id: 'relationships', task: 'Find notes through saved People aliases, distinctive relationships, ambiguous names and shared tags.' },
        { id: 'media', task: 'Recall film and book notes across Chinese and English titles, voice transcripts, video notes and OCR receipts.' },
        { id: 'memory', task: 'Ask for durable preferences, people-linked facts and decisions kept in curated Memory.' },
        { id: 'conversations', task: 'Search past Agent conversations with time windows, aliases and conversational phrasing.' },
        { id: 'generated', task: 'Find generated Library pages and saved collection summaries by content, person and concept.' },
        { id: 'negative', task: 'Reject absent concepts, ambiguous aliases, conflicting media and another account.' },
      ],
      records: notes.size,
      ...(semanticInfo ? { semantic: semanticInfo } : {}),
    },
    scorecard: Object.fromEntries(Object.entries(scorecard).map(([name, value]) => [name,
      value.results && value.latency_ms ? compact(value) : Object.fromEntries(Object.entries(value).map(([lane, item]) => [lane, compact(item)]))]))
  }, null, 2));
} finally {
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
