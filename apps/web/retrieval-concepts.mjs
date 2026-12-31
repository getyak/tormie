// Pure shared concept vocabulary for the service, CLI/MCP and desktop clients.
// Only import registered shared-domain modules; keep DOM out of this module.
import { simplifyChinese } from './retrieval-simplified.mjs';

const foldCardText = value => simplifyChinese(String(value).normalize('NFKC').toLowerCase());
// Keep segmentation in sync with note-filter-terms.mjs.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const navigationWords = new Set(['我', '我想', '想', '的', '了', '在', '和', '与', '关于', '请', '帮', '帮我', '找', '一下', '笔记', '卡片', '搜', '搜索', '查找', '找到', '哪些', '什么', '有没有', '一下子',
  '记录', '笔记里', '写的', '写过', '关于的', '以前', '曾经', '涉及', '相关', '怎么', '做过', '那次', 'the', 'a', 'an', 'my', 'me', 'i', 'about', 'find', 'show', 'notes',
  'search', 'for', 'please', 'want', 'can', 'could', 'would', 'write', 'wrote', 'did', 'what', 'where', 'when', 'was', 'were', 'is', 'in', 'on', 'of', 'to', 'and', 'or']);
function segmentNoteQuery(value) {
  const terms = [...segmenter.segment(foldCardText(value))]
    .filter(part => part.isWordLike && !navigationWords.has(part.segment))
    .map(part => part.segment);
  return [...new Set(terms)];
}

// Product-language concepts provide a small, local semantic vocabulary for
// paraphrases and cross-language recall. Matched aliases remain exact spans.
export const concepts = [
  ['career change', 'job search', 'new role', 'switch jobs', '换工作', '找工作', '跳槽', '求职', '转行', '职业转换'],
  ['burnout', 'work exhaustion', 'occupational stress', '职业倦怠', '工作倦怠', '工作耗竭'],
  ['exercise', 'workout', 'physical activity', '健身', '锻炼', '运动训练'],
  ['sleep quality', 'insomnia', 'trouble sleeping', 'sleep trouble', "can't sleep", '失眠', '睡眠质量', '睡不好', '睡不着', '入睡困难', '翻来覆去'],
  ['travel', 'trip', 'vacation', 'journey', '旅程', '旅行', '旅游', '度假', '出行', '出游'],
  ['ferry', 'ferries', '渡轮', '轮渡', '船班', '渡船'],
  ['delayed', 'delay', 'postponed', 'pushed back', '晚点', '误点', '延误', '延期', '推迟'],
  ['moving house', 'relocation', 'move home', '搬家', '迁居', '搬迁'],
  ['budgeting', 'spending plan', 'expense tracking', '记账', '预算', '开支管理'],
  ['expense', 'expenses', 'spending', '开销', '花费', '花销', '支出', '费用', '付款', '付费', '买单', '花了'],
  ['repair or replace', 'repair', 'replacement', 'broken', 'damaged', '维修', '修理', '替换', '更换', '弄坏', '损坏', '打破', '摔坏'],
  ['tableware', 'dishes', 'ceramic', 'lid', '餐具', '陶瓷', '碗', '盘子', '杯子', '盖子'],
  ['medical visit', 'see a doctor', 'doctor appointment', 'clinic', 'hospital', '看病', '去医院', '看牙', '挂号', '就诊', '诊所', '预约'],
  ['illness', 'sick', 'fever', 'cough', '生病', '不舒服', '感冒', '发烧', '咳嗽', '嗓子疼'],
  ['rent', 'rent money', 'lease', 'landlord', '房租', '租金', '租房', '房东', '租约', '续租'],
  ['birthday', 'birthday party', '生日', '过生日', '庆生'],
  ['gift', 'gifts', 'souvenir', '礼物', '送礼', '伴手礼', '纪念品'],
  ['pet', 'pets', 'dog', 'cat', 'puppy', 'kitten', '宠物', '猫咪', '小猫', '狗狗', '小狗'],
  ['interview', 'job interview', '面试', '面试官'],
  ['release', 'deployment', 'rollout', '发布上线', '部署', '上线'],
  ['research', 'literature review', 'study findings', '调研', '文献综述', '研究发现'],
  ['retrospective', 'lessons learned', 'postmortem', '复盘', '经验教训', '事后回顾'],
  ['language learning', 'language practice', '语言学习', '外语练习', '学外语'],
  ['meeting notes', 'meeting minutes', 'meeting recap', '会议纪要', '开会记录', '会议记录'],
];

