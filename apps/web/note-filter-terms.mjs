// Pure query terms shared by the service and both desktop clients.
// Only import registered shared-domain modules; keep DOM out of this module.
import { simplifyChinese } from './retrieval-simplified.mjs';
export const foldCardText = value => simplifyChinese(String(value).normalize('NFKC').toLowerCase());
const words = new Intl.Segmenter('zh', { granularity: 'word' });
const navigationWords = new Set(['我', '我想', '想', '的', '了', '在', '和', '与', '关于', '请', '帮', '帮我', '找', '一下', '笔记', '卡片', '搜', '搜索', '查找', '找到', '哪些', '什么', '有没有', '一下子',
  '记录', '笔记里', '写的', '写过', '关于的', '以前', '曾经', '涉及', '相关', '怎么', '做过', '那次', 'the', 'a', 'an', 'my', 'me', 'i', 'about', 'find', 'show', 'notes',
  'search', 'for', 'please', 'want', 'can', 'could', 'would', 'write', 'wrote', 'did', 'what', 'where', 'when', 'was', 'were', 'is', 'in', 'on', 'of', 'to', 'and', 'or']);

export function segmentNoteQuery(value) {
  const terms = [...words.segment(foldCardText(value))].filter(part => part.isWordLike && !navigationWords.has(part.segment)).map(part => part.segment);
  return [...new Set(terms)];
}

export function noteFilterTerms(value) {
  const query = foldCardText(value).trim();
  if (!query) return [];
  // Preserve short, punctuation-bearing keywords (C++, #tag, 100%_) verbatim.
  if (/^[^\s\p{Script=Han}]+$/u.test(query) || /^\p{Script=Han}{1,4}$/u.test(query)) return [query];
  const terms = segmentNoteQuery(query);
  return terms.length ? terms.slice(0, 12) : [query];
}

const mediaWords = new Map([
  ['语音','audio'],['录音','audio'],['音频','audio'],['声音','audio'],['audio','audio'],['voice','audio'],['recording','audio'],['recordings','audio'],
  ['图片','image'],['照片','image'],['图像','image'],['相片','image'],['image','image'],['images','image'],['photo','image'],['photos','image'],['picture','image'],['pictures','image'],
  ['视频','video'],['录像','video'],['录屏','video'],['video','video'],['videos','video'],
  ['截图','image'],['截屏','image'],['屏幕截图','image'],['screenshot','image'],['screenshots','image'],
  ['文件','file'],['文档','file'],['file','file'],['files','file'],['document','file'],['documents','file'],
  ['附件','attachment'],['attachment','attachment'],['attachments','attachment']
]);
const mediaFillers = new Set(['我的','所有','全部','一些','这些','那些','一个','一张','一条','一份','里','中','的','这个','那个','消息','带','有','含','包含','带有','含有','附','附带','拍','拍摄','录','录制']);
export function mediaQueryKind(query) {
  const terms = segmentNoteQuery(query).filter(term => !mediaFillers.has(term));
  if (!terms.length) return null;
  let kind = null;
  for (const term of terms) {
    const next = mediaWords.get(term);
    if (!next || (kind && kind !== next)) return null;
    kind = next;
  }
  return kind;
}
export function mixedMediaQuery(query) {
  const terms = segmentNoteQuery(query).filter(term => !mediaFillers.has(term));
  if (!terms.length) return null;
  const kinds = [], rest = [];
  for (const term of terms) {
    const kind = mediaWords.get(term);
    if (kind) kinds.push(kind); else rest.push(term);
  }
  if (!kinds.length || !rest.length || new Set(kinds).size !== 1) return null;
  return { mediaKind: kinds[0], terms: rest };
}
export function matchesMedia(kind, assets = [], mediaKind) {
  const mimes = (Array.isArray(assets) ? assets : []).map(asset => typeof asset === 'string' ? null : asset?.mime_type ?? asset?.mimeType).filter(value => typeof value === 'string');
  const has = prefix => mimes.some(value => value.startsWith(prefix));
  if (mediaKind === 'audio') return kind === 'audio' || has('audio/');
  if (mediaKind === 'image') return kind === 'image' || kind === 'photo' || has('image/');
  if (mediaKind === 'video') return kind === 'video' || has('video/');
  if (mediaKind === 'file') return kind === 'file' || mimes.some(value => !/^(?:audio|image|video)\//u.test(value));
  if (mediaKind === 'attachment') return (Array.isArray(assets) ? assets.length : 0) > 0;
  return false;
}

export function relatedNoteTerms(value) {
  const sample = String(value || '').slice(0, 2000);
  const terms = noteFilterTerms(sample);
  if (terms.length === 1 && /^\p{Script=Han}{3,4}$/u.test(terms[0])) terms.push(...segmentNoteQuery(terms[0]));
  const indexed = [...new Set(terms)].filter(term => term.length <= 100
    && ([...term].length >= 3 || /^\p{Script=Han}{2}$/u.test(term)));
  if (indexed.length) return indexed.slice(0, 8);
  // Retain a short abbreviation such as AI when it is the only usable clue.
  return [...new Set(foldCardText(sample).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]+/gu) || [])].slice(0, 8);
}
