import { foldCardText, noteFilterTerms, segmentNoteQuery } from '../apps/web/note-filter-terms.mjs';
import { latinAlias, aliasPattern, conceptQuery } from '../apps/web/retrieval-concepts.mjs';
import { simplifyChinese } from '../apps/web/retrieval-simplified.mjs';
export { foldCardText, noteFilterTerms, conceptQuery };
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
  const lowered = normalized.toLowerCase();
  const simplified = simplifyChinese(lowered);
  if (simplified === lowered) return { normalized: lowered, starts: lowerStarts, ends: lowerEnds };
  const sourceCharStarts = [], sourceCharEnds = [];
  for (let offset = 0; offset < lowered.length;) {
    const length = lowered.codePointAt(offset) > 0xffff ? 2 : 1;
    sourceCharStarts.push(lowerStarts[offset]);
    sourceCharEnds.push(lowerEnds[offset + length - 1]);
    offset += length;
  }
  const outputChars = Array.from(simplified);
  if (outputChars.length !== sourceCharStarts.length) return { normalized: simplified, starts: [], ends: [] };
  const simplifiedStarts = [], simplifiedEnds = [];
  for (let position = 0; position < outputChars.length; position++) {
    const length = outputChars[position].codePointAt(0) > 0xffff ? 2 : 1;
    for (let unit = 0; unit < length; unit++) {
      simplifiedStarts.push(sourceCharStarts[position]);
      simplifiedEnds.push(sourceCharEnds[position]);
    }
  }
  return { normalized: simplified, starts: simplifiedStarts, ends: simplifiedEnds };
}
export function prepareCardQuery(query, mode = 'auto') {
  const literal = [...new Set(foldCardText(query).trim().split(/\s+/u).filter(Boolean))];
  const segmented = [...new Set(literal.flatMap(term => /\p{Script=Han}/u.test(term)
    ? [...words.segment(term)].filter(part => part.isWordLike && !stopwords.has(part.segment)).map(part => part.segment)
    : [term]))];
  return { literal, terms: segmented.length ? segmented : literal, fuzzy: ['auto', 'fuzzy'].includes(mode), segmented: ['auto', 'fuzzy'].includes(mode), query: foldCardText(query).trim() };
}
export function partialCardQueryTerms(query, terms) {
  const topic = query.replace(/^\s*我?(?:之前|先前|上次|当时|曾经)?\s*(?:为什么|为何)\s*/u, '');
  if (topic === query) return terms;
  // Drop the question frame only for partial recall. The literal pass still
  // uses the original wording, and meaningful compound words remain intact.
  const focused = noteFilterTerms(topic).filter(term => term !== '要');
  if (focused[0] === '会') focused.shift();
  if (focused[0] === '决定') focused.shift();
  return focused.length >= 2 ? focused : terms;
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
function singleEditDistance(left, right) {
  if (left.length > right.length) [left, right] = [right, left];
  let first = 0;
  while (first < left.length && left[first] === right[first]) first++;
  if (left.length < right.length) return left.slice(first) === right.slice(first + 1) ? 1 : 2;
  if (first === left.length) return 0;
  if (left.slice(first + 1) === right.slice(first + 1)) return 1;
  return left[first] === right[first + 1] && left[first + 1] === right[first] &&
    left.slice(first + 2) === right.slice(first + 2) ? 1 : 2;
}
export const supportsSpellingTolerance = term => /^[a-z][a-z0-9_-]{3,63}$/u.test(term);
function* spellingMatches(text, term) {
  if (!supportsSpellingTolerance(term)) return;
  const maximum = term.length >= 8 ? 2 : 1;
  const seen = new Set();
  for (const token of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*/gu)) {
    const folded = foldCardText(token[0]);
    if (folded.length > 64 || Math.abs(folded.length - term.length) > maximum || seen.has(folded)) continue;
    seen.add(folded);
    const edits = maximum === 1 ? singleEditDistance(term, folded) : distance(term, folded, maximum);
    if (edits <= maximum) yield { token, edits };
  }
}
export function hasSpellingMatch(text, term) {
  return !spellingMatches(text, term).next().done;
}
function matchTerm(text, term, field, fuzzy, tag, wholeWord = false) {
  // Build the expensive source-coordinate map only for a returned occurrence.
  const normalized = foldCardText(text);
  const find = value => wholeWord ? value.search(aliasPattern(term, 'u')) : value.indexOf(term);
  const at = find(normalized);
  if (at >= 0) {
    let range;
    if (text.normalize('NFKC') === text && [...normalized].length === [...text].length) {
      const start = [...normalized.slice(0, at)].length;
      range = [start, start + [...normalized.slice(at, at + term.length)].length];
    } else {
      const mapped = view(text), start = find(mapped.normalized);
      if (start < 0) return null;
      range = [mapped.starts[start], mapped.ends[start + term.length - 1]];
    }
    return { query: term, matched_text: [...text].slice(...range).join(''), field, range_codepoints: range, kind: 'literal', ...(tag === undefined ? {} : { tag }) };
  }
  if (!fuzzy) return null;
  let best;
  for (const { token, edits } of spellingMatches(text, term)) {
    if (!best || edits < best.edits) {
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

export function matchConceptLayer(text, tags, concept) {
  if (!concept) return null;
  const matches = [];
  const sources = [text, ...tags], normalized = sources.map(foldCardText);
  function find(term, wholeAlias) {
    const index = normalized.findIndex(value => wholeAlias ? aliasPattern(term, 'u').test(value) : value.includes(term));
    if (index < 0) return null;
    return matchTerm(sources[index], term, index ? 'tag' : 'text', false,
      index ? sources[index] : undefined, wholeAlias && latinAlias.test(term));
  }
  for (const aliases of concept.groups) {
    let hit;
    for (const alias of aliases) { hit = find(alias, true); if (hit) break; }
    if (!hit) return null;
    matches.push(hit);
  }
  const anchorHits = concept.anchors.map(term => find(term, false)).filter(Boolean);
  // A paraphrase can widen the concept but must retain at least one stated
  // entity or other meaningful detail when the question provides one.
  if (concept.primary.length && !anchorHits.some(hit => concept.primary.includes(hit.query))) return null;
  return { kind: 'concept', matches: [...matches, ...anchorHits], score: 3000 + matches.length * 100 + anchorHits.length * 150 };
}

const aliasBoundary = new Intl.Segmenter('zh', { granularity: 'word' });
function normalizedAliasText(value) {
  return foldCardText(value).replace(/\s+/gu, ' ').trim();
}
// Substitute owner-saved People aliases only on whole word-segment boundaries.
// Ambiguous aliases (shared by two people or colliding with a name) are left
// alone so search never silently chooses the wrong person.
const genericRelations = new Set(['朋友','好友','同事','同学','家人','亲人','亲戚','客户','联系人','老板','领导','上级','下属','老师','学生','熟人','伴侣','对象','爱人','老公','老婆','丈夫','妻子','爸爸','妈妈','父母','哥哥','姐姐','弟弟','妹妹','儿子','女儿','男朋友','女朋友','friend','friends','colleague','colleagues','coworker','coworkers','classmate','classmates','family','relative','relatives','client','clients','boss','manager','teacher','student','partner']);
export function aliasQueryPlan(query, directory = []) {
  const text = normalizedAliasText(query);
  if (!text) return null;
  const surfaces = new Map(), aliases = new Map(), relations = new Map(), people = [];
  const addSurface = (key, name) => {
    if (!surfaces.has(key)) surfaces.set(key, new Set());
    surfaces.get(key).add(name);
  };
  for (const entry of directory) {
    const name = String(entry?.name ?? '').trim(), canonical = normalizedAliasText(name);
    if (!canonical) continue;
    addSurface(canonical, name);
    const rawAlias = String(entry?.alias ?? '').trim(), alias = normalizedAliasText(rawAlias);
    const person = { name, canonical, alias: alias && alias !== canonical ? rawAlias : null, aliasKey: alias && alias !== canonical ? alias : null };
    people.push(person);
    const rawRelationship = String(entry?.relationship ?? '').trim(), relationship = normalizedAliasText(rawRelationship);
    if (relationship && relationship !== canonical && !genericRelations.has(relationship)) {
      if (!relations.has(relationship)) relations.set(relationship, { display: rawRelationship, names: new Set() });
      relations.get(relationship).names.add(name);
    }
    if (!person.aliasKey) continue;
    addSurface(person.aliasKey, name);
    if (!aliases.has(person.aliasKey)) aliases.set(person.aliasKey, { display: rawAlias, names: new Set() });
    aliases.get(person.aliasKey).names.add(name);
  }
  const candidates = [];
  for (const [key, entry] of aliases) if (entry.names.size === 1 && surfaces.get(key)?.size === 1)
    candidates.push({ key, name: [...entry.names][0], display: entry.display || key });
  // A unique saved alias also expands the canonical name in the other
  // direction, so a note that only uses the nickname remains reachable.
  for (const person of people) if (person.aliasKey && surfaces.get(person.canonical)?.size === 1 && surfaces.get(person.aliasKey)?.size === 1)
    candidates.push({ key: person.canonical, name: person.alias, display: person.name });
  // A distinctive owner-confirmed relationship expands toward the person's name.
  // Generic or ambiguous relationship words stay ordinary query terms.
  for (const [key, entry] of relations) if (entry.names.size === 1 && !surfaces.has(key))
    candidates.push({ key, name: [...entry.names][0], display: entry.display || key });
  candidates.sort((a, b) => b.key.length - a.key.length || a.key.localeCompare(b.key));
  if (!candidates.length) return null;
  const boundaries = new Set([0]);
  for (const { index, segment } of aliasBoundary.segment(text)) boundaries.add(index + segment.length);
  const replacements = [];
  for (const candidate of candidates) {
    const latinEdge = /[a-z0-9]/iu.test(candidate.key);
    for (let from = 0; ;) {
      const start = text.indexOf(candidate.key, from);
      if (start < 0) break;
      const end = start + candidate.key.length;
      from = Math.max(start + 1, end);
      if (!boundaries.has(start) || !boundaries.has(end)) continue;
      const before = start > 0 ? text[start - 1] : '', after = end < text.length ? text[end] : '';
      if (latinEdge && (/[\p{L}\p{N}]/u.test(before) || /[\p{L}\p{N}]/u.test(after))) continue;
      if (replacements.some(range => start < range.end && end > range.start)) continue;
      replacements.push({ start, end, name: candidate.name, term: candidate.display });
    }
  }
  if (!replacements.length) return null;
  replacements.sort((a, b) => a.start - b.start);
  let alternate = '', position = 0;
  for (const replacement of replacements) {
    alternate += text.slice(position, replacement.start) + replacement.name;
    position = replacement.end;
  }
  alternate += text.slice(position);
  if (alternate === text) return null;
  const literal = [...new Set(alternate.trim().split(/\s+/u).filter(Boolean))];
  const terms = noteFilterTerms(alternate);
  const resolved = [...new Map(replacements.map(({ term, name }) => [term + '\u0000' + name, { term, name }])).values()];
  return { query: alternate, alternate, literal: literal.length ? literal : terms, terms: terms.length ? terms : literal, fuzzy: false, segmented: true, resolved };
}

export function rankCardMatch(match, plan, text) {
  if (!match) return null;
  const hits = match.matches.filter(hit => hit.field === 'text');
  const exactPhrase = hits.length > 0 && !!plan.query && foldCardText(text).includes(plan.query);
  const early = hits.length ? Math.max(0, 80 - Math.min(...hits.map(hit => hit.range_codepoints[0]))) : 0;
  return { ...match, score: match.score + (exactPhrase ? 350 : 0) + Math.min(hits.length, 20) * 12 + early };
}