export const latinAlias = /^[a-z ]+$/u;
export const conceptQuestionWords = new Set(['安排', '总结', '内容', '我的', '里', '里面', '想知道', '提到', '复习', '回顾', '提过', '说过', '说',
  '知道', '有关', '做', '过', '时', '过什么', '那', '次', '做了', '有', '吗', '情况', '总结一下', '怎么办', '怎么', '如何', '为什么', '什么',
  'do', 'say', 'said', 'think', 'thought', 'thoughts', 'recall', 'remember', 'summarize', 'mention', 'mentioned']);

export function aliasPattern(alias, flags) {
  return new RegExp(latinAlias.test(alias) ? '(?<![\\p{L}\\p{N}])' + alias + '(?![\\p{L}\\p{N}])' : alias, flags);
}

export function conceptQuery(query) {
  const normalized = foldCardText(query);
  const matches = [];
  for (const aliases of concepts) for (const alias of aliases) {
    for (const match of normalized.matchAll(aliasPattern(alias, 'gu'))) {
      if (match[0]) matches.push({ aliases, alias, start: match.index, end: match.index + match[0].length });
    }
  }
  // A shorter alias inside a longer matched phrase (spending in spending plan)
  // must not add a second, unrelated concept requirement.
  const kept = [];
  for (const candidate of matches.sort((left, right) => (right.end - right.start) - (left.end - left.start) || left.start - right.start)) {
    if (kept.some(item => item.aliases !== candidate.aliases && item.start <= candidate.start && item.end >= candidate.end)) continue;
    if (kept.some(item => item.aliases === candidate.aliases && item.start === candidate.start && item.end === candidate.end)) continue;
    kept.push(candidate);
  }
  const groups = new Map();
  for (const item of kept) {
    if (!groups.has(item.aliases)) groups.set(item.aliases, new Set());
    groups.get(item.aliases).add(item.alias);
  }
  const discovered = [...groups].map(([aliases, input]) => ({ aliases, input: [...input] }));
  if (!discovered.length) return null;
  let remainder = normalized;
  for (const { input } of discovered) for (const alias of input) remainder = remainder.replace(aliasPattern(alias, 'gu'), ' ');
  const significant = text => segmentNoteQuery(text).filter(term => !conceptQuestionWords.has(term));
  const quoted = [...remainder.matchAll(/“([^”]+)”|「([^」]+)」|"([^"]+)"|《([^》]+)》/gu)]
    .flatMap(match => significant(match.slice(1).find(Boolean)));
  const anchors = [...new Set([...quoted, ...significant(remainder)])].slice(0, 12);
  const timed = /^(?:[0-9]+(?:[年月日]|[-/]\d+)*|[年月日]|去年|今年|明年|昨天|今天|明天|tomorrow|today|yesterday|昨晚|今晚|明晚|早上|上午|中午|下午|晚上|夜里|半夜|凌晨|白天|傍晚|深夜|刚才|最近|平时|周末)$/u;
  const anchorTerms = quoted.length ? quoted : anchors;
  const untimed = anchorTerms.filter(term => !timed.test(term));
  return { groups: discovered.map(group => group.aliases), anchors, primary: untimed.length ? untimed : anchorTerms.every(term => timed.test(term)) ? [] : anchorTerms };
}

export function conceptTextMatches(text, tags, concept) {
  if (!concept) return false;
  const sources = [String(text ?? ''), ...(Array.isArray(tags) ? tags.filter(tag => typeof tag === 'string') : [])].map(foldCardText);
  const find = (term, wholeAlias) => sources.some(value => wholeAlias ? aliasPattern(term, 'u').test(value) : value.includes(term));
  for (const aliases of concept.groups) {
    if (!aliases.some(alias => find(alias, true))) return false;
  }
  return !concept.primary.length || concept.primary.some(term => find(term, false));
}
