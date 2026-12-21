// Pure citation identity, passage and attribute rules shared by the service and
// every client surface. Keep DOM, icons and preview UI out of this module.

// A citation is a pointer into host-verified evidence, never a read permission.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LAYERS = new Set(['original_text', 'derived_transcript']);
const PREFIX = '#tormie-source/';

// A streaming fragment may stop anywhere inside an internal link. Keep
// its label readable until the normal Markdown + evidence checks can bind it.
// Never modify the saved message or construct a link from incomplete data.
export function pendingCitationText(text) {
  const start=text.lastIndexOf('](');
  if(start<0)return text;
  const target=text.slice(start+2);
  if(!PREFIX.startsWith(target)&&!target.startsWith(PREFIX))return text;
  if(/[)\s]/u.test(target))return text;
  const label=text.lastIndexOf('[',start);
  if(label<0||/[\]\n]/u.test(text.slice(label+1,start)))return text;
  return text.slice(0,label)+text.slice(label+1,start);
}

export function normalizeCitation(value) {
  if (!value || !UUID.test(value.record_id || '') || !Number.isSafeInteger(value.version) || value.version < 1) return null;
  const coordinate = value.coordinate ?? 'original_text';
  if (!LAYERS.has(coordinate) || (value.source_hash !== undefined && (typeof value.source_hash !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.source_hash)))) return null;
  return { record_id: value.record_id.toLowerCase(), version: value.version, coordinate,
    ...(value.source_hash ? { source_hash: value.source_hash } : {}),
    ...(typeof value.captured_at === 'string' && Number.isFinite(Date.parse(value.captured_at)) ? { captured_at: value.captured_at } : {}) };
}
export function citationKey(value) {
  const ref = normalizeCitation(value);
  return ref ? `${ref.record_id}:${ref.version}:${ref.coordinate}` : '';
}
export function citationHref(value) {
  const ref = normalizeCitation(value);
  return ref ? `${PREFIX}${ref.record_id}/${ref.version}/${ref.coordinate}` : '';
}
export function citationPassage(source) {
  const { quote, range_codepoints: range } = source || {};
  if (!source?.source_hash || typeof quote !== 'string' || !quote || !Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)) return null;
  if (range[0] < 0 || range[1] - range[0] !== [...quote].length) return null;
  return { quote, range_codepoints: [...range] };
}
export function citationPassageOffset(text, source) {
  const passage = citationPassage(source);
  if (!passage || passage.range_codepoints[1] > text.length) return -1;
  const [start] = passage.range_codepoints;
  let count = 0, offset = 0;
  for (const char of text) {
    if (count === start) break;
    count++;
    offset += char.length;
  }
  return count === start && text.startsWith(passage.quote, offset) ? offset : -1;
}
export function citationFromHref(href, sources = []) {
  if (typeof href !== 'string' || !href.startsWith(PREFIX)) return null;
  const match = /^#tormie-source\/([^/]+)\/([1-9]\d*)\/(original_text|derived_transcript)$/.exec(href);
  if (!match) return null;
  const ref = normalizeCitation({ record_id: match[1], version: Number(match[2]), coordinate: match[3] });
  if (!ref) return null;
  const found = sources.map(source => ({ source, ref: normalizeCitation(source) }))
    .filter(item => citationKey(item.ref) === citationKey(ref));
  // Conflicting revision hashes must not select an arbitrary original.
  if (!found.length || new Set(found.map(item => item.ref.source_hash).filter(Boolean)).size > 1) return null;
  const selected = found.find(item => item.ref.source_hash) || found[0];
  return { ...selected.ref, ...citationPassage(selected.source) };
}
export function citationAttributes(href, sources) {
  const ref = citationFromHref(href, sources);
  return ref ? { href: citationHref(ref), className: 'card-citation', 'data-card-citation': JSON.stringify(normalizeCitation(ref)), 'aria-haspopup': 'dialog' } : null;
}
