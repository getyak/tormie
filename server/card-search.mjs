// Deterministic lexical retrieval only. No model, corpus index or synonym expansion.
export const foldCardText = value => String(value).normalize('NFKC').toLowerCase();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter('zh', { granularity: 'word' });
const stopwords = new Set(['我', '想', '的', '了', '在', '和', '与', '关于', '请', '帮', '帮我', '找', '一下', '笔记', '卡片']);

// Offsets address the immutable original, including combining marks, astral
// characters and compatibility expansions such as ﬁ -> fi.
function view(text) {
  let decomposed = '', offset = 0;
  const sourceStarts = [], sourceEnds = [];
  for (const char of text) {
    const value = char.normalize('NFKD');
    for (let i = 0; i < value.length; i++) { sourceStarts.push(offset); sourceEnds.push(offset + 1); }
    decomposed += value; offset++;
  }
  let normalized = '';
  const starts = [], ends = [];
  for (const { segment, index } of graphemes.segment(decomposed)) {
    const value = segment.normalize('NFC');
    for (let i = 0; i < value.length; i++) {
      starts.push(sourceStarts[index + (value === segment ? i : 0)]);
      ends.push(sourceEnds[index + (value === segment ? i : segment.length - 1)]);
    }
    normalized += value;
  }
  const lowerStarts = [], lowerEnds = [];
  let index = 0;
  for (const char of normalized) {
    for (let i = 0; i < char.toLowerCase().length; i++) { lowerStarts.push(starts[index]); lowerEnds.push(ends[index + char.length - 1]); }
    index += char.length;
  }
  return { normalized: normalized.toLowerCase(), starts: lowerStarts, ends: lowerEnds };
}
export function prepareCardQuery(query, mode = 'auto') {
  const literal = [...new Set(foldCardText(query).trim().split(/\s+/u).filter(Boolean))];
  const segmented = [...new Set(literal.flatMap(term => /\p{Script=Han}/u.test(term)
    ? [...words.segment(term)].filter(part => part.isWordLike && !stopwords.has(part.segment)).map(part => part.segment)
    : [term]))];
  return { literal, terms: segmented.length ? segmented : literal, fuzzy: ['auto', 'fuzzy'].includes(mode), segmented: ['auto', 'fuzzy'].includes(mode), query: foldCardText(query).trim() };
}
function distance(a, b, maximum) {
  if (Math.abs(a.length - b.length) > maximum) return maximum + 1;
  let previousPrevious, previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = Array(b.length + 1).fill(maximum + 1); row[0] = i;
    for (let j = Math.max(1, i - maximum); j <= Math.min(b.length, i + maximum); j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], previousPrevious[j - 2] + 1);
    }
    previousPrevious = previous; previous = row;
  }
  return previous[b.length];
}
function matchTerm(text, term, field, fuzzy, tag) {
  // Build the expensive source-coordinate map only for a returned occurrence.
  const normalized = foldCardText(text);
  const at = normalized.indexOf(term);
  if (at >= 0) {
    let range;
    if (text.normalize('NFKC') === text && normalized.length === text.length) {
      const start = [...text.slice(0, at)].length;
      range = [start, start + [...text.slice(at, at + term.length)].length];
    } else {
      const mapped = view(text), start = mapped.normalized.indexOf(term);
      if (start < 0) return null;
      range = [mapped.starts[start], mapped.ends[start + term.length - 1]];
    }
    return { query: term, matched_text: [...text].slice(...range).join(''), field, range_codepoints: range, kind: 'literal', ...(tag === undefined ? {} : { tag }) };
  }
  if (!fuzzy || !/^[a-z][a-z0-9_-]{3,63}$/u.test(term)) return null;
  const maximum = term.length >= 8 ? 2 : 1;
  let best; const seen = new Set();
  for (const token of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*/gu)) {
    const folded = foldCardText(token[0]);
    if (folded.length > 64 || Math.abs(folded.length - term.length) > maximum) continue;
    if (seen.has(folded)) continue;
    seen.add(folded);
    const edits = distance(term, folded, maximum);
    if (edits <= maximum && (!best || edits < best.edits)) {
      const start = [...text.slice(0, token.index)].length;
      best = { query: term, matched_text: token[0], field, range_codepoints: [start, start + [...token[0]].length], kind: 'fuzzy', edits, ...(tag === undefined ? {} : { tag }) };
    }
  }
  return best ?? null;
}
export function matchCardLayer(text, tags, plan, any = false) {
  const apply = (terms, fuzzy) => {
    const matches = [];
    for (const term of terms) {
      let found = matchTerm(text, term, 'text', false);
      if (!found) for (const tag of tags) { found = matchTerm(tag, term, 'tag', false, tag); if (found) break; }
      if (!found && fuzzy) {
        found = matchTerm(text, term, 'text', true);
        if (!found) for (const tag of tags) { found = matchTerm(tag, term, 'tag', true, tag); if (found) break; }
      }
      if (!found && !any) return null;
      if (found) matches.push(found);
    }
    return matches.length || !terms.length ? matches : null;
  };
  let matches = apply(plan.literal, false), kind = 'literal';
  if (!matches && plan.segmented) {
    matches = apply(plan.terms, plan.fuzzy);
    kind = matches?.some(item => item.kind === 'fuzzy') ? 'fuzzy' : 'segmented';
  }
  if (!matches) return null;
  return { matches, kind, score: (kind === 'literal' ? 10000 : kind === 'segmented' ? 8000 : 5000) + Math.min(matches.length, 20) * 100 };
}

export function cardExcerpt(text, matches = [], length = 280) {
  const chars = [...text], hit = matches.find(match => match.field === 'text');
  const start = hit ? Math.max(0, hit.range_codepoints[0] - Math.min(50, Math.floor(length / 4))) : 0;
  const end = Math.min(chars.length, start + length);
  return { preview: chars.slice(start, end).join(''), range_codepoints: [start, end], text_truncated: start > 0 || end < chars.length };
}
