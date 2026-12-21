// Pure query terms shared by the service and both desktop clients.
// Keep DOM and presentation code out of this module.
export const foldCardText = value => String(value).normalize('NFKC').toLowerCase();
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
