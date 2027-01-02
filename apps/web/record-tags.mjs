// Navigation is derived from original text; parsing never rewrites that text.
const END = new Set(' \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”"\'');
const boundary = value => value === undefined || /\s/u.test(value) || END.has(value);
const urlPattern = /(?:[a-z][a-z0-9+.-]{0,31}:\/\/|mailto:|www\.)\S*/giu;

export function normalizeTag(value) {
  if (typeof value !== 'string') return null;
  // A canonical source path can contain meaningful spaces before a slash;
  // preserve them when its virtual parent is passed back as a filter.
  const label = (value.startsWith('#') ? value : value.trim()).replace(/^#/, '');
  if (!label || label.length > 199 || /[#\u0000-\u001f\u007f]/u.test(label) || label.split('/').some(x => !x.trim())) return null;
  return '#' + label;
}

export function tagSpans(text, catalog = []) {
  if (typeof text !== 'string' || !text) return [];
  const known = [...new Set(catalog.map(normalizeTag).filter(Boolean))].sort((a, b) => b.length - a.length || a.localeCompare(b));
  // Bounded scheme matching stays linear even for long unbroken input. Keep
  // punctuation inside URL tokens so query/parenthesis fragments stay inert.
  const urls = [...text.matchAll(urlPattern)].map(match => ({ start: match.index, end: match.index + match[0].length }));
  let urlIndex = 0;
  const spans = [];
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '#' || (start && !boundary(text[start - 1]))) continue;
    // Markdown link destinations such as [source](#tormie-source/id/1/original_text)
    // are provenance references, not user tags. Never index or display them as tags.
    if (start >= 2 && text[start - 1] === '(' && text[start - 2] === ']') continue;
    while (urls[urlIndex]?.end <= start) urlIndex++;
    if (urls[urlIndex]?.start <= start && start < urls[urlIndex].end) { start = urls[urlIndex].end - 1; continue; }
    let tag = known.find(value => text.startsWith(value, start) && boundary(text[start + value.length]));
    let end;
    if (tag) end = start + tag.length;
    else {
      end = start + 1;
      while (end < text.length && !boundary(text[end])) end++;
      tag = normalizeTag(text.slice(start, end));
    }
    if (tag) spans.push({ tag, start, end });
    start = Math.max(start, end - 1);
  }
  return spans;
}

export const extractTags = (text, catalog = []) => [...new Set(tagSpans(text, catalog).map(value => value.tag))].slice(0, 200);

export function mergeTags(metadata, inline) {
  const values = new Map();
  for (const value of [...metadata, ...inline]) {
    // Accepted metadata stays exact even when it has no navigation path.
    const key = normalizeTag(value) ?? value;
    if (!values.has(key)) values.set(key, value);
  }
  return [...values.values()];
}

export function tagCompletion(text, caret) {
  if (!Number.isInteger(caret) || caret < 0 || caret > text.length || !boundary(text[caret])) return null;
  const match = text.slice(0, caret).match(/#([\p{L}\p{N}\p{M}_/-]{0,80})$/u);
  if (!match) return null;
  const start = caret - match[1].length - 1;
  if (!boundary(start ? text[start - 1] : undefined)) return null;
  const prefix = text.slice(0, start).match(/\S*$/u)[0];
  if (prefix.search(urlPattern) !== -1) return null;
  return { start, end: caret, query: match[1] };
}

// Citation paths are an internal provenance namespace, not personal tags.
export function isInternalSourceTag(value) {
  const tag = normalizeTag(value);
  return !!tag && (tag === '#tormie-source' || tag.startsWith('#tormie-source/'));
}

export function recentTags(tags, limit = 6) {
  return tags.filter(tag => !isInternalSourceTag(tag.path ?? tag) && typeof tag.last_used_at === 'string' && tag.last_used_at)
    .sort((a, b) => b.last_used_at.localeCompare(a.last_used_at) || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export function rankTagCompletions(tags, query) {
  const fold = value => value.normalize('NFKC').toLowerCase();
  const needle = fold(query);
  const matches = tags.flatMap(tag => {
    const path = tag?.path;
    if (typeof path !== 'string' || normalizeTag(path) !== path) return [];
    const name = fold(path.slice(1));
    const leaf = name.split('/').at(-1);
    let rank = 0;
    if (needle) {
      if (name === needle) rank = 0;
      else if (name.startsWith(needle)) rank = 1;
      else if (leaf.startsWith(needle)) rank = 2;
      else if (name.includes(needle)) rank = 3;
      else if (/^[a-z]{3,}$/u.test(needle) && oneTagEdit(needle, leaf)) rank = 4;
      else return [];
    }
    return [{ ...tag, rank }];
  }).sort((a, b) => a.rank - b.rank || b.count - a.count || a.path.localeCompare(b.path));
  if (needle) return matches.slice(0, 6);
  const recent = recentTags(matches);
  return recent.length ? recent : matches.slice(0, 6);
}

function oneTagEdit(a, b) {
  if (!/^[a-z]+$/u.test(b) || Math.abs(a.length - b.length) > 1) return false;
  const index = [...a].findIndex((char, i) => char !== b[i]);
  if (index === -1) return b.length === a.length + 1;
  if (a.length !== b.length) {
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return short.slice(index) === long.slice(index + 1);
  }
  return a.slice(index + 1) === b.slice(index + 1)
    || (a[index] === b[index + 1] && a[index + 1] === b[index] && a.slice(index + 2) === b.slice(index + 2));
}
