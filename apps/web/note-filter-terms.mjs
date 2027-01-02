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

const SNIPPET_BEFORE=15,SNIPPET_AFTER=35;
const sentenceBoundary=/[。！？!?；;\n]/u;
const cleanExcerpt=value=>String(value||'').replace(/\s+/g,' ').replace(/^[#>*+\-\s]+/,'').replace(/\[([^\]]+)\]\([^)]*\)/gu,'$1').replace(/[*_`~]/g,'').trim();
export function searchResultTitle(text,limit=20){
  const raw=String(text||'');
  const first=raw.split(/\r?\n/).map(line=>line.replace(/^[#>*+\-\s]+/,'').trim()).find(Boolean)||raw.replace(/\s+/g,' ').trim();
  const plain=cleanExcerpt(first);
  if(plain.length<=limit)return plain;
  return plain.slice(0,limit).trimEnd()+'…';
}
// Search cards lead with the sentence containing the current hit so the reader
// can tell why a note matched without expanding it. Continuation keeps the
// following passage on a second line; the full original stays one action away.
function fitExcerptTitle(chars,limit){
  if(chars.length<=limit)return {text:chars.join(''),used:chars.length};
  const joined=chars.slice(0,limit).join('');
  if(/\s/.test(joined)){
    const boundary=joined.lastIndexOf(' ');
    if(boundary>=Math.floor(limit*0.5)){
      const trimmed=joined.slice(0,boundary).trimEnd();
      return {text:trimmed+'…',used:[...trimmed].length};
    }
  }
  return {text:joined.trimEnd()+'…',used:limit};
}
export function searchHitExcerpt(text,hitStart=-1,{limit=20,after=36}={}){
  const raw=String(text||''),at=Number.isInteger(hitStart)&&hitStart>=0?Math.min(hitStart,raw.length):-1;
  if(!raw||at<0)return null;
  let start=at;while(start>0&&!sentenceBoundary.test(raw[start-1]))start--;
  let end=at;while(end<raw.length&&!sentenceBoundary.test(raw[end]))end++;
  const sentence=cleanExcerpt(raw.slice(start,end));
  if(!sentence)return null;
  const chars=[...sentence];
  const before=cleanExcerpt(raw.slice(start,at));
  const hitOffset=Math.min(before.length,chars.length);
  let title,titleOffset,consumed;
  if(hitOffset<=limit-4){
    const fitted=fitExcerptTitle(chars,limit);
    title=fitted.text;titleOffset=hitOffset;consumed=fitted.used;
  }else{
    const begin=Math.max(0,hitOffset-6);
    const slice=chars.slice(begin,begin+limit-2).join('').trimEnd();
    title='…'+slice+'…';titleOffset=hitOffset-begin+1;consumed=begin+[...slice].length;
  }
  let next=end;while(next<raw.length&&(/\s/u.test(raw[next])||sentenceBoundary.test(raw[next])))next++;
  const afterSentence=cleanExcerpt(raw.slice(next));
  const restSentence=chars.slice(consumed).join('').trim();
  const following=[restSentence,afterSentence].filter(Boolean).join(' ').trim();
  const continuation=[...following].slice(0,after).join('').trim();
  const full=start===0&&consumed>=chars.length&&[...following].length<=after;
  return {title,hitOffset:titleOffset,start,end,continuation,full};
}
// Search results keep the exact original text, but show only the matched lines
// until the reader asks to see the full note. Long notes otherwise bury every
// following candidate below the fold.
export function searchSnippet(text,query,{before=SNIPPET_BEFORE,after=SNIPPET_AFTER,hitIndex=0}={}) {
  const raw = String(text || ''), terms = noteFilterTerms(query).filter(Boolean);
  if (!raw || !terms.length) return null;
  const pattern = [...new Set(terms)].sort((a, b) => b.length - a.length).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const hits = pattern ? [...raw.matchAll(new RegExp(pattern, 'giu'))].filter(match => match[0].length) : [];
  if (!hits.length) return null;
  const count = hits.length, index = ((Number(hitIndex) || 0) % count + count) % count;
  const hit = hits[index], first = hit.index, length = hit[0].length;
  if (raw.length <= before + length + after + 40) return { text: raw.replace(/\s+/g, ' ').trim(), count, index, currentOffset: first, hitStart: first, fromStart: true, truncated: false };
  let start = Math.max(0, first - before), end = Math.min(raw.length, first + length + after);
  if (start > 0 && /[\uDC00-\uDFFF]/.test(raw[start])) start--;
  if (end < raw.length && /[\uD800-\uDBFF]/.test(raw[end - 1])) end++;
  const rawPrefix = raw.slice(start, first).replace(/\s+/g, ' ');
  const leading = rawPrefix.length - rawPrefix.trimStart().length;
  const snippetText = (start > 0 ? '…' : '') + raw.slice(start, end).replace(/\s+/g, ' ').trim() + (end < raw.length ? '…' : '');
  return { text: snippetText, count, index, currentOffset: (start > 0 ? 1 : 0) + rawPrefix.length - leading, hitStart: first, fromStart: start === 0, truncated: true };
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
function mixedMediaClueTerms(text) {
  const terms = [];
  for (const token of text.split(/[\s,，。.;；:：!！?？、/()（）\[\]【】"'“”‘’]+/u).filter(Boolean)) {
    if (navigationWords.has(token)) continue;
    const pieces = segmentNoteQuery(token);
    if (!pieces.length) continue;
    const filtered = pieces.filter(piece => !mediaFillers.has(piece));
    if (!filtered.length) continue;
    if (/^\p{Script=Han}+$/u.test(token) && [...token].length <= 4 && filtered.length === pieces.length) terms.push(token);
    else terms.push(...filtered);
  }
  return [...new Set(terms)];
}
export function mediaQueryConflict(query) {
  const folded = foldCardText(query);
  const kinds = new Set();
  for (const key of [...mediaWords.keys()].sort((a, b) => b.length - a.length)) {
    let found;
    if (/^[a-z0-9]+$/u.test(key)) found = new RegExp('(?<![a-z0-9])' + key + '(?![a-z0-9])', 'u').test(folded);
    else found = folded.includes(key);
    if (found) kinds.add(mediaWords.get(key));
  }
  return kinds.size > 1;
}
export function mixedMediaQuery(query) {
  const folded = foldCardText(query);
  if (!folded) return null;
  let remaining = folded;
  const kinds = [];
  for (const key of [...mediaWords.keys()].sort((a, b) => b.length - a.length)) {
    let found = false;
    if (/^[a-z0-9]+$/u.test(key)) {
      const pattern = new RegExp(`(?<![a-z0-9])${key}(?![a-z0-9])`, 'gu');
      found = pattern.test(remaining);
      if (found) remaining = remaining.replace(pattern, ' ');
    } else if (remaining.includes(key)) {
      found = true;
      remaining = remaining.split(key).join(' ');
    }
    if (found) kinds.push(mediaWords.get(key));
  }
  if (!kinds.length || new Set(kinds).size !== 1) return null;
  const terms = mixedMediaClueTerms(remaining);
  if (!terms.length) return null;
  return { mediaKind: kinds[0], terms: terms.slice(0, 12) };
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
