// Navigation is derived from original text; parsing never rewrites that text.
const END = new Set(' \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”"\'');
const boundary = value => value === undefined || /\s/u.test(value) || END.has(value);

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
  const urls = [...text.matchAll(/(?:[a-z][a-z0-9+.-]{0,31}:\/\/|mailto:|www\.)\S*/giu)].map(match => ({ start: match.index, end: match.index + match[0].length }));
  let urlIndex = 0;
  const spans = [];
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '#' || (start && !boundary(text[start - 1]))) continue;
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
