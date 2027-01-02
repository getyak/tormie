import { derivedRecordBody } from '../apps/web/record-text-layer.mjs';
import {expandSearchCards} from './search-card.mjs';
import {createNoteLinks} from './note-links.mjs';
import { observationConcept } from './notes-research.mjs';
import { randomUUID } from 'node:crypto';
import { fail, sha, validateID } from './store.mjs';
import { normalizeTag } from './tags.mjs';
import { recordTextLayer } from './record-text.mjs';
import {evaluateNotes} from './note-eval.mjs';
import { prepareCardQuery, matchCardLayer, cardExcerpt, conceptQuery, matchConceptLayer, rankCardMatch, noteFilterTerms, partialCardQueryTerms, supportsSpellingTolerance, aliasQueryPlan } from './card-search.mjs';
import { flushNoteIndex, noteIndexMatch, notePlaceTextSQL } from './note-index.mjs';
import { cardMetadata, omitCardDetails } from './card-evidence.mjs';
import { foldCardText, relatedNoteTerms, segmentNoteQuery } from '../apps/web/note-filter-terms.mjs';
import { mediaCondition, mediaQueryConflict, mediaQueryKind, matchesMedia, mixedMediaQuery } from './media-query.mjs';
import { foldPlace } from './place-search.mjs';
import { parseRelativeTimeQuery, validTimeZone } from '../apps/web/retrieval-time.mjs';
import { cosineSimilarity, decodeVector } from './semantic-index.mjs';

const inlineText = Symbol('read-authorized search');
const researchFeed = Symbol('note research feed');
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const compareBinary = (left, right) => left === right ? 0 : left < right ? -1 : 1;
const points = value => [...value];
const clipPoints = (value, max) => { const chars = points(String(value ?? '')); return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join(''); };
const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/;
function pointWidth(text, unit) {
  const high = text.charCodeAt(unit);
  if (high < 0xd800 || high > 0xdbff) return 1;
  const low = text.charCodeAt(unit + 1);
  return low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
}
function measureCodePoints(text) {
  if (!surrogatePair.test(text)) return { total: text.length, supplementary: false };
  let total = 0;
  for (let unit = 0; unit < text.length; unit += pointWidth(text, unit)) total++;
  return { total, supplementary: true };
}
function codeUnitAfter(text, unit, count) {
  for (let point = 0; point < count; point++) unit += pointWidth(text, unit);
  return unit;
}
function boundedExcerpt(text, offset, length, supplementary) {
  if (!supplementary) return count => text.slice(offset, offset + count);
  const start = codeUnitAfter(text, 0, offset);
  const end = codeUnitAfter(text, start, length);
  const selection = points(text.slice(start, end));
  return count => selection.slice(0, count).join('');
}
const fold = foldCardText;
const recordIdentity = value => `${value.record_id}:${value.version}`;
const identity = value => `${recordIdentity(value)}:${value.coordinate ?? 'default'}`;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const fingerprint = value => sha(JSON.stringify(canonical(value)));
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const fields = new Set(['captured_at', 'created_at', 'updated_at']);
const kinds = new Set(['text', 'audio', 'image', 'video', 'file']);
// Common framing alone is not a link. Explicit queries can still search for these words.
const weakBridge=new Set(['感觉','觉得','今天','昨天','最近','时候','一个','事情','越来越','真的','自己','可以','重要','这个','那个','feel','feeling','today','yesterday','think','just','really','about','that','this','was','with','have','been','from','for','and','the']);
// Inverse document frequency within the same granted result set. A rare
// clue years ago can outrank a fresh generic match. Count identical copies
// once and retain integer scores for stable cursor pagination.
function weightSeedTerms(rows) {
  const copies=new Map(),frequency=new Map();
  for(const {text_hash,clues} of rows){
    // Equal bodies can still have different matching tags.
    if(!copies.has(text_hash))copies.set(text_hash,new Set());
    const counted=copies.get(text_hash);
    for(const clue of clues)if(!counted.has(clue)){
      counted.add(clue);
      frequency.set(clue,(frequency.get(clue)??0)+1);
    }
  }
  for(const row of rows){
    const weight=row.clues.reduce((sum,clue)=>sum+Math.log((copies.size+1)/(1+frequency.get(clue))),0);
    row.score+=Math.round(100*weight);
  }
}
const MAX_REFS = 20;
const MAX_TEXT_POINTS = 20000;
import { WordIndex } from './word-index.mjs';
import { z } from 'zod';
import { CARD_TOOL_NAMES, WORD_TOOLS, cardToolDefinitions } from '../packages/knowledge/card-schema.mjs';
export { CARD_TOOL_NAMES, cardToolDefinitions, cardToolBudget } from '../packages/knowledge/card-schema.mjs';

const wordInputs = new Map(cardToolDefinitions.filter(t=>WORD_TOOLS.includes(t.name))
  .map(t=>[t.name,z.fromJSONSchema(t.inputSchema)]));
function boundedText(value, label, maximum, empty = true) {
  if (typeof value !== 'string' || points(value).length > maximum || (!empty && !value.trim())) fail(400, 'invalid_card_arguments', `${label} must be a bounded string.`);
  return value;
}
function integer(value, fallback, min, max) {
  const number = value === undefined ? fallback : value;
  if (!Number.isInteger(number) || number < min || number > max) fail(400, 'invalid_card_arguments', `Use an integer between ${min} and ${max}.`);
  return number;
}
function reference(value) {
  if (!plain(value)) fail(400, 'invalid_card_reference', 'Use an exact card reference.');
  validateID(value.record_id);
  if (!Number.isInteger(value.version) || value.version < 1) fail(400, 'invalid_card_reference', 'An exact saved version is required.');
  if (value.source_hash !== undefined && (typeof value.source_hash !== 'string' || value.source_hash.length > 128)) fail(400, 'invalid_card_reference', 'The source hash is invalid.');
  if (value.coordinate !== undefined && !['original_text', 'derived_transcript'].includes(value.coordinate)) fail(400, 'invalid_source_coordinate', 'Choose original text or a derived transcript.');
  return { record_id: value.record_id, version: value.version, ...(value.source_hash !== undefined ? { source_hash: value.source_hash } : {}), ...(value.coordinate !== undefined ? { coordinate: value.coordinate } : {}) };
}
function referenceList(value, { empty = false, max = MAX_REFS } = {}) {
  if (!Array.isArray(value) || value.length > max || (!empty && !value.length)) fail(400, 'invalid_card_reference', `Use ${empty ? 'at most' : 'one to'} ${max} exact card references.`);
  return value.map(reference);
}
function uniqueRefs(values) { return [...new Map(values.map(value => [identity(value), value])).values()]; }
function groupedStats(rows,args,base,formatter,budget) {
  const {group_by,order_by='count_desc',include_ties=true}=args;
  if (!['day','week','month','quarter','year','weekday','kind'].includes(group_by) ||
      !['count_desc','count_asc','key_asc','key_desc'].includes(order_by) || typeof include_ties!=='boolean')
    fail(400,'invalid_card_arguments','Choose a supported grouping and ordering.');
  const offset=integer(args.offset,0,0,Number.MAX_SAFE_INTEGER);
  const top=integer(args.top,Number.MAX_SAFE_INTEGER,1,Number.MAX_SAFE_INTEGER);
  const byNote=new Map(), counts=new Map();
  for (const {id,kind,stamp} of rows) {
    let key=kind;
    if (group_by!=='kind') {
      const date=formatter.format(Date.parse(stamp));
      const weekday=(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;
      switch (group_by) {
        case 'day': key=date; break;
        case 'week': key=calendarShift(date,-weekday); break;
        case 'month': key=date.slice(0,7); break;
        case 'quarter': key=date.slice(0,4)+'-Q'+Math.ceil(Number(date.slice(5,7))/3); break;
        case 'year': key=date.slice(0,4); break;
        case 'weekday': key=String(weekday+1); break;
      }
    }
    if (byNote.has(id)) {
      if (byNote.get(id)!==key) fail(400,'ambiguous_stats_scope','Choose one version per note before grouping.');
      continue;
    }
    byNote.set(id,key);
    counts.set(key,(counts.get(key)??0)+1);
  }
  const ranked=[...counts].map(([key,count])=>({key,count})).sort((a,b)=>{
    const diff=order_by.startsWith('count_') ? (a.count-b.count)*(order_by==='count_desc'?-1:1) : 0;
    return diff || compareBinary(a.key,b.key)*(order_by==='key_desc'?-1:1);
  });
  let end=Math.min(top,ranked.length);
  if (include_ties && order_by.startsWith('count_'))
    while (end<ranked.length && ranked[end].count===ranked[end-1].count) end++;
  const revision=fingerprint({base,group_by,order_by,top,include_ties,ranked});
  if (offset>end || ((offset || args.revision!==undefined) && args.revision!==revision))
    fail(409,'stats_revision_changed','Use the same grouping and revision, or restart from the first page.');
  const result={...base,group_by,order_by,count:byNote.size,total_groups:ranked.length,selected_groups:end,
    as_of:new Date().toISOString(),revision,groups:[],next_offset:null};
  if (group_by==='kind') { delete result.field; delete result.timezone; }
  for (let i=offset;i<end;i++) {
    result.groups.push(ranked[i]);
    result.next_offset=i+1<end?i+1:null;
    if (bytes(result)>budget) {
      result.groups.pop();
      if (!result.groups.length) fail(413,'card_budget_too_small','One group and its continuation do not fit.');
      result.next_offset=i;
      break;
    }
  }
  return result;
}
function normalizeFilters(value = {}, defaultTimeZone = 'UTC', scope) {
  if (!plain(value) || Object.keys(value).some(key => ![...fields, 'tags', 'kinds', 'timezone', 'relative', 'media'].includes(key))) fail(400, 'invalid_card_filter', 'Use supported card filters.');
  const result = {};
  for (const field of fields) if (value[field] !== undefined) {
    const bounds = value[field];
    if (!plain(bounds) || !Object.keys(bounds).length || Object.keys(bounds).some(key => !['gte', 'lt'].includes(key))) fail(400, 'invalid_card_filter', 'Date bounds use gte and lt.');
    result[field] = {};
    for (const bound of ['gte', 'lt']) if (bounds[bound] !== undefined) {
      if (typeof bounds[bound] !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(bounds[bound]) || !Number.isFinite(Date.parse(bounds[bound]))) fail(400, 'invalid_card_filter', 'Date filters require absolute ISO timestamps.');
      result[field][bound] = new Date(bounds[bound]).toISOString();
    }
    if (result[field].gte && result[field].lt && result[field].gte >= result[field].lt) fail(400, 'invalid_card_filter', 'Date range must have a positive duration.');
  }
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags) || value.tags.length > 20 || value.tags.some(tag => !normalizeTag(tag))) fail(400, 'invalid_card_filter', 'Use at most 20 complete tag paths.');
    result.tags = [...new Set(value.tags.map(normalizeTag))].sort();
  }
  if (value.kinds !== undefined) {
    if (!Array.isArray(value.kinds) || value.kinds.length > kinds.size || value.kinds.some(kind => !kinds.has(kind))) fail(400, 'invalid_card_filter', 'Unknown card kind.');
    result.kinds = [...new Set(value.kinds)].sort();
  }
  if (value.media !== undefined) {
    if (!scope || scope.includeAttachments === false || !['image','audio','video','file','attachment'].includes(value.media))
      fail(400, 'invalid_card_filter', 'Choose an available attachment type.');
    result.media = value.media;
  }
  if (value.relative !== undefined) {
    const relative = value.relative;
    if (!plain(relative) || Object.keys(relative).some(key => !['range', 'timezone'].includes(key)) || !relativeRanges.has(relative.range)) fail(400, 'invalid_card_filter', 'Choose a supported relative range.');
    if (result.captured_at) fail(400, 'invalid_card_filter', 'Use either a relative range or captured_at bounds.');
    if (relative.timezone !== undefined) timezoneFormatter(relative.timezone);
    if (relative.timezone !== undefined && value.timezone !== undefined && relative.timezone !== value.timezone) fail(400, 'invalid_card_filter', 'Use one timezone for relative filters.');
    const timezone = relative.timezone ?? value.timezone ?? defaultTimeZone;
    const bounds = resolveRelativeRange(relative.range, timezone);
    result.relative = { range: relative.range, timezone, ...bounds };
    result.captured_at = { gte: bounds.gte, lt: bounds.lt };
    result.timezone = timezone;
  }
  if (value.timezone !== undefined) { timezoneFormatter(value.timezone); result.timezone = value.timezone; }
  return result;
}
function timezoneFormatter(timezone) {
  if (typeof timezone !== 'string' || timezone.length > 100 || /^[+-]/.test(timezone)) fail(400, 'invalid_card_timezone', 'Use an IANA timezone.');
  try { return new Intl.DateTimeFormat('en-CA-u-ca-iso8601', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { fail(400, 'invalid_card_timezone', 'Use an IANA timezone.'); }
}
function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) fail(400, 'invalid_card_date', 'Use a valid calendar date, YYYY-MM-DD.');
  return value;
}
export function chatReferenceDay(value) {
  if (!plain(value) || Object.keys(value).length !== 2) fail(400, 'invalid_reference_day', 'Provide the reference date and timezone.');
  timezoneFormatter(value.timezone);
  return { date:calendarDate(value.date), timezone:value.timezone };
}
function nextDate(value) { return new Date(Date.parse(`${value}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); }
function dateBoundary(value, formatter, requireDate = false) {
  const localDate = timestamp => {
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(part => [part.type, part.value]));
    return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
  };
  const center = Date.parse(`${value}T00:00:00Z`);
  let low = center - 172800000, high = center + 172800000;
  // Calendar-date comparison stays valid through short/long DST days, including
  // zones whose first local instant is later than midnight.
  while (low < high) { const middle = Math.floor((low + high) / 2); if (localDate(middle) < value) low = middle + 1; else high = middle; }
  if (requireDate && localDate(low) !== value) fail(400, 'invalid_card_date', 'That calendar date does not exist in this timezone.');
  return new Date(low).toISOString();
}
const relativeRanges = new Set(['today','yesterday','last_7_days','last_30_days','this_week','last_week','this_month','last_month','this_year','last_year']);
function calendarShift(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function resolveRelativeRange(range, timezone = 'UTC', acceptedAt = Date.now()) {
  if (!relativeRanges.has(range)) fail(400, 'invalid_card_filter', 'Choose a supported relative range.');
  const formatter = timezoneFormatter(timezone), today = formatter.format(acceptedAt);
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  const firstOfMonth = today.slice(0, 7) + '-01';
  const nextMonthFirst = month === 12 ? (year + 1) + '-01-01' : year + '-' + String(month + 1).padStart(2, '0') + '-01';
  const lastMonthFirst = month === 1 ? (year - 1) + '-12-01' : year + '-' + String(month - 1).padStart(2, '0') + '-01';
  const mondayOffset = -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7);
  let start, end;
  switch (range) {
    case 'today': start = today; end = calendarShift(today, 1); break;
    case 'yesterday': start = calendarShift(today, -1); end = today; break;
    case 'last_7_days': start = calendarShift(today, -6); end = calendarShift(today, 1); break;
    case 'last_30_days': start = calendarShift(today, -29); end = calendarShift(today, 1); break;
    case 'this_week': start = calendarShift(today, mondayOffset); end = calendarShift(start, 7); break;
    case 'last_week': start = calendarShift(today, mondayOffset - 7); end = calendarShift(today, mondayOffset); break;
    case 'this_month': start = firstOfMonth; end = nextMonthFirst; break;
    case 'last_month': start = lastMonthFirst; end = firstOfMonth; break;
    case 'this_year': start = year + '-01-01'; end = (year + 1) + '-01-01'; break;
    case 'last_year': start = (year - 1) + '-01-01'; end = year + '-01-01'; break;
  }
  return { gte: dateBoundary(start, formatter), lt: dateBoundary(end, formatter) };
}
export function scanCalendarScope(scope, requestedYear, timezone='UTC', acceptedAt=Date.now()){
  const formatter=timezoneFormatter(timezone);
  const today=formatter.format(acceptedAt);
  const current=Number(formatter.formatToParts(acceptedAt).find(part=>part.type==='year').value);
  const calendar={today,timezone};
  if(!requestedYear)return {scope,calendar};
  const year=['今年','this year'].includes(requestedYear)?current:
    ['去年','last year'].includes(requestedYear)?current-1:parseInt(requestedYear,10);
  const from=dateBoundary(year+'-01-01',formatter);
  const before=dateBoundary((year+1)+'-01-01',formatter);
  const captured_from=Date.parse(scope.captured_from)>Date.parse(from)?scope.captured_from:from;
  const captured_before=Date.parse(scope.captured_before)<Date.parse(before)?scope.captured_before:before;
  if(Date.parse(captured_from)>=Date.parse(captured_before))
    fail(400,'invalid_scan_scope','The requested year falls outside the current Notes filter.');
  return {scope:{...scope,captured_from,captured_before},calendar:{...calendar,captured_from,captured_before}};
}
export function previousMonthNotes(text, timezone, acceptedAt = Date.now()) {
  if (typeof text !== 'string' || timezone === undefined) return null;
  const question = text.trim();
  const patterns = [
    ['zh-Hans', /^总结我上个月所有关于([^。！？\r\n]{1,120}?)的(?:记录|笔记)[。！!]?$/u],
    ['zh-Hant', /^總結我上個月所有關於([^。！？\r\n]{1,120}?)的(?:記錄|筆記)[。！!]?$/u],
    ['ja', /^先月の?(.{1,120}?)(?:に関する|についての|の)(?:ノート|記録|メモ)を(?:すべて|全部)?(?:要約|まとめ)(?:して|て)(?:ください)?[。！!]?$/u],
    ['en', /^summarize all my ([^.!?\r\n]{1,120}?) (?:notes|records) from last month[.!]?$/iu],
  ];
  const found = patterns.map(([language, pattern]) => [language, pattern.exec(question)]).find(([, match]) => match);
  const language = found?.[0] ?? 'en';
  const q = found?.[1]?.[1].trim();
  if (!q) return null;
  const formatter = timezoneFormatter(timezone);
  const parts = Object.fromEntries(formatter.formatToParts(acceptedAt).map(part => [part.type, part.value]));
  const before = `${parts.year.padStart(4, '0')}-${parts.month}-01`;
  const previous = new Date(`${before}T00:00:00Z`);
  previous.setUTCDate(0);
  const from = previous.toISOString().slice(0, 7) + '-01';
  return {
    scope: { q, sort:'oldest', captured_from:dateBoundary(from,formatter), captured_before:dateBoundary(before,formatter) },
    month: from.slice(0, 7),
    timezone,
    language,
  };
}
function queryWords(value, { allowQuestion = false } = {}) {
  boundedText(value, 'Query', 500);
  const words = [...new Set(fold(value).trim().split(/\s+/u).filter(Boolean))];
  if (words.length > 20 && allowQuestion) return [fold(value).trim()];
  if (words.length > 20) fail(400, 'invalid_card_arguments', 'Use at most 20 literal query terms.');
  return words;
}
function markUsage(result) {
  result.byte_usage = 0;
  for (let attempt = 0; attempt < 5; attempt++) { const count = bytes(result); if (result.byte_usage === count) break; result.byte_usage = count; }
  return result;
}
function assetSearchText(record) {
  const assets = Array.isArray(record?.assets) ? record.assets : [];
  return assets.map(asset => typeof asset === 'string' ? null : asset?.filename)
    .filter(name => typeof name === 'string' && name.trim()).join('\n');
}
function attachmentExcerpt(assetText, match, limit = 240) {
  const terms = (match?.matches ?? []).map(hit => String(hit.matched_text ?? hit.query ?? '')).filter(Boolean);
  if (!assetText || !terms.length) return null;
  const haystack = assetText.toLowerCase();
  let index = -1;
  for (const term of terms) {
    const at = haystack.indexOf(term.toLowerCase());
    if (at >= 0 && (index < 0 || at < index)) index = at;
  }
  if (index < 0) return null;
  const chars = points(assetText), start = Math.max(0, points(assetText.slice(0, index)).length - 60);
  const end = Math.min(chars.length, start + limit);
  return { text: chars.slice(start, end).join(''), truncated: start > 0 || end < chars.length };
}
function seedPersonTerms(text, directory) {
  const folded = fold(text), terms = [];
  for (const entry of directory) {
    const name = String(entry?.name ?? '').trim(), alias = String(entry?.alias ?? '').trim();
    let matched = false;
    for (const surface of [name, alias]) {
      const key = fold(surface).trim();
      if (!key) continue;
      if (/^[a-z0-9][a-z0-9 _-]*$/iu.test(key)) {
        if (new RegExp('(?<![\\p{L}\\p{N}])' + key.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'u').test(folded)) matched = true;
      } else if (folded.includes(key)) matched = true;
      if (matched) break;
    }
    if (!matched) continue;
    for (const surface of [name, alias]) {
      const key = fold(surface).trim();
      if (key && !terms.includes(key)) terms.push(key);
    }
  }
  return terms;
}
function requireFits(result, budget) {
  if (bytes(result) > budget) fail(413, 'card_budget_too_small', 'The structured evidence envelope does not fit this byte budget.');
  return result;
}

export class CardTools {
  searchCache = new Map();
  constructor(store) {
    this.store = store;
    store.words ??= new WordIndex(store,user=>this.wordManifest(user,{kind:'library'},[],{}));
    store.db.function('tormie_card_fold', { deterministic: true }, fold);
    store.db.function('tormie_card_tag', { deterministic: true }, value => normalizeTag(value));
    store.db.exec(`CREATE TABLE IF NOT EXISTS card_collections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,title TEXT NOT NULL,revision INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS card_collection_revisions(collection_id TEXT NOT NULL,user_id TEXT NOT NULL,revision INTEGER NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(collection_id,revision));`);
  }
  scope(value) {
    if (!plain(value) || !['library', 'selected'].includes(value.kind)) fail(403, 'card_scope_required', 'An explicit card-read scope is required.');
    return value.kind === 'selected' ? { ...value, refs: uniqueRefs(referenceList(value.refs, { empty: true, max: 100 })).sort((a, b) => identity(a).localeCompare(identity(b))) } : { ...value };
  }
  resolve(user, value, scope) {
    const requested = reference(value);
    const grants = scope.kind === 'selected' ? scope.refs.filter(item => recordIdentity(item) === recordIdentity(requested)) : null;
    const grant = grants?.find(item => !item.coordinate || item.coordinate === requested.coordinate)
      ?? (!requested.coordinate ? grants?.[0] : undefined);
    if (grants && !grant) fail(403, 'card_out_of_scope', 'This exact card version or text layer is outside the granted scope.');
    const feed = scope[researchFeed];
    if (feed && !this.store.db.prepare(`SELECT 1 FROM (${feed.sql}) WHERE id=? AND version=?`).get(...feed.args, requested.record_id, requested.version))
      fail(403, 'card_out_of_scope', 'This exact note is outside the active Notes search.');
    // The checked snapshot already has owned current-row and viewing-copy
    // validation. Consume that immutable revision without reading it again.
    const { original: record, reference: checked } = this.store.readAgentSourceRevision(user, requested.record_id, requested.version);
    if (requested.source_hash !== undefined && requested.source_hash !== checked.source_hash) fail(409, 'source_hash_mismatch', 'The source hash does not match this saved revision.');
    if (grant?.source_hash !== undefined && grant.source_hash !== checked.source_hash) fail(409, 'source_hash_mismatch', 'The granted source hash no longer matches.');
    const layer = recordTextLayer(record, requested.coordinate ?? grant?.coordinate);
    return { record, text: layer.text, ref: { record_id: requested.record_id, version: requested.version, source_hash: checked.source_hash, coordinate: layer.coordinate }, coordinate: layer.coordinate };
  }
  assetDerivedText(user, record) {
    const ids = (Array.isArray(record.assets) ? record.assets : []).map(asset => typeof asset === 'string' ? asset : asset?.id).filter(id => typeof id === 'string');
    if (!ids.length) return '';
    return this.store.db.prepare(`SELECT COALESCE(group_concat(text, char(10)),'') AS text FROM asset_texts WHERE user_id=? AND asset_id IN (${ids.map(() => '?').join(',')})`).get(user, ...ids).text || '';
  }
  resolveMany(user, values, scope, options) {
    const resolved = referenceList(values, options).map(value => this.resolve(user, value, scope));
    return [...new Map(resolved.map(source => [identity(source.ref), source])).values()];
  }
  scopedResearchCandidates(user, rawScope, search, excludedSources, limit) {
    const scope = this.scope(rawScope);
    scope[researchFeed] = this.store.noteResearchRecords(user, search);
    const hidden = referenceList(excludedSources, { empty: true, max: 100 });
    const eligible = this.eligible(user, scope, hidden);
    const direction = search.sort === 'oldest' ? 'ASC' : 'DESC';
    const rows = this.store.db.prepare(`SELECT id AS record_id,version,hash AS source_hash,COUNT(*) OVER () AS total
      FROM (${eligible.sql}) ORDER BY captured_at ${direction},id ${direction} LIMIT ?`).all(...eligible.parameters, limit);
    return { total: rows[0]?.total ?? 0, refs: rows.map(({total,...reference})=>reference) };
  }
  execute(user, name, args = {}, { scope: rawScope, budget = 4000, key, runId, allowCollectionSave = false, signal, excludedSources = [], noteResearchScope, proactiveRun, inlineSearch = false, contextTimeZone, semantic } = {}) {
    const scope = this.scope(rawScope);
    if (inlineSearch && ['tormie_notes_search','tormie_notes_related'].includes(name)) scope[inlineText]=true;
    if (proactiveRun) {
      // Preserve the narrower scope of reviews queued before the shared card catalog.
      scope.noteResearchScope={mode:'proactive'};
      scope[researchFeed]={sql:'SELECT record_id AS id,version FROM proactive_notes WHERE user_id=?',args:[user]};
    } else if (noteResearchScope) {
      scope.noteResearchScope = noteResearchScope;
      scope[researchFeed] = this.store.noteResearchRecords(user, noteResearchScope);
    }
    if (allowCollectionSave === true) scope.allowCollectionSave = true;
    if (!CARD_TOOL_NAMES.includes(name)) fail(404, 'unknown_card_tool', 'Unknown card tool.');
    if (!plain(args) || bytes(args) > 64000) fail(400, 'invalid_card_arguments', 'Use bounded card-tool arguments.');
    budget = integer(budget, 4000, 512, 32768);
    if (wordInputs.has(name)) return this.words(user,name,args,scope,budget,excludedSources,signal);
    let result;
    switch (name) {
      case 'tormie_notes_search': result = this.search(user, args, scope, budget, excludedSources, contextTimeZone, semantic); break;
      case 'tormie_notes_on_date': result = this.onDate(user, args, scope, budget, excludedSources, contextTimeZone); break;
      case 'tormie_notes_read': result = this.read(user, args, scope, budget); break;
      case 'tormie_notes_compare_versions': result = this.compareVersions(user, args, scope, budget); break;
      case 'tormie_notes_terms': result = this.terms(user, args, scope, budget); break;
      case 'tormie_notes_related': result = this.related(user, args, scope, budget, { excludedSources, contextTimeZone }); break;
      case 'tormie_groups_preview': result = this.groups(user, args, scope, budget); break;
      case 'tormie_context_build': result = this.context(user, args, scope, Math.min(budget, integer(args.byte_budget ?? args.budget_bytes, budget, 512, 32768))); break;
      case 'tormie_collection_save': result = this.save(user, args, scope, budget, key, runId); break;
      case 'tormie_saved_collections_search': result = this.savedCollectionsSearch(user, args, scope, budget); break;
      case 'tormie_saved_collections_read': result = this.savedCollectionsRead(user, args, scope, budget); break;
      case 'tormie_notes_list': {
        if(Object.keys(args).some(key=>!['filters','limit','cursor'].includes(key)))fail(400,'invalid_card_arguments','Listing accepts only filters, limit and cursor.');
        const sort=scope[researchFeed]&&scope.noteResearchScope.sort==='oldest'?'captured_asc':'captured_desc';
        result=this.query(user,{...args,query:'',sort},scope,budget,{excludedSources,contextTimeZone});break;
      }
      case 'tormie_notes_stats': result = this.stats(user,args,scope,excludedSources,budget,contextTimeZone); break;
      case 'tormie_eval': return this.evaluate(user,args,scope,budget,signal);
    }
    return requireFits(result, budget);
  }
  compareVersions(user, args, scope, budget) {
    if (Object.keys(args).some(key => !['before','after'].includes(key)))
      fail(400, 'invalid_card_arguments', 'Choose two exact versions of one note.');
    const before = this.resolve(user, args.before, scope);
    const after = this.resolve(user, args.after, scope);
    if (before.ref.record_id !== after.ref.record_id || before.coordinate !== after.coordinate)
      fail(400, 'different_card_versions', 'Choose two versions of the same note and text layer.');
    const older = points(before.text);
    const newer = points(after.text);
    const commonLimit = Math.min(older.length, newer.length);
    let start = 0, tail = 0;
    while (start < commonLimit && older[start] === newer[start]) start++;
    while (tail < commonLimit - start && older[older.length - tail - 1] === newer[newer.length - tail - 1]) tail++;
    const span = sequence => ({offset:start,length:sequence.length-start-tail,preview:'',truncated:false});
    const result = {sources:[before.ref,after.ref],before_span:span(older),after_span:span(newer)};
    const previewLimit = Math.min(240, Math.max(0,Math.floor((budget - bytes(result) - 24) / 24)));
    for (const [sequence, change] of [[older,result.before_span],[newer,result.after_span]]) {
      change.preview = sequence.slice(start,start+Math.min(previewLimit,change.length)).join('');
      change.truncated = change.length > previewLimit;
    }
    result.sources=[{...before.ref,quote:result.before_span.preview},{...after.ref,quote:result.after_span.preview}];
    return result;
  }
  stats(user,args,scope,excludedSources=[],budget=4000,contextTimeZone) {
    const timeZone = args.timezone ?? args.filters?.timezone ?? args.filters?.relative?.timezone ?? contextTimeZone ?? 'UTC';
    const grouped = args.group_by !== undefined;
    const allowed = grouped ? ['filters','timezone','group_by','field','top','include_ties','order_by','offset','revision'] : ['filters','timezone'];
    if (Object.keys(args).some(k=>!allowed.includes(k))) fail(400,'invalid_card_arguments','Use group_by for ranking or paging.');
    if (args.timezone !== undefined && (args.timezone !== timeZone ||
        [args.filters?.timezone,args.filters?.relative?.timezone].some(v=>v!==undefined && v!==timeZone)))
      fail(400,'invalid_card_timezone','Use a single reporting timezone.');
    const formatter=timezoneFormatter(timeZone);
    const filters=normalizeFilters(args.filters,timeZone,scope);
    const where=['r.user_id=?','r.deleted_at IS NULL',this.store.agentSourcePredicate('r')],parameters=[user];
    if(scope.kind==='selected'){
      where.push(scope.refs.length?'('+scope.refs.map(ref=>{parameters.push(ref.record_id,ref.version);return '(v.record_id=? AND v.version=?)';}).join(' OR ')+')':'0');
    }else where.push('v.version=r.version');
    const feed = scope[researchFeed];
    if (feed) {
      where.push(`v.version=r.version AND r.id IN (SELECT id FROM (${feed.sql}))`);
      parameters.push(...feed.args);
    }
    // Only metadata from the authorized exact revision participates. A later
    // edit cannot reveal new tags/kind/dates through a selected old version.
    const sql=`SELECT r.id,v.version,json_extract(v.snapshot,'$.tags') AS tags,json_extract(v.snapshot,'$.kind') AS kind,
      json_extract(v.snapshot,'$.assets') AS assets_json,
      ${[...fields].map(field=>`json_extract(v.snapshot,'$.${field}') AS ${field}`).join(',')}
      FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id WHERE ${where.join(' AND ')}`;
    const filtered=[];
    this.filterRows(filters,filtered,parameters);
    // Metadata has no text coordinate. Like contextAllows for such a ref, any
    // excluded layer of this exact version excludes its metadata contribution.
    for(const excluded of referenceList(excludedSources,{empty:true,max:100})){filtered.push('NOT (id=? AND version=?)');parameters.push(excluded.record_id,excluded.version);}
    const eligible = `FROM (${sql}) eligible${filtered.length?' WHERE '+filtered.join(' AND '):''}`;
    const base={scope:scope.kind,filters};
    if (!grouped) {
      const {count}=this.store.db.prepare(`SELECT count(DISTINCT id) AS count ${eligible}`).get(...parameters);
      return {...base,count,as_of:new Date().toISOString()};
    }
    const field=args.field ?? 'captured_at';
    if (!fields.has(field) || (args.group_by==='kind' && args.field!==undefined))
      fail(400,'invalid_card_filter','Use a date field only with calendar groups.');
    // One statement over the same eligible revisions as scalar counts. Only
    // metadata leaves SQLite. Use Intl for civil days across DST transitions.
    const rows=this.store.db.prepare(`SELECT id,kind,${field} AS stamp ${eligible}`).iterate(...parameters);
    return groupedStats(rows,args,{...base,timezone:timeZone,field},formatter,budget);
  }
  async evaluate(user,args,scope,budget,signal) {
    if(Object.keys(args).some(key=>!['code','refs'].includes(key)))fail(400,'invalid_card_arguments','Evaluation needs a code body and exact note references.');
    const sources=this.resolveMany(user,args.refs,scope);
    const refs=sources.map(source=>source.ref);
    const remaining=budget-bytes({derived:true,sources:refs})-512;
    if(remaining<128)fail(413,'card_budget_too_small','Select fewer note references for this calculation budget.');
    const notes=sources.map(({ref,text,record})=>({ref,text,captured_at:record.captured_at,tags:record.tags||[],kind:record.kind}));
    const result=await evaluateNotes({code:args.code,notes,signal,maxOutputBytes:Math.min(2048,remaining)});
    // A calculation can yield to other requests. Recheck every admitted exact
    // source before any computed result leaves this authority boundary.
    this.resolveMany(user,refs,scope);
    return requireFits({derived:true,result:result.result,coverage:result.coverage,sources:refs},budget);
  }
  eligible(user, scope, hidden = [], linked = null) {
    const parameters = [user, user];
    let selected = linked ? '1' : 'v.version=r.version';
    if (scope.kind === 'selected') {
      selected = scope.refs.length ? '(' + scope.refs.map(value => { parameters.push(value.record_id, value.version); return '(v.record_id=? AND v.version=?)'; }).join(' OR ') + ')' : '0';
    }
    if(linked){
      // A saved connection pins a revision. Intersect it with the existing
      // grant, exclusions and feed before counting, ranking or paging.
      // Bound the records join as well as the exact revision lookup. Otherwise
      // SQLite can evaluate the source predicate for every note in the library.
      const pairs=JSON.stringify([...linked.values()].map(({ref})=>[ref.record_id,ref.version]));
      selected += " AND r.id IN (SELECT json_extract(value,'$[0]') FROM json_each(?))";
      selected += " AND (v.record_id,v.version) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))";
      parameters.push(pairs,pairs);
    }
    for (const ref of hidden) {
      selected += ' AND NOT (v.record_id=? AND v.version=?)';
      parameters.push(ref.record_id, ref.version);
    }
    const feed = scope[researchFeed];
    if (feed) {
      selected += ` AND v.version=r.version AND r.id IN (SELECT id FROM (${feed.sql}))`;
      parameters.push(...feed.args);
    }
    // Every selectable field comes from the frozen revision, never the current
    // text/tags of a selected historical card.
    const bodyDerived = `tormie_derived_body(json_extract(v.snapshot,'$.meta'), json_extract(v.snapshot,'$.kind'), json_extract(v.snapshot,'$.text'))`;
    // Place associations are live, so they cannot describe a pinned revision.
    const placeText = scope.kind === 'library' && !linked ? notePlaceTextSQL('r') : 'NULL';
    return { sql: `SELECT r.id,v.version,v.hash,v.snapshot,${placeText} AS place_text,json_extract(v.snapshot,'$.text') AS text,
      CASE WHEN ${bodyDerived} THEN 'derived_transcript' ELSE 'original_text' END AS coordinate,
      CASE WHEN ${bodyDerived} THEN NULL WHEN json_type(v.snapshot,'$.meta.transcript.derived')='true' AND json_type(v.snapshot,'$.meta.transcript.text')='text' THEN json_extract(v.snapshot,'$.meta.transcript.text') END AS transcript_text,
      (SELECT group_concat(t.text, char(10)) FROM json_each(v.snapshot,'$.assets') a JOIN asset_texts t ON t.user_id=v.user_id
        AND t.asset_id=CASE WHEN json_type(a.value)='object' THEN json_extract(a.value,'$.id') ELSE a.value END WHERE t.text IS NOT NULL) AS asset_texts,
      json_extract(v.snapshot,'$.tags') AS tags,json_extract(v.snapshot,'$.kind') AS kind,json_extract(v.snapshot,'$.assets') AS assets_json,json_extract(v.snapshot,'$.captured_at') AS captured_at,json_extract(v.snapshot,'$.created_at') AS created_at,json_extract(v.snapshot,'$.updated_at') AS updated_at FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id WHERE r.user_id=? AND v.user_id=? AND r.deleted_at IS NULL AND ${this.store.agentSourcePredicate('r')} AND ${selected}`, parameters };
  }
  filterRows(filters,where,parameters) {
    if (filters.media) {
      // Check the attachment itself. A text note can carry a photo, and a
      // kind label alone is not evidence of an available file.
      const mime = "lower(json_extract(a.value,'$.mime_type'))";
      const condition = filters.media==='attachment' ? '1' : filters.media==='file'
        ? ['audio','video','image'].map(type=>`${mime} NOT LIKE '${type}/%'`).join(' AND ')
        : `${mime} LIKE ?`;
      if (!['attachment','file'].includes(filters.media)) parameters.push(filters.media+'/%');
      where.push(`EXISTS (SELECT 1 FROM json_each(assets_json) a WHERE a.type='object' AND ${condition})`);
    }
    for (const field of fields) if (filters[field]) for (const bound of ['gte', 'lt']) if (filters[field][bound]) { where.push(`${field}${bound === 'gte' ? '>=' : '<'}?`); parameters.push(filters[field][bound]); }
    for (const tag of filters.tags || []) { where.push("EXISTS(SELECT 1 FROM json_each(tags) t WHERE tormie_card_tag(t.value)=? COLLATE BINARY OR substr(tormie_card_tag(t.value),1,length(?)+1)=?||'/' COLLATE BINARY)"); parameters.push(tag, tag, tag); }
    if (filters.kinds?.length) { where.push(`kind IN (${filters.kinds.map(() => '?').join(',')})`); parameters.push(...filters.kinds); }
  }
  wordManifest(user,scope,hidden,filters) {
    const {sql,parameters}=this.eligible(user,scope,hidden), where=[];
    this.filterRows(filters,where,parameters);
    const rows=this.store.db.prepare(`SELECT id,version,hash FROM (${sql})
      ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY id`).all(...parameters);
    if(scope.kind==='selected'){
      const grants=new Map(scope.refs.map(ref=>[ref.record_id,ref]));
      if(grants.size!==scope.refs.length)fail(400,'ambiguous_word_scope','Select one version and layer per note.');
      for(const row of rows){
        const ref=grants.get(row.id);
        if(ref.source_hash && ref.source_hash!==row.hash)fail(409,'source_hash_mismatch','The source changed.');
        if(ref.coordinate)row.layer=ref.coordinate;
      }
    }
    return rows;
  }
  async words(user,name,input,scope,budget,excludedSources,signal) {
    const parsed=wordInputs.get(name).safeParse(input);
    if(!parsed.success)fail(400,'invalid_card_arguments','Check the word, dates, sort order and page fields.');
    const args=parsed.data;
    const filters=normalizeFilters(args.filters), hidden=referenceList(excludedSources,{empty:true,max:100});
    args.timezone??=filters.timezone??'UTC';
    timezoneFormatter(args.timezone);
    for(const field of ['term','contains','topic'])if(args[field]!==undefined){
      args[field]=fold(args[field].trim());
      if(!/^(?:\p{Script=Han}+|\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*)$/u.test(args[field]))
        fail(400,'invalid_card_arguments','Choose a Han phrase or one Latin word.');
    }
    if(args.term && args.contains)fail(400,'invalid_card_arguments','Choose a term or a contains filter.');
    if(name===WORD_TOOLS[2] && ([args.query,args.seed,args.topic].filter(x=>x!==undefined).length!==1 ||
        args.query?.trim()===''))fail(400,'invalid_card_arguments','Provide one topic, query or seed.');
    if(args.seed)args.seed=reference(args.seed);
    args.action=name===WORD_TOOLS[0]?'stats':'cards';
    let override=false;
    if(args.seed?.coordinate){
      const grant=scope.kind==='selected' && scope.refs.find(ref=>recordIdentity(ref)===recordIdentity(args.seed));
      if(grant?.coordinate && grant.coordinate!==args.seed.coordinate)
        fail(403,'card_out_of_scope','The selected layer does not include this seed.');
      const {record,coordinate}=this.resolve(user,args.seed,scope);
      const body=recordTextLayer(record);
      const fallback=!body.text.trim() && record.meta?.transcript?.derived===true && typeof record.meta.transcript.text==='string';
      override=coordinate!==(fallback?'derived_transcript':body.coordinate);
    }
    const getRows=()=>{
      const rows=this.wordManifest(user,scope,hidden,filters);
      if(override)for(const row of rows)if(row.id===args.seed.record_id)row.layer=args.seed.coordinate;
      return rows;
    };
    // An unfiltered question admits the same current versions as Words. Never
    // reuse the owner index for a restricted feed, even for aggregate counts.
    const research=scope.noteResearchScope;
    const wholeQuestion=research?.mode==='question' && Object.keys(research).every(k=>['mode','sort','q'].includes(k));
    const shared=!override && scope.kind==='library' && (!scope[researchFeed] || wholeQuestion) && !hidden.length &&
      !Object.keys(filters).some(key=>key!=='timezone');
    const result=await this.store.words.query(user,getRows,canonical(args),shared,signal);
    result.scope=scope.kind;
    result.filtered=!!(scope[researchFeed] || hidden.length || Object.keys(filters).length);
    if(result.items && args.action==='cards'){
      for(const item of result.items){
        const {text}=this.resolve(user,item.ref,scope);
        const literal=args.term?[args.term]:item.matched_terms;
        const match=matchCardLayer(text,[],{literal},true);
        Object.assign(item,cardExcerpt(text,match?.matches,150));
        item.read_args={...item.ref,offset:item.range_codepoints[0],length:1200};
        if(item.via){
          const origin=this.resolve(user,item.via.ref,scope);
          const clue=matchCardLayer(origin.text,[],{literal:[item.via.term]},true);
          const offset=cardExcerpt(origin.text,clue?.matches,150).range_codepoints[0];
          if(offset)item.via.offset=offset;
        }
      }
    }
    while(result.items?.length>1 && bytes(result)>budget){
      result.items.pop();
      result.next_offset=(args.offset??0)+result.items.length;
    }
    return requireFits(result,budget);
  }
  contactDirectory(user, scope) {
    if (scope.kind !== 'library') return [];
    const library = this.store.library;
    if (!library?.contacts || library.collections?.settings?.(user)?.mode === 'off') return [];
    return library.contacts.identities(user);
  }
  aliasDirectory(user, scope, mode, extra) {
    if (!['auto', 'hybrid'].includes(mode) || extra.words || extra.seedRefs) return [];
    return this.contactDirectory(user, scope);
  }
  query(user, args, scope, budget, extra = {}) {
    const mode = args.mode ?? (extra.seedRefs ? 'literal' : 'auto');
    if (!['auto', 'literal', 'fuzzy', 'semantic', 'hybrid'].includes(mode)) fail(400, 'invalid_card_arguments', 'Unknown search mode.');
    const rawQuery = extra.words?.join(' ') ?? args.query ?? args.q ?? '';
    const filtersInput = plain(args.filters) ? args.filters : null;
    const explicitDates = Boolean(filtersInput && ['captured_at', 'created_at', 'updated_at', 'relative'].some(key => filtersInput[key] !== undefined));
    const defaultTimeZone = typeof extra.contextTimeZone === 'string' && validTimeZone(extra.contextTimeZone) ? extra.contextTimeZone : 'UTC';
    const clueTimeZone = typeof filtersInput?.timezone === 'string' && validTimeZone(filtersInput.timezone) ? filtersInput.timezone : defaultTimeZone;
    let after;
    if (args.cursor != null) {
      try { if (typeof args.cursor !== 'string' || args.cursor.length > 1200) throw new Error(); after = JSON.parse(Buffer.from(args.cursor, 'base64url').toString()); } catch { fail(400, 'invalid_card_cursor', 'The card cursor is invalid.'); }
    }
    const parsedClue = !extra.words && !extra.seedRefs && ['auto', 'hybrid'].includes(mode) && !explicitDates && String(rawQuery).trim()
      ? parseRelativeTimeQuery(rawQuery, { timeZone: clueTimeZone })
      : null;
    const contentDate = parsedClue?.explicit && (extra.ignoreTimeClue || after?.content_date === true);
    const timeClue = contentDate ? null : parsedClue;
    const queryText = timeClue ? timeClue.query : rawQuery;
    const requestedSemantic = extra.semantic && !scope[researchFeed] && !extra.excludedSources?.length && mode !== 'literal' && !extra.words && !extra.seedRefs && scope.kind === 'library' && String(queryText).trim() ? extra.semantic : null;
    const semantic = requestedSemantic && !mediaQueryConflict(queryText) &&
      !(scope.includeAttachments === false && (mediaQueryKind(queryText) || mixedMediaQuery(queryText))) ? requestedSemantic : null;
    let semanticIndex = null, semanticRevision = '';
    if (semantic) {
      const rows = this.store.db.prepare(`SELECT s.record_id, s.version, s.dimensions, s.vector, s.transcript_vector, s.updated_at
        FROM note_semantic s JOIN records r ON r.id=s.record_id AND r.user_id=s.user_id AND r.version=s.version
        WHERE s.user_id=? AND s.model=? AND s.transcript_vector IS NOT NULL AND r.deleted_at IS NULL
          AND ${this.store.agentSourcePredicate('r')}`).all(user, semantic.model);
      semanticIndex = new Map();
      let latest = '';
      for (const row of rows) {
        const vector = decodeVector(row.vector, row.dimensions);
        const transcript = decodeVector(row.transcript_vector, row.dimensions);
        if (vector?.length === semantic.vector.length || transcript?.length === semantic.vector.length)
          semanticIndex.set(row.record_id, { version: row.version, vector, transcript });
        if (String(row.updated_at) > latest) latest = String(row.updated_at);
      }
      semanticRevision = rows.length + ':' + latest;
    }
    const mediaAllowed = (['auto', 'hybrid'].includes(mode) || (mode === 'semantic' && semantic)) && scope.kind === 'library' && scope.includeAttachments !== false;
    const mixedMedia = mediaAllowed ? mixedMediaQuery(queryText) : null;
    const requiredMedia = mixedMedia?.mediaKind ?? null;
    const hybrid = mode === 'hybrid' || mode === 'semantic';
    const observation=mode==='hybrid'&&!extra.words&&scope.noteResearchScope?.mode==='question'&&
      scope.noteResearchScope.q===rawQuery?observationConcept(queryText):null;
    const concept = observation??((hybrid || (mode === 'auto' && semantic)) && !extra.words ? conceptQuery(queryText) : null);
    const effectiveMode = mode === 'semantic' && !concept ? 'literal' : mode;
    const literalWords = extra.words ?? queryWords(queryText, { allowQuestion: hybrid });
    const plan = extra.words
      ? { literal: extra.words, terms: extra.words, fuzzy: ['auto', 'fuzzy'].includes(mode), segmented: ['auto', 'fuzzy'].includes(mode) }
      : prepareCardQuery(queryText, hybrid ? 'auto' : effectiveMode);
    if (hybrid) {
      plan.literal = literalWords;
      plan.fuzzy = false;
      plan.segmented = effectiveMode !== 'literal';
      plan.terms = noteFilterTerms(queryText);
    }
    if (plan.segmented && plan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented query terms.');
    const directory = this.aliasDirectory(user, scope, mode, extra);
    const aliasPlan = aliasQueryPlan(queryText, directory);
    const rawExpansions = extra.words || extra.seedRefs ? [] : (args.expansions === undefined ? [] : args.expansions);
    if (!Array.isArray(rawExpansions) || rawExpansions.length > 10) fail(400, 'invalid_card_arguments', 'Use at most 10 expansion phrases.');
    let placeTerm = ['auto', 'hybrid'].includes(mode) && scope.kind === 'library' && !extra.linked ? foldPlace(queryText) : '';
    const mediaKind = mediaAllowed ? mediaQueryKind(queryText) : null;
    const placeIDs = new Set();
    let mixedPlace = null;
    if (placeTerm && this.store.db.prepare('SELECT 1 FROM record_places WHERE user_id=? LIMIT 1').get(user)) {
      const placeRecords = name => this.store.db.prepare(`SELECT DISTINCT linked.record_id FROM record_places linked, json_each(linked.search_names) n WHERE linked.user_id=? AND n.value=?`).all(user, name);
      for (const row of placeRecords(placeTerm)) placeIDs.add(row.record_id);
      if (!placeIDs.size) {
        const names = this.store.db.prepare(`SELECT DISTINCT n.value AS name FROM record_places linked, json_each(linked.search_names) n
          WHERE linked.user_id=? AND length(n.value)>=2 AND instr(?, n.value)>0
          ORDER BY length(n.value) DESC LIMIT 8`).all(user, placeTerm);
        for (const candidate of names) {
          const name = String(candidate.name ?? '');
          if (!name) continue;
          const eastAsian = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(name);
          if (!eastAsian && !(' ' + placeTerm + ' ').includes(' ' + name + ' ')) continue;
          const residual = placeTerm.split(name).join(' ').trim();
          const clues = segmentNoteQuery(residual);
          const ids = placeRecords(name).map(row => row.record_id);
          if (!ids.length) continue;
          if (!clues.length) {
            placeTerm = name;
            for (const id of ids) placeIDs.add(id);
          } else {
            mixedPlace = { name, ids: new Set(ids), text: clues.join(' '), residual };
          }
          break;
        }
      }
    }
    const expansions = [], expansionSeen = new Set([fold(queryText).trim()].filter(Boolean));
    for (const value of rawExpansions) {
      boundedText(value, 'Expansion', 100, false);
      const text = value.trim(), key = fold(text).trim();
      if (!expansionSeen.has(key)) { expansionSeen.add(key); expansions.push(text); }
    }
    const expansionStrategies = expansions.map(value => {
      const words = queryWords(value, { allowQuestion: true });
      const expansionPlan = prepareCardQuery(value, hybrid ? 'auto' : effectiveMode);
      if (hybrid) {
        expansionPlan.literal = words;
        expansionPlan.fuzzy = false;
        expansionPlan.segmented = effectiveMode !== 'literal';
        expansionPlan.terms = noteFilterTerms(value);
      }
      if (expansionPlan.segmented && expansionPlan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented expansion terms.');
      const expansionAlias = directory.length ? aliasQueryPlan(value, directory) : null;
      const expansionConcept = hybrid ? conceptQuery(value) : null;
      const expansionLexicalPlans = effectiveMode === 'semantic' ? [] : [expansionPlan.literal, ...(expansionPlan.segmented ? [expansionPlan.terms] : [])];
      return { value, plan: expansionPlan, alias: expansionAlias, concept: expansionConcept, lexicalPlans: expansionLexicalPlans };
    });
    const mixedStrategy = mixedMedia ? (() => {
      const text = mixedMedia.terms.join(' ');
      const words = queryWords(text, { allowQuestion: true });
      const mixedPlan = prepareCardQuery(text, hybrid ? 'auto' : effectiveMode);
      if (hybrid) {
        mixedPlan.literal = words; mixedPlan.fuzzy = false;
        mixedPlan.segmented = effectiveMode !== 'literal';
        mixedPlan.terms = noteFilterTerms(text);
      }
      if (mixedPlan.segmented && mixedPlan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented query terms.');
      return { plan: mixedPlan, alias: aliasQueryPlan(text, directory), concept: hybrid ? conceptQuery(text) : null };
    })() : null;
    const mixedPlaceStrategy = mixedPlace ? (() => {
      const text = mixedPlace.text;
      const words = queryWords(text, { allowQuestion: true });
      const placePlan = prepareCardQuery(text, hybrid ? 'auto' : effectiveMode);
      if (hybrid) {
        placePlan.literal = words; placePlan.fuzzy = false;
        placePlan.segmented = effectiveMode !== 'literal';
        placePlan.terms = noteFilterTerms(text);
      }
      if (placePlan.segmented && placePlan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented query terms.');
      return { plan: placePlan, alias: aliasQueryPlan(text, directory), concept: hybrid ? conceptQuery(text) : null };
    })() : null;
    const combined = mixedMedia && mixedPlace ? (() => {
      const place = fold(mixedPlace.name);
      const clueTerms = mixedMedia.terms.filter(term => !fold(term).includes(place) && !place.includes(fold(term)));
      const text = clueTerms.join(' ');
      if (!text) return { mediaKind: mixedMedia.mediaKind, ids: mixedPlace.ids, text: '', strategy: null };
      const words = queryWords(text, { allowQuestion: true });
      const plan = prepareCardQuery(text, hybrid ? 'auto' : effectiveMode);
      if (hybrid) {
        plan.literal = words; plan.fuzzy = false;
        plan.segmented = effectiveMode !== 'literal';
        plan.terms = noteFilterTerms(text);
      }
      if (plan.segmented && plan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented query terms.');
      return { mediaKind: mixedMedia.mediaKind, ids: mixedPlace.ids, text, strategy: { plan, alias: aliasQueryPlan(text, directory), concept: hybrid ? conceptQuery(text) : null } };
    })() : null;
    const filters = normalizeFilters(args.filters, defaultTimeZone, scope), limit = integer(args.limit, 12, 1, 20);
    if (timeClue) { filters.captured_at = { gte: timeClue.gte, lt: timeClue.lt }; filters.timezone = timeClue.timeZone; }
    const sort = args.sort ?? (!literalWords.length ? 'captured_desc' : 'relevance');
    if (!['relevance', 'captured_desc', 'captured_asc'].includes(sort)) fail(400, 'invalid_card_arguments', 'Unknown card sort order.');
    const hidden = referenceList(extra.excludedSources ?? [], { empty: true, max: 100 });
    const eligible = this.eligible(user, scope, hidden, extra.linked), where = [], parameters = [...eligible.parameters];
    this.filterRows(filters,where,parameters);
    const dataRevision = this.store.db.prepare("SELECT COALESCE(MAX(seq),0) AS revision FROM changes WHERE user_id=? AND entity='record'").get(user).revision;
    const placeRevision = placeTerm || mixedPlace || (scope.kind === 'library' && extra.any === true) ? this.store.db.prepare("SELECT COALESCE(MAX(seq),0) AS revision FROM changes WHERE user_id=? AND entity='record_place'").get(user).revision : 0;
    const semanticVectorHash = semantic ? sha(semantic.vector instanceof Float32Array
      ? Buffer.from(semantic.vector.buffer, semantic.vector.byteOffset, semantic.vector.byteLength)
      : Buffer.from(new Float32Array(semantic.vector).buffer)) : '';
    const signature = fingerprint({ user, scope, mode, sort, query: fold(rawQuery).trim(), words: literalWords, filters, hidden, dataRevision, placeRevision, related: extra.seedRefs ?? null, automatic:extra.automaticSeed, ...(semantic ? { semantic: { model: semantic.model, threshold: semantic.threshold, contextThreshold: semantic.contextThreshold, revision: semanticRevision, vector: semanticVectorHash } } : {}), ...(requiredMedia ? { requiredMedia } : {}), ...(mixedPlace ? { mixedPlace: { name: mixedPlace.name, text: mixedPlace.text } } : {}), ...(combined ? { combined: { media: combined.mediaKind, text: combined.text } } : {}),
      ...(aliasPlan ? { alias: { query: aliasPlan.alternate, literal: aliasPlan.literal, terms: aliasPlan.terms } } : {}),
      ...(expansions.length ? { expansions, expansionAliases: expansionStrategies.map(strategy => strategy.alias ? { query: strategy.alias.alternate, literal: strategy.alias.literal, terms: strategy.alias.terms } : null) } : {}),
      ...(contentDate ? { content_date: true } : {}),
      ...(extra.linked?{links:[...extra.linked.values()]}:{}) });
    if (args.cursor != null) {
      if (!plain(after) || after.s !== signature || typeof after.i !== 'string' || !Number.isInteger(after.v) || !Number.isInteger(after.r) || typeof after.t !== 'string') fail(409, 'invalid_card_cursor', 'This cursor belongs to another query, scope or data revision.');
    }
    const seedIDs = new Set(extra.seedRefs?.map(ref => ref.record_id)), seedTexts = new Set(extra.seedTexts);
    const excluded = { self: 0, duplicates: 0 };
    const relaxed = effectiveMode === 'hybrid' && (!concept||observation) && plan.terms.length >= 2 &&
      (/[?？]/u.test(queryText) || plan.terms.length >= 5);
    // Pure number fragments from explicit dates (2026, 12, 20) overlap other
    // dates as substrings; partial recall must keep at least the content words.
    const partialTerms = relaxed ? partialCardQueryTerms(queryText, plan.terms).filter(term => !/^[0-9]+$/u.test(term)) : [];
    const partialPlan = { literal: partialTerms, segmented: false };
    const matchAliasPlan = (candidate, text, tags) => {
      if (!candidate) return null;
      const match = matchCardLayer(text, tags, candidate, extra.any === true);
      return match ? { ...match, kind: 'alias', score: 7000 + Math.min(match.matches.length, 20) * 100 } : null;
    };
    const matchAlias = (text, tags) => matchAliasPlan(aliasPlan, text, tags);
    const matchExpansions = (text, tags) => {
      for (const strategy of expansionStrategies) {
        const lexical = effectiveMode === 'semantic' ? null : matchCardLayer(text, tags, strategy.plan, extra.any === true);
        const alias = lexical ? null : matchAliasPlan(strategy.alias, text, tags);
        const conceptMatch = lexical || alias ? null : matchConceptLayer(text, tags, strategy.concept);
        const match = lexical || alias || conceptMatch;
        if (match) return { ...match, score: match.score - 1200, expansion: strategy.value };
      }
      return null;
    };
    const matchAttachments = assetText => {
      if (!assetText || effectiveMode === 'semantic') return null;
      const attempt = (candidate, penalty, expansion) => {
        const hit = matchCardLayer(assetText, [], candidate, extra.any === true);
        if (!hit) return null;
        const matches = hit.matches.map(({ range_codepoints, ...rest }) => ({ ...rest, field: 'attachment' }));
        return { ...hit, matches, kind: 'attachment', score: Math.round(hit.score * 0.6) - penalty,
          ...(expansion ? { expansion } : {}) };
      };
      const direct = attempt(plan, 0);
      if (direct) return direct;
      for (const strategy of expansionStrategies) {
        const hit = attempt(strategy.plan, 700, strategy.value);
        if (hit) return hit;
      }
      return null;
    };
    const matchPlaces = placeMatched => {
      if (!placeTerm || !placeMatched) return null;
      return { kind: 'place', matches: [{ query: queryText.trim(), matched_text: placeTerm, field: 'place', kind: 'literal' }], score: 6500 };
    };
    const matchPlaceClues = (text, tags, placeText, mixedMatched = false, assetText = '') => {
      const relatedLookup = Array.isArray(extra.words) && extra.words.length > 0 && extra.any === true;
      if ((!['auto', 'hybrid'].includes(mode) && !relatedLookup) || !placeText || (extra.seedRefs && !extra.words) || mediaKind) return null;
      if (mixedMedia && !mixedMatched) return null;
      const place = fold(placeText);
      if (!place) return null;
      const haystack = [fold(text), ...tags.map(tag => fold(tag)), fold(assetText), place].join('\n');
      const termsMatch = terms => terms?.length && (extra.any === true ? terms.some(term => haystack.includes(term)) : terms.every(term => haystack.includes(term)));
      const mediaFree = terms => terms?.filter(term => mediaQueryKind(term) === null);
      const matchPlan = candidate => {
        const literal = mediaFree(candidate?.literal);
        if (termsMatch(literal)) return literal;
        const segmented = candidate?.segmented ? mediaFree(candidate.terms) : null;
        return termsMatch(segmented) ? segmented : null;
      };
      const terms = matchPlan(plan) || matchPlan(aliasPlan);
      if (!terms) return null;
      const placeTerm = terms.find(term => place.includes(term));
      if (!placeTerm) return null;
      return { kind: 'place', matches: [{ query: queryText.trim(), matched_text: placeTerm, field: 'place', kind: 'literal' }], score: 6300 };
    };
    const matchMedia = mediaMatched => {
      if (!mediaKind || !mediaMatched) return null;
      return { kind: 'media', matches: [{ query: queryText.trim(), matched_text: mediaKind, field: 'media', kind: 'literal' }], score: 4200 };
    };
    const matchMixed = (text, tags, assetText = '') => {
      if (!mixedStrategy) return null;
      const lexical = effectiveMode === 'semantic' ? null : matchCardLayer(text, tags, mixedStrategy.plan, extra.any === true);
      const alias = lexical ? null : matchAliasPlan(mixedStrategy.alias, text, tags);
      const conceptMatch = lexical || alias ? null : matchConceptLayer(text, tags, mixedStrategy.concept);
      const direct = lexical || alias || conceptMatch;
      if (direct) return { ...direct, score: direct.score - 80 };
      if (!assetText || effectiveMode === 'semantic') return null;
      const hit = matchCardLayer(assetText, [], mixedStrategy.plan, extra.any === true);
      if (!hit) return null;
      const matches = hit.matches.map(({ range_codepoints, ...rest }) => ({ ...rest, field: 'attachment' }));
      return { ...hit, matches, kind: 'attachment', score: Math.round(hit.score * 0.6) - 80 };
    };
    const matchPlaceClue = (text, tags, assetText = '') => {
      if (!mixedPlaceStrategy) return null;
      const lexical = effectiveMode === 'semantic' ? null : matchCardLayer(text, tags, mixedPlaceStrategy.plan, extra.any === true);
      const alias = lexical ? null : matchAliasPlan(mixedPlaceStrategy.alias, text, tags);
      const conceptMatch = lexical || alias ? null : matchConceptLayer(text, tags, mixedPlaceStrategy.concept);
      const direct = lexical || alias || conceptMatch;
      if (direct) return { ...direct, score: direct.score - 60 };
      if (!assetText || effectiveMode === 'semantic') return null;
      const hit = matchCardLayer(assetText, [], mixedPlaceStrategy.plan, extra.any === true);
      if (!hit) return null;
      const matches = hit.matches.map(({ range_codepoints, ...rest }) => ({ ...rest, field: 'attachment' }));
      return { ...hit, matches, kind: 'attachment', score: Math.round(hit.score * 0.6) - 60 };
    };
    const matchCombined = (text, tags, assetText = '') => {
      if (!combined) return null;
      if (!combined.strategy) return { kind: 'media', matches: [{ query: queryText.trim(), matched_text: combined.mediaKind, field: 'media', kind: 'literal' }], score: 4100 };
      const { strategy } = combined;
      const lexical = effectiveMode === 'semantic' ? null : matchCardLayer(text, tags, strategy.plan, extra.any === true);
      const alias = lexical ? null : matchAliasPlan(strategy.alias, text, tags);
      const conceptMatch = lexical || alias ? null : matchConceptLayer(text, tags, strategy.concept);
      const direct = lexical || alias || conceptMatch;
      if (direct) return { ...direct, score: direct.score - 40 };
      if (!assetText || effectiveMode === 'semantic') return null;
      const hit = matchCardLayer(assetText, [], strategy.plan, extra.any === true);
      if (!hit) return null;
      const matches = hit.matches.map(({ range_codepoints, ...rest }) => ({ ...rest, field: 'attachment' }));
      return { ...hit, matches, kind: 'attachment', score: Math.round(hit.score * 0.6) - 40 };
    };
    const semanticMatchFor = (id, version, secondary = false) => {
      if (!semantic || !semanticIndex) return null;
      const saved = semanticIndex.get(id);
      if (!saved || saved.version !== version) return null;
      const vector = secondary ? saved.transcript : saved.vector;
      if (!vector || vector.length !== semantic.vector.length) return null;
      const similarity = cosineSimilarity(vector, semantic.vector);
      const floor = Math.min(Number(semantic.threshold), Number(semantic.contextThreshold ?? semantic.threshold));
      if (!(similarity >= floor)) return null;
      return { kind: 'semantic', matches: [],
        score: 2400 + Math.round(similarity * 500), similarity: Math.round(similarity * 10000) / 10000 };
    };
    const matchLayer = (text, tags, assetText = '', placeMatched = false, mediaMatched = false, mixedMatched = false, mixedPlaceMatched = false, combinedMatched = false, placeText = '', semanticMatch = null) => {
      const lexical = effectiveMode === 'semantic' ? null : matchCardLayer(text, tags, plan, extra.any === true);
      const alias = lexical ? null : matchAlias(text, tags);
      const expanded = lexical || alias ? null : matchConceptLayer(text, tags, concept);
      const mediaEligible = (!mixedMedia || mixedMatched) && (!mediaKind || mediaMatched);
      const aliasHaystack = [fold(text), ...tags.map(tag => fold(tag)), fold(assetText)].join('\n');
      const aliasEligible = !aliasPlan?.resolved?.length || aliasPlan.resolved.every(item =>
        [item.name, item.term].some(surface => { const key = fold(surface); return key && aliasHaystack.includes(key); }));
      const partial = !lexical && !alias && !expanded && relaxed && mediaEligible && aliasEligible ? matchCardLayer(text, tags, partialPlan, true) : null;
      const acceptable = partial?.matches.length >= 2 && partial.matches.length >= Math.ceil(partialTerms.length / 2);
      if(extra.automaticSeed && lexical){
        // Filter before comparing text layers so an incidental overlap in a
        // caption cannot displace a concrete clue from the transcript.
        const matches=lexical.matches.filter(hit=>!weakBridge.has(fold(hit.query)));
        if(!matches.length)return null;
        return rankCardMatch({...lexical,matches,score:lexical.score-100*(lexical.matches.length-matches.length)},plan,text);
      }
      const primary = lexical || alias || expanded || (acceptable ? { ...partial, kind: 'partial', score: 1600 + partial.matches.length * 100 } : null);
      const expandedMatch = primary ? null : (expansionStrategies.length ? matchExpansions(text, tags) : null);
      const matched = primary || expandedMatch || matchPlaces(placeMatched) || matchAttachments(assetText) || matchMedia(mediaMatched) || (combinedMatched ? matchCombined(text, tags, assetText) : null) || (mixedMatched ? matchMixed(text, tags, assetText) : null) || (mixedPlaceMatched ? matchPlaceClue(text, tags, assetText) : null) || matchPlaceClues(text, tags, placeText, mixedMatched, assetText) || semanticMatch;
      return rankCardMatch(matched, plan, text);
    };
    const lexicalPlans = effectiveMode === 'semantic' ? [] : [plan.literal, ...(plan.segmented ? [plan.terms] : [])];
    const lexicalBranches = extra.any ? lexicalPlans.flatMap(terms => terms.map(term => [term])) : lexicalPlans;
    // A concept branch is an OR of candidate aliases. Exact matching of all
    // concept/entity groups runs against an individual frozen layer below.
    if (relaxed) lexicalBranches.push(...partialTerms.map(term => [term]));
    if (aliasPlan) {
      const known = new Set(lexicalBranches.map(branch => JSON.stringify(branch)));
      for (const branch of [aliasPlan.literal, aliasPlan.terms]) if (!known.has(JSON.stringify(branch))) {
        known.add(JSON.stringify(branch)); lexicalBranches.push(branch);
      }
    }
    if (concept) lexicalBranches.push(...concept.groups[0].map(alias => [alias]));
    const addBranch = branch => {
      if (!branch.length) return;
      const key = JSON.stringify(branch);
      if (!lexicalBranches.some(existing => JSON.stringify(existing) === key)) lexicalBranches.push(branch);
    };
    for (const strategy of expansionStrategies) {
      if (effectiveMode !== 'semantic') for (const branch of strategy.lexicalPlans) addBranch(branch);
      if (strategy.alias) { addBranch(strategy.alias.literal); addBranch(strategy.alias.terms); }
      if (strategy.concept) for (const aliasTerm of strategy.concept.groups[0]) addBranch([aliasTerm]);
    }
    const fuzzyRisk = [plan, ...expansionStrategies.map(strategy => strategy.plan)]
      .some(candidate => candidate.fuzzy && candidate.terms.some(supportsSpellingTolerance));
    const useIndex = scope.kind === 'library' && !fuzzyRisk;
    const indexMatch = useIndex ? noteIndexMatch(user, lexicalBranches) : null;
    const base = `WITH eligible AS (${eligible.sql}) SELECT * FROM eligible`;
    const condition = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const filteredCount = this.store.db.prepare(`SELECT count(*) AS count FROM (${base}${condition})`).get(...parameters).count;
    const compareIDs = scope[researchFeed]
      ? (a, b) => sort === 'captured_asc' ? compareBinary(a.id,b.id) : compareBinary(b.id,a.id)
      : (a, b) => b.id.localeCompare(a.id);
    const compare = (a, b) => (sort === 'relevance' ? b.score - a.score : 0) ||
      (sort === 'captured_asc' ? a.captured_at.localeCompare(b.captured_at) : b.captured_at.localeCompare(a.captured_at)) ||
      compareIDs(a,b) || b.version - a.version;
    // Rank coordinates only. Cache current-library results briefly and key them
    // by the existing record/exclusion change sequence and complete grant.
    const cache = this.searchCache;
    const cached = !extra.seedRefs && scope.kind === 'library' && cache.get(signature);
    let candidates = cached?.until > Date.now() ? cached.candidates : null;
    if (!candidates) {
      candidates = [];
      // Related lookups keep the click read-only. Its fallback already
      // includes every pending owned row, so warming a large index can wait
      // for the normal search path without losing newly saved notes.
      if (indexMatch && !extra.any) flushNoteIndex(this.store, user);
      const placeMatch = placeTerm ? 'id IN (SELECT linked.record_id FROM record_places linked, json_each(linked.search_names) n WHERE linked.user_id=? AND n.value=?)' : '';
      let sql = base + condition;
      const bindings = [...parameters];
      if (indexMatch) {
        const parts = ['id IN (SELECT record_id FROM note_fulltext WHERE note_fulltext MATCH ? AND user_id=?)',
          'id IN (SELECT record_id FROM note_fulltext_pending WHERE user_id=?)'];
        bindings.push(indexMatch, user, user);
        if (placeMatch) { parts.push(placeMatch); bindings.push(user, placeTerm); }
        if (mediaKind) { const clause = mediaCondition(mediaKind, 'assets_json'); if (clause) parts.push(clause); }
        if (requiredMedia) { const clause = mediaCondition(requiredMedia, 'assets_json'); if (clause) parts.push(clause); }
        if (mixedPlace) { parts.push('id IN (SELECT linked.record_id FROM record_places linked, json_each(linked.search_names) n WHERE linked.user_id=? AND n.value=?)'); bindings.push(user, mixedPlace.name); }
        if (semantic) { parts.push('id IN (SELECT record_id FROM note_semantic WHERE user_id=? AND model=?)'); bindings.push(user, semantic.model); }
        sql += (condition ? ' AND' : ' WHERE') + ' (' + parts.join(' OR ') + ')';
      }
      for (const row of this.store.db.prepare(sql).iterate(...bindings)) {
        const tags = JSON.parse(row.tags || '[]');
        let assets = [];
        try { const parsed = JSON.parse(row.assets_json || '[]'); if (Array.isArray(parsed)) assets = parsed; } catch { /* ignore malformed legacy assets */ }
        const assetText = scope.includeAttachments === false ? '' : [assetSearchText({ assets }), row.asset_texts || ''].filter(Boolean).join('\n');
        const placeMatched = placeTerm && placeIDs.has(row.id);
        const mixedPlaceMatched = mixedPlace ? mixedPlace.ids.has(row.id) : false;
        const mediaMatched = mediaKind ? matchesMedia(row.kind, assets, mediaKind) : false;
        const mixedMatched = requiredMedia ? matchesMedia(row.kind, assets, requiredMedia) : false;
        const combinedMatched = combined ? matchesMedia(row.kind, assets, combined.mediaKind) && combined.ids.has(row.id) : false;
        // Rank only granted layers. A match count or ordering can reveal hidden words too.
        const allows = layer => scope.kind !== 'selected' || scope.refs.some(ref =>
          ref.record_id === row.id && ref.version === row.version && (!ref.coordinate || ref.coordinate === layer));
        const semanticEligible = (!mediaKind || mediaMatched) && (!requiredMedia || mixedMatched);
        const semanticMatch = semanticEligible ? semanticMatchFor(row.id, row.version) : null;
        let match = allows(row.coordinate) ? matchLayer(row.text, tags, assetText, placeMatched, mediaMatched, mixedMatched, mixedPlaceMatched, combinedMatched, row.place_text, semanticMatch) : null, coordinate = row.coordinate, text = row.text;
        const transcript = row.transcript_text === null || !allows('derived_transcript') ? null : matchLayer(row.transcript_text, tags, assetText, placeMatched, mediaMatched, mixedMatched, mixedPlaceMatched, combinedMatched, row.place_text, semanticEligible ? semanticMatchFor(row.id, row.version, true) : null);
        if (transcript && (!match || transcript.score > match.score || (transcript.score === match.score && (transcript.matches.some(hit => hit.field === 'text') && !match.matches.some(hit => hit.field === 'text'))))) {
          match = transcript; coordinate = 'derived_transcript'; text = row.transcript_text;
        }
        if (!match) continue;
        if (extra.seedRefs && seedIDs.has(row.id)) { excluded.self++; continue; }
        if (extra.seedRefs && seedTexts.has(text)) { excluded.duplicates++; continue; }
        candidates.push({ id: row.id, version: row.version, hash: row.hash, captured_at: row.captured_at, coordinate, score: match.score, place_text: row.place_text ?? '',
          ...(semantic ? { semanticTags: tags, matchKind: match.kind, ...(match.kind === 'semantic' ? { semanticOnly: true, semanticSimilarity: match.similarity } : {}) } : {}),
          ...(extra.seedRefs ? { text_hash: sha(text) } : {}),
          ...(extra.automaticSeed ? {clues:[...new Set(match.matches.map(hit=>fold(hit.query)))]} : {}) });
      }
      if (semantic && candidates.some(row => row.semanticOnly)) {
        const deterministic = candidates.filter(row => !row.semanticOnly);
        const semanticRows = candidates.filter(row => row.semanticOnly);
        const contextTags = new Set();
        for (const row of deterministic) for (const tag of row.semanticTags ?? []) contextTags.add(fold(tag));
        const threshold = Number(semantic.threshold);
        const contextThreshold = Number(semantic.contextThreshold ?? semantic.threshold);
        const selected = new Set();
        if (!deterministic.length) {
          const ranked = semanticRows.filter(row => row.semanticSimilarity >= threshold)
            .sort((a, b) => b.semanticSimilarity - a.semanticSimilarity).slice(0, 2);
          for (const row of ranked) selected.add(row.id);
        } else if (contextTags.size && deterministic.every(row => ['literal', 'attachment'].includes(row.matchKind)) && deterministic.some(row => row.matchKind === 'literal')) {
          const ranked = semanticRows.filter(row => row.semanticSimilarity >= contextThreshold &&
            (row.semanticTags ?? []).some(tag => contextTags.has(fold(tag))))
            .sort((a, b) => b.semanticSimilarity - a.semanticSimilarity).slice(0, 1);
          for (const row of ranked) selected.add(row.id);
        }
        const kept = candidates.filter(row => !row.semanticOnly || selected.has(row.id));
        candidates.length = 0; candidates.push(...kept);
      }
      if (semantic) for (const row of candidates) { delete row.semanticOnly; delete row.semanticSimilarity; delete row.semanticTags; delete row.matchKind; }
      if(extra.automaticSeed && sort==='relevance')weightSeedTerms(candidates);
      candidates.sort(compare);
      if (!extra.seedRefs && scope.kind === 'library' && candidates.length <= 1000) {
        if (cache.size >= 32) cache.delete(cache.keys().next().value);
        cache.set(signature, { until: Date.now() + 8000, candidates });
      }
    }
    const duplicates = new Set();
    const rows = extra.seedRefs && !extra.linked ? candidates.filter(row => { if (duplicates.has(row.text_hash)) { excluded.duplicates++; return false; } duplicates.add(row.text_hash); return true; }) : candidates;
    const position = after ? rows.findIndex(row => row.id === after.i && row.version === after.v && row.score === after.r && row.captured_at === after.t) : -1;
    if (after && position < 0) fail(409, 'invalid_card_cursor', 'The cursor position is unavailable. Restart this search.');
    const remaining = rows.slice(position + 1), eligibleCount = condition
      ? this.store.db.prepare(`SELECT count(*) AS count FROM (${eligible.sql})`).get(...eligible.parameters).count : filteredCount;
    const resolvedAliases = [...new Map([...(aliasPlan?.resolved ?? []), ...expansionStrategies.flatMap(strategy => strategy.alias?.resolved ?? [])]
      .map(item => [JSON.stringify([item.term,item.name]),item])).values()];
    const result = { items: [], next_cursor: null, effective_mode: semantic && mode === 'semantic' ? mode : effectiveMode, semantic_available: hybrid || Boolean(semantic), ...(semantic ? { semantic_method: hybrid || concept ? 'local_concepts+embeddings' : 'embeddings', semantic_index: { model: semantic.model, threshold: semantic.threshold, indexed: semanticIndex?.size ?? 0 } } : hybrid ? { semantic_method: 'local_concepts' } : {}),
      query_info: { terms: (plan.segmented ? plan.terms : plan.literal).slice(0, 20).map(term => points(term).slice(0, 80).join('')), ...((plan.segmented ? plan.terms : plan.literal).some(term => points(term).length > 80) ? { terms_truncated: true } : {}), sort, ...(requiredMedia ? { media_filter: requiredMedia } : {}), ...(mixedPlace ? { place_filter: mixedPlace.name } : {}), ...(combined ? { combined_filter: { media: combined.mediaKind, place: mixedPlace.name } } : {}), ...(!semantic && effectiveMode === 'literal' && mode === 'semantic' ? { fallback_reason: 'no_supported_concept' } : {}) },
      coverage: { eligible_revisions: eligibleCount, filtered_revisions: filteredCount, matched_revisions: rows.length, indexed_revisions: indexMatch ? filteredCount : 0, exhaustive: false },
      ...(observation?{expanded_terms:observation.groups[0]}:{}), ...(resolvedAliases.length ? { resolved_aliases: resolvedAliases } : {}),
      ...(expansions.length ? { expanded_queries: expansions } : {}),
      ...(extra.seedRefs ? { excluded, relationships_inferred: false } : {}), ...(extra.linked?{saved_only:true}:{}), ...(extra.resolved_bounds ? { resolved_bounds: extra.resolved_bounds } : filters.relative ? { resolved_bounds: { field: 'captured_at', timezone: filters.relative.timezone, gte: filters.relative.gte, lt: filters.relative.lt } } : timeClue ? { resolved_bounds: { field: 'captured_at', timezone: timeClue.timeZone, gte: timeClue.gte, lt: timeClue.lt } } : {}) };
    if (contentDate) result.time_clue_fallback = 'content_date';
    const cursorFor = row => Buffer.from(JSON.stringify({ s: signature, t: row.captured_at, i: row.id, v: row.version, r: row.score, ...(contentDate ? { content_date: true } : {}) })).toString('base64url');
    const originals=[];
    for (const row of remaining.slice(0, limit)) {
      const resolved = this.resolve(user, { record_id: row.id, version: row.version, source_hash: row.hash, coordinate: row.coordinate }, scope);
      const assetText = scope.includeAttachments === false ? '' : [assetSearchText(resolved.record), this.assetDerivedText(user, resolved.record)].filter(Boolean).join('\n');
      const mediaMatched = mediaKind ? matchesMedia(resolved.record.kind, resolved.record.assets ?? [], mediaKind) : false;
      const mixedMatched = requiredMedia ? matchesMedia(resolved.record.kind, resolved.record.assets ?? [], requiredMedia) : false;
      const mixedPlaceMatched = mixedPlace ? mixedPlace.ids.has(resolved.record.id) : false;
      const combinedMatched = combined ? matchesMedia(resolved.record.kind, resolved.record.assets ?? [], combined.mediaKind) && combined.ids.has(resolved.record.id) : false;
      const semanticMatch = semanticMatchFor(row.id, row.version, row.coordinate === 'derived_transcript' && !derivedRecordBody(resolved.record));
      const match = matchLayer(resolved.text, resolved.record.tags ?? [], assetText, placeTerm && placeIDs.has(row.id), mediaMatched, mixedMatched, mixedPlaceMatched, combinedMatched, row.place_text, semanticMatch);
      if (!match) continue;
      const excerpt = match.kind === 'attachment' ? attachmentExcerpt(assetText, match) : null;
      const item = { ...this.preview(resolved, [], 280), ...cardExcerpt(resolved.text, match.matches),
        matched_terms: match.matches.map(match => match.query), match_kind: match.kind,
        ...(excerpt ? { attachment_excerpt: excerpt.text, attachment_excerpt_truncated: excerpt.truncated } : {}),
        ...(match.expansion ? { matched_expansion: match.expansion } : {}),
        match_details: match.matches.slice(0, 6), matches_truncated: match.matches.length > 6,
        relevance_score: row.score, ...(match.similarity !== undefined ? { semantic_similarity: match.similarity } : {}), metadata: cardMetadata(resolved.record, filters.timezone, scope.includeAttachments) };
      item.read_args = { ...resolved.ref, offset: item.range_codepoints[0], length: Math.max(1200, item.range_codepoints[1] - item.range_codepoints[0]) };
      if(extra.linked) {
        item.match_kind='saved_link';
        item.connections=extra.linked.get(recordIdentity(resolved.ref)).connections;
      }
      result.items.push(item);
      result.next_cursor = remaining.length > result.items.length ? cursorFor(row) : null;
      while (bytes(result) > budget && omitCardDetails(item)) { /* Omit optional context before exact evidence. */ }
      while (bytes(result) > budget && points(item.preview).length > 32) Object.assign(item, cardExcerpt(resolved.text, match.matches, Math.max(32, Math.floor(points(item.preview).length * 0.7))));
      if (bytes(result) > budget) { result.items.pop(); break; }
      if(scope[inlineText])originals.push({text:resolved.text,hit:match.matches.find(m=>m.field==='text')});
    }
    const last = remaining[result.items.length - 1];
    result.next_cursor = last && remaining.length > result.items.length ? cursorFor(last) : null;
    result.coverage.exhaustive = !result.next_cursor;
    if(originals.length)expandSearchCards(result,originals,budget);
    if (remaining.length && !last) fail(413, 'card_budget_too_small', 'A card reference and paging cursor do not fit this budget.');
    return requireFits(result, budget);
  }
  search(user, args, scope, budget, excludedSources, contextTimeZone, semantic) {
    const mode = args.mode;
    const auto = mode === undefined || mode === 'auto';
    let result;
    if (auto && args.cursor != null) {
      try { result = this.query(user, args, scope, budget, { excludedSources, contextTimeZone, semantic }); }
      catch (error) {
        if (error.code !== 'invalid_card_cursor') throw error;
        try { result = this.query(user, { ...args, mode: 'hybrid' }, scope, budget, { excludedSources, contextTimeZone, semantic }); }
        catch (fallbackError) { throw fallbackError.code === 'invalid_card_cursor' ? error : fallbackError; }
      }
    } else {
      result = this.query(user, args, scope, budget, { excludedSources, contextTimeZone, semantic });
      if (auto && !result.items.length && args.cursor == null && String(args.query ?? args.q ?? '').trim()) {
        const fallback = this.query(user, { ...args, mode: 'hybrid' }, scope, budget, { excludedSources, contextTimeZone, semantic });
        if (fallback.items.length) result = { ...fallback, fallback_from: 'auto' };
      }
    }
    if (result.items.length || args.cursor != null || !['auto', 'hybrid'].includes(mode ?? 'auto')) return result;
    const raw = String(args.query ?? args.q ?? '').trim();
    const filtersInput = args.filters && typeof args.filters === 'object' && !Array.isArray(args.filters) ? args.filters : null;
    const explicitDates = Boolean(filtersInput && ['captured_at','created_at','updated_at','relative'].some(key => filtersInput[key] !== undefined));
    if (!raw || explicitDates) return result;
    const timeZone = typeof filtersInput?.timezone === 'string' && validTimeZone(filtersInput.timezone) ? filtersInput.timezone
      : typeof contextTimeZone === 'string' && validTimeZone(contextTimeZone) ? contextTimeZone : 'UTC';
    if (!parseRelativeTimeQuery(raw, { timeZone })?.explicit) return result;
    const contentOptions = { excludedSources, contextTimeZone, ignoreTimeClue: true, semantic };
    let content = this.query(user, args, scope, budget, contentOptions);
    if (auto && !content.items.length) {
      const fallback = this.query(user, { ...args, mode: 'hybrid' }, scope, budget, contentOptions);
      if (fallback.items.length) content = { ...fallback, fallback_from: 'auto' };
    }
    return content.items.length ? content : result;
  }
  onDate(user, args, scope, budget, excludedSources, contextTimeZone) {
    const timezone = args.timezone ?? args.filters?.timezone ?? (typeof contextTimeZone === 'string' && validTimeZone(contextTimeZone) ? contextTimeZone : 'UTC'), formatter = timezoneFormatter(timezone);
    const start = calendarDate(args.date ?? args.start_date), end = calendarDate(args.end_date ?? args.date ?? args.start_date);
    if (end < start) fail(400, 'invalid_card_date', 'The end date precedes the start date.');
    const field = args.field ?? args.date_field ?? 'captured_at';
    if (!fields.has(field)) fail(400, 'invalid_card_filter', 'Choose capture, creation or modification date.');
    const resolved_bounds = { field, timezone, gte: dateBoundary(start, formatter, true), lt: dateBoundary(nextDate(end), formatter) };
    if (args.filters?.relative || (args.filters?.timezone!==undefined && args.filters.timezone!==timezone))
      fail(400,'invalid_card_filter','Choose one calendar range and timezone.');
    const filters = normalizeFilters(args.filters, timezone, scope);
    if (filters[field] && (filters[field].gte !== resolved_bounds.gte || filters[field].lt !== resolved_bounds.lt)) fail(400, 'invalid_card_filter', 'Calendar dates and absolute bounds conflict.');
    return this.query(user, { ...args, filters: { ...filters, [field]: { gte: resolved_bounds.gte, lt: resolved_bounds.lt }, timezone } }, scope, budget, { resolved_bounds, excludedSources, contextTimeZone });
  }
  preview(resolved, words = [], length = 180) {
    const chars = points(resolved.text);
    return { ref: resolved.ref, preview: chars.slice(0, length).join(''), coordinate: resolved.coordinate, range_codepoints: [0, Math.min(chars.length, length)], text_truncated: chars.length > length, captured_at: resolved.record.captured_at, matched_terms: words.filter(word => fold(resolved.text).includes(word) || resolved.record.tags.some(tag => fold(tag).includes(word))), match_kind: 'literal' };
  }
  shortenPreview(item, length) { item.preview = points(item.preview).slice(0, length).join(''); item.range_codepoints[1] = item.range_codepoints[0] + points(item.preview).length; item.text_truncated = true; }
  chunk(resolved, args, budget, { metadataOnly = false, batch = false, includeAttachments = true, measure = measureCodePoints(resolved.text) } = {}) {
    const { total, supplementary } = measure;
    const offset = integer(args.offset ?? args.offset_codepoints, 0, 0, total), length = integer(args.length ?? args.limit_codepoints, 4000, 1, MAX_TEXT_POINTS);
    const result = { ref: resolved.ref, coordinate: resolved.coordinate, metadata: cardMetadata(resolved.record, undefined, includeAttachments) };
    if (metadataOnly) {
      return requireFits(result, budget);
    }
    Object.assign(result, { text: '', range_codepoints: [offset, offset], total_codepoints: total });
    const maximum = Math.min(length, total - offset);
    const excerpt = boundedExcerpt(resolved.text, offset, maximum, supplementary);
    const apply = count => {
      result.text = excerpt(count);
      result.range_codepoints[1] = offset + count;
      result.next_offset = offset + count < total ? offset + count : null;
      result.text_truncated = offset > 0 || result.next_offset !== null;
      if (!batch && result.next_offset !== null && !result.omitted_fields?.includes('next_read')) result.next_read = { ...resolved.ref, offset: result.next_offset, length };
      else delete result.next_read;
    };
    apply(Math.min(maximum, 16));
    while (bytes(result) > budget && omitCardDetails(result)) apply(Math.min(maximum, 16));
    let low = 0, high = maximum;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2); apply(middle);
      if (bytes(result) <= budget) low = middle; else high = middle - 1;
    }
    apply(low);
    // Retained tool receipts must not hold the backing string of a large note.
    if (!supplementary) result.text = points(result.text).join('');
    if (offset < total && !result.text.length) fail(413, 'card_budget_too_small', 'A source reference and text do not fit this budget.');
    return requireFits(result, budget);
  }
  read(user, args, scope, budget) {
    if (args.metadata_only !== undefined && typeof args.metadata_only !== 'boolean') fail(400, 'invalid_card_arguments', 'metadata_only must be boolean.');
    if (args.requests === undefined) {
      const source = this.resolve(user, args.ref ?? args, scope);
      return this.chunk(source, args, budget, { metadataOnly: args.metadata_only === true, includeAttachments: scope.includeAttachments });
    }
    if (!Array.isArray(args.requests) || !args.requests.length || args.requests.length > MAX_REFS || ['record_id', 'version', 'ref', 'offset', 'length', 'coordinate', 'source_hash'].some(key => args[key] !== undefined)) fail(400, 'invalid_card_arguments', 'Use one exact card or one to twenty batch requests, not both.');
    // Validate ALL refs and chunk ranges before any budget-based omission.
    const sources = args.requests.map(request => {
      const resolved = this.resolve(user, request, scope);
      const measure = measureCodePoints(resolved.text);
      integer(request.offset, 0, 0, measure.total);
      integer(request.length, 4000, 1, MAX_TEXT_POINTS);
      if (request.metadata_only !== undefined && typeof request.metadata_only !== 'boolean') fail(400, 'invalid_card_arguments', 'metadata_only must be boolean.');
      return { resolved, measure };
    });
    const result = { items: [], next_requests: [], coverage: { requested: sources.length, returned: 0, omitted: sources.length }, truncated: false };
    const next = args.requests.map((request, index) => ({ ...sources[index].resolved.ref, offset: request.offset ?? 0, length: request.length ?? 4000, ...(args.metadata_only === true || request.metadata_only === true ? { metadata_only: true } : {}) }));
    result.next_requests = next;
    requireFits(result, budget);
    const fairShare = Math.max(512, Math.floor((budget - bytes(result) - 256) / Math.min(sources.length, 4)));
    const continuations = [];
    for (let index = 0; index < sources.length; index++) {
      const tail = next.slice(index + 1), request = next[index];
      const overhead = bytes({ ...result, next_requests: [...continuations, request, ...tail] }) + 128;
      const available = request.metadata_only === true ? budget - overhead : Math.min(fairShare, budget - overhead);
      if (available < 512) break;
      let item;
      try {
        const { resolved, measure } = sources[index];
        item = this.chunk(resolved, request, available, {
          metadataOnly: request.metadata_only === true, batch: true, includeAttachments: scope.includeAttachments, measure,
        });
      }
      catch (error) { if (error.code === 'card_budget_too_small') break; throw error; }
      const resumed = item.next_offset == null ? [] : [{ ...request, offset: item.next_offset }];
      const previousNext = result.next_requests;
      result.items.push(item);
      result.next_requests = [...continuations, ...resumed, ...tail];
      result.coverage.returned = result.items.length; result.coverage.omitted = sources.length - result.items.length;
      result.truncated = result.next_requests.length > 0;
      if (bytes(result) > budget) { result.items.pop(); result.next_requests = previousNext; break; }
      continuations.push(...resumed);
    }
    result.coverage.returned = result.items.length; result.coverage.omitted = sources.length - result.items.length;
    result.truncated = result.next_requests.length > 0;
    if (!result.items.length) fail(413, 'card_budget_too_small', 'Reduce the batch size or increase its byte budget.');
    return requireFits(result, budget);
  }
  terms(user, args, scope, budget) {
    const sources = this.resolveMany(user, args.refs ?? args.sources, scope), maximum = integer(args.max_terms, 12, 1, 20), terms = new Map();
    let limited = false;
    for (const source of sources) {
      const chars = points(source.text), text = chars.slice(0, MAX_TEXT_POINTS).join(''); limited ||= chars.length > MAX_TEXT_POINTS;
      let previous = 0, offset = 0;
      for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*/gu)) {
        offset += points(text.slice(previous, match.index)).length;
        const length = points(match[0]).length;
        if (length > 1 && length <= 100) {
          const term = terms.get(match[0]) ?? { term: match[0], count: 0, occurrences: [] };
          term.count++;
          if (term.occurrences.length < 3) term.occurrences.push({ ref: source.ref, range_codepoints: [offset, offset + length] });
          terms.set(match[0], term);
        }
        offset += length; previous = match.index + match[0].length;
      }
    }
    const sorted = [...terms.values()].sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));
    const result = { method: 'literal_unicode_words', terms: sorted.slice(0, maximum), coverage: { requested_refs: sources.length, analyzed_refs: sources.length, text_truncated: limited, omitted_terms: Math.max(0, sorted.length - maximum) }, truncated: limited || sorted.length > maximum };
    while (bytes(result) > budget && result.terms.length) { result.terms.pop(); result.coverage.omitted_terms++; result.truncated = true; }
    return requireFits(result, budget);
  }
  related(user, args, scope, budget, { allowEmpty = false, excludedSources = [], contextTimeZone } = {}) {
    const seeds = args.seeds ?? args.seed_refs ?? args.refs;
    // Resolve every supplied grant before deduplication. The index in a
    // saved-link receipt refers to the caller's original array.
    const sources = args.saved_only === true
      ? referenceList(seeds).map(value => this.resolve(user,value,scope))
      : this.resolveMany(user,seeds,scope);
    const expansions = args.expansions ?? args.query_expansions ?? [];
    if (!Array.isArray(expansions) || expansions.length > 10) fail(400, 'invalid_card_arguments', 'Use at most 10 explicit query expansions.');
    for (const expansion of expansions) boundedText(expansion, 'Query expansion', 100, false);
    const query = args.query ?? args.task ?? '';
    if (args.saved_only !== undefined && typeof args.saved_only !== 'boolean')
      fail(400,'invalid_card_arguments','Use a boolean for saved_only.');
    if (args.saved_only) {
      if (query || expansions.length || (args.mode && !['auto','literal'].includes(args.mode)))
        fail(400,'invalid_card_arguments','Look up saved links separately from similarity or keyword searches.');
      const links=this.store.noteLinks??=createNoteLinks(this.store);
      const hidden=new Set(referenceList(excludedSources,{empty:true,max:100}).map(recordIdentity));
      const linked=new Map(),seen=new Set();
      for(const [index,{ref:seed}] of sources.entries()){
        if(hidden.has(recordIdentity(seed))||seen.has(identity(seed)))continue;
        seen.add(identity(seed));
        const {items}=links.list(user,seed.record_id,seed.version,this.store.noteLinkOrigins??[],{
          exactAnchor:true,
          admit:(ref,kind)=>!(kind==='outgoing'&&seed.coordinate!=='original_text') &&
            !hidden.has(recordIdentity(ref)) && (scope.kind!=='selected'||scope.refs.some(g=>recordIdentity(g)===recordIdentity(ref)))
        });
        for(const {ref,kind} of items){
          const key=recordIdentity(ref);
          if(scope.kind==='selected'&&!scope.refs.some(g=>recordIdentity(g)===key&&(!g.coordinate||g.coordinate===ref.coordinate)))continue;
          if(!linked.has(key))linked.set(key,{ref,connections:[]});
          linked.get(key).connections.push({seed_index:index,kind});
        }
      }
      return this.query(user,{...args,mode:'literal'},scope,budget,{excludedSources,linked,words:[],seedRefs:sources.map(s=>s.ref),contextTimeZone});
    }
    let words = queryWords(query);
    if (!words.length) {
      const directory = this.contactDirectory(user, scope);
      const personWords = [...new Set(sources.flatMap(({ text }) => seedPersonTerms(text, directory)))];
      // A pinned seed must not expose later place names through the query terms.
      const placeStatement = scope.kind === 'library' ? this.store.db.prepare(
        `SELECT ${notePlaceTextSQL('r')} AS place_text FROM records r WHERE r.id=? AND r.user_id=? AND r.version=?`) : null;
      const placeWords = [...new Set(sources.flatMap(({ ref }) =>
        String(placeStatement?.get(ref.record_id, user, ref.version)?.place_text ?? '').split(/\s+/u).map(fold).filter(term => [...term].length >= 2)))];
      const bySource = sources.map(({ text, record }) => {
        const topics = relatedNoteTerms(text);
        const tags = (record.tags || []).slice(0, 3).map(normalizeTag).filter(Boolean).map(fold);
        return [...topics, ...tags];
      });
      // Each selected version contributes before deeper terms from a long seed.
      const byRank = Array.from({ length: 11 }, (_, rank) => bySource.flatMap(terms => terms[rank] ? [terms[rank]] : []));
      words = [...new Set([...personWords, ...placeWords, ...byRank.flat()])].slice(0, 10);
    }
    words = [...new Set([...words, ...expansions.map(fold)])].slice(0, 20);
    if (!words.length && allowEmpty) return { items: [] };
    if (!words.length) fail(400, 'invalid_card_arguments', 'Add a literal query for seeds without extractable words.');
    return this.query(user, args, scope, budget, { excludedSources, words, any: true, automaticSeed:!query.trim()&&!expansions.length, seedRefs: sources.map(source => source.ref), seedTexts: sources.map(source => source.text), contextTimeZone });
  }
  validateGroups(user, candidates, groups, scope) {
    if (!Array.isArray(groups) || groups.length > 10) fail(400, 'invalid_card_group', 'Use at most 10 proposed groups.');
    const available = new Map(candidates.map(source => [identity(source.ref), source.ref]));
    return groups.map(group => {
      if (!plain(group)) fail(400, 'invalid_card_group', 'Use a proposed title and exact member references.');
      const title = boundedText(group.title, 'Group title', 160, false), rationale = boundedText(group.rationale ?? '', 'Group rationale', 1000);
      const members = this.resolveMany(user, group.members, scope).map(source => source.ref);
      for (const member of members) if (!available.has(identity(member))) fail(400, 'invalid_card_group', 'Group members must be proposed candidates.');
      return { title, members: members.map(member => this.resolve(user, member, scope).ref), rationale, inferred: true };
    });
  }
  groups(user, args, scope, budget) {
    const requested = referenceList(args.candidates ?? args.refs).map(value => this.resolve(user, value, scope).ref), sources = this.resolveMany(user, requested, scope);
    const groups = this.validateGroups(user, sources, args.groups ?? [], scope), assigned = new Set(groups.flatMap(group => group.members.map(identity)));
    const seen = new Set(), duplicates = requested.filter(value => { const prior = seen.has(identity(value)); seen.add(identity(value)); return prior; });
    const exactRefs = new Map(sources.map(source => [identity(source.ref), source.ref]));
    const result = { temporary: true, derived: true, groups, duplicates: duplicates.map(value => exactRefs.get(identity(value))), unassigned: sources.filter(source => !assigned.has(identity(source.ref))).map(source => source.ref), omitted_groups: 0, omitted_refs: 0, omitted_rationales: 0, truncated: false };
    if (bytes(result) > budget) for (const group of result.groups) {
      if (group.rationale) { result.omitted_rationales++; result.truncated = true; }
      group.rationale = '';
    }
    while (bytes(result) > budget && result.groups.length) { result.groups.pop(); result.omitted_groups++; result.truncated = true; }
    while (bytes(result) > budget && result.unassigned.length) { result.unassigned.pop(); result.omitted_refs++; result.truncated = true; }
    while (bytes(result) > budget && result.duplicates.length) { result.duplicates.pop(); result.omitted_refs++; result.truncated = true; }
    return requireFits(result, budget);
  }
  context(user, args, scope, budget) {
    const candidates = referenceList(args.refs ?? args.candidate_refs ?? args.selected_refs ?? [], { empty: true });
    const pins = referenceList(args.pinned_refs ?? args.pinned ?? [], { empty: true });
    const sources = this.resolveMany(user, uniqueRefs([...pins, ...candidates]), scope, { empty: true });
    const groups = args.groups ? this.validateGroups(user, sources, args.groups, scope) : [];
    const task = boundedText(args.task ?? '', 'Task', 1000);
    const times = sources.map(source => source.record.captured_at).sort();
    const result = { derived: true, task, evidence: [], time_coverage: { requested: times.length ? { start: times[0], end: times.at(-1) } : null, included: null }, coverage: { requested: sources.length, included: 0, omitted: sources.length }, byte_budget: budget, byte_usage: 0, truncated: sources.length > 0, known_gaps: ['Excerpts only; attachments are not read.'], ...(groups.length ? { groups: [] , omitted_groups: groups.length } : {}) };
    markUsage(result);
    if (bytes(result) > budget) { result.task = points(task).slice(0, 80).join(''); result.task_truncated = true; }
    for (const source of sources) {
      const item = this.preview(source, [], 240); delete item.matched_terms; delete item.match_kind;
      result.evidence.push(item);
      const update = () => {
        const included = result.evidence.map(item => item.captured_at).sort();
        result.time_coverage.included = included.length ? { start: included[0], end: included.at(-1) } : null;
        result.coverage.included = result.evidence.length; result.coverage.omitted = sources.length - result.evidence.length;
        result.truncated = !!result.coverage.omitted || result.evidence.some(item => item.text_truncated) || result.task_truncated === true || (result.omitted_groups || 0) > 0;
        markUsage(result);
      };
      update();
      while (bytes(result) > budget && points(item.preview).length > 12) { this.shortenPreview(item, Math.floor(points(item.preview).length * 0.7)); update(); }
      if (bytes(result) > budget) { result.evidence.pop(); update(); break; }
    }
    if (groups.length) {
      const included = new Set(result.evidence.map(item => identity(item.ref)));
      for (const group of groups) {
        if (!group.members.every(member => included.has(identity(member)))) continue;
        result.groups.push(group); result.omitted_groups--; markUsage(result);
        if (bytes(result) > budget) { result.groups.pop(); result.omitted_groups++; break; }
      }
    }
    result.truncated = !!result.coverage.omitted || result.evidence.some(item => item.text_truncated) || result.task_truncated === true || (result.omitted_groups || 0) > 0;
    markUsage(result);
    return requireFits(result, budget);
  }
  savedCollectionRefs(snapshot) {
    if (!plain(snapshot?.draft)) return null;
    const draft = snapshot.draft, refs = [], seen = new Set();
    const add = value => {
      if (!plain(value) || typeof value.record_id !== 'string' || !Number.isInteger(value.version)) return;
      const key = value.record_id + ':' + value.version;
      if (seen.has(key)) return;
      seen.add(key); refs.push({ record_id: value.record_id, version: value.version });
    };
    for (const value of Array.isArray(draft.refs) ? draft.refs : []) add(value);
    for (const group of Array.isArray(draft.groups) ? draft.groups : [])
      for (const member of Array.isArray(group?.members) ? group.members : []) add(member);
    for (const item of Array.isArray(draft.evidence) ? draft.evidence : []) add(item?.ref);
    return refs;
  }
  savedCollectionFreshness(user, snapshot) {
    const refs = this.savedCollectionRefs(snapshot) ?? [];
    if (!refs.length) return 0;
    const current = this.store.db.prepare('SELECT version FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL');
    let changed = 0;
    for (const ref of refs) {
      const row = current.get(user, ref.record_id);
      if (row && row.version !== ref.version) changed++;
    }
    return changed;
  }
  savedCollectionAccess(user, scope, snapshot) {
    const refs = this.savedCollectionRefs(snapshot);
    if (!refs) return false;
    if (!refs.length) return scope.kind === 'library';
    if (scope.kind === 'selected') {
      const granted = new Set(scope.refs.map(value => value.record_id + ':' + value.version));
      if (refs.some(value => !granted.has(value.record_id + ':' + value.version))) return false;
    }
    const feed = scope[researchFeed];
    if (feed) {
      const inFeed = this.store.db.prepare(`SELECT 1 FROM (${feed.sql}) WHERE id=? AND version=?`);
      if (refs.some(value => !inFeed.get(...feed.args, value.record_id, value.version))) return false;
    }
    const visible = this.store.db.prepare(`SELECT 1 FROM records r WHERE r.user_id=? AND r.id=? AND r.deleted_at IS NULL AND ${this.store.agentSourcePredicate('r')}`);
    return refs.every(value => visible.get(user, value.record_id));
  }
  savedCollectionsSearch(user, args, scope, budget) {
    if (Object.keys(args).some(key => !['query', 'limit', 'offset'].includes(key)))
      fail(400, 'invalid_card_arguments', 'Search accepts only query, limit and offset.');
    if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 500))
      fail(400, 'invalid_card_arguments', 'Use a bounded saved-collection query.');
    const rawQuery = (args.query ?? '').trim();
    const limit = integer(args.limit, 8, 1, 20), offset = integer(args.offset, 0, 0, 1000);
    const forms = [];
    if (rawQuery) {
      const terms = noteFilterTerms(rawQuery);
      if (terms.length > 40) fail(400, 'invalid_card_arguments', 'Use a shorter or simpler saved-collection query.');
      forms.push({ literal: fold(rawQuery), terms });
      const directory = this.contactDirectory(user, scope);
      const alias = directory.length ? aliasQueryPlan(rawQuery, directory) : null;
      if (alias?.query) {
        const alternate = alias.query.trim();
        const alternateTerms = noteFilterTerms(alternate);
        if (alternateTerms.length <= 40 && fold(alternate) !== fold(rawQuery))
          forms.push({ literal: fold(alternate), terms: alternateTerms });
      }
    }
    const rows = this.store.db.prepare(`SELECT c.id,c.title,c.revision,c.created_at,c.updated_at,r.snapshot
      FROM card_collections c JOIN card_collection_revisions r
        ON r.collection_id=c.id AND r.user_id=c.user_id AND r.revision=c.revision
      WHERE c.user_id=? ORDER BY c.updated_at DESC,c.id DESC`).all(user);
    const concept = rawQuery ? conceptQuery(rawQuery) : null;
    const matched = [];
    for (const row of rows) {
      let snapshot;
      try { snapshot = JSON.parse(row.snapshot); } catch { continue; }
      if (!this.savedCollectionAccess(user, scope, snapshot)) continue;
      const draft = plain(snapshot.draft) ? snapshot.draft : {};
      const title = fold(row.title ?? ''), values = [draft.task];
      for (const group of Array.isArray(draft.groups) ? draft.groups : []) {
        if (typeof group?.title === 'string') values.push(group.title);
        if (typeof group?.rationale === 'string') values.push(group.rationale);
      }
      for (const item of Array.isArray(draft.evidence) ? draft.evidence : [])
        if (typeof item?.preview === 'string') values.push(item.preview);
      const rawText = [row.title ?? '', ...values.filter(value => typeof value === 'string')].join('\n');
      const haystack = fold(rawText);
      let score = 0, matchKind = null;
      if (forms.length) {
        for (const form of forms) {
          if (!form.literal) continue;
          if (title.includes(form.literal)) { score = Math.max(score, 100); continue; }
          if (haystack.includes(form.literal)) { score = Math.max(score, 60); continue; }
          if (form.terms.length && form.terms.every(term => title.includes(term) || haystack.includes(term)))
            score = Math.max(score, 30);
        }
        if (!score && concept && matchConceptLayer(rawText, [], concept)) { score = 2500; matchKind = 'concept'; }
        if (!score) continue;
      }
      matched.push({ row, draft, score, snapshot, matchKind });
    }
    matched.sort((a, b) => b.score - a.score || String(b.row.updated_at).localeCompare(String(a.row.updated_at)) || b.row.id.localeCompare(a.row.id));
    const result = { items: [], total: matched.length, next_offset: null, coverage: { derived: true, scope: scope.kind } };
    for (const { row, draft, snapshot, matchKind } of matched.slice(offset, offset + limit)) {
      const task = typeof draft.task === 'string' ? draft.task : '';
      const changed = this.savedCollectionFreshness(user, snapshot);
      result.items.push({
        collection_id: row.id, title: row.title, revision: row.revision,
        source_count: this.savedCollectionRefs(snapshot)?.length ?? 0,
        group_count: Array.isArray(draft.groups) ? draft.groups.length : 0,
        evidence_count: Array.isArray(draft.evidence) ? draft.evidence.length : 0,
        ...(matchKind ? { match_kind: matchKind } : {}),
        sources_changed: changed > 0,
        ...(changed ? { changed_source_count: changed } : {}),
        created_at: row.created_at, updated_at: row.updated_at,
        ...(task ? { task: clipPoints(task, 160) } : {})
      });
    }
    result.next_offset = offset + result.items.length < matched.length ? offset + result.items.length : null;
    while (result.items.length > 1 && bytes(result) > budget) {
      result.items.pop();
      result.next_offset = offset + result.items.length;
    }
    return result;
  }
  savedCollectionsRead(user, args, scope, budget) {
    if (Object.keys(args).some(key => !['collection_id', 'revision', 'evidence_offset', 'limit'].includes(key)))
      fail(400, 'invalid_card_arguments', 'Reading accepts a collection id and bounded evidence paging.');
    validateID(args.collection_id);
    const revision = args.revision === undefined ? undefined : integer(args.revision, 1, 1, 2147483647);
    const offset = integer(args.evidence_offset, 0, 0, 1000), limit = integer(args.limit, 6, 1, 20);
    const row = this.store.db.prepare('SELECT * FROM card_collections WHERE id=? AND user_id=?').get(args.collection_id, user);
    if (!row) fail(404, 'not_found', 'Saved collection not found.');
    const wanted = revision ?? row.revision;
    const saved = this.store.db.prepare('SELECT snapshot FROM card_collection_revisions WHERE collection_id=? AND user_id=? AND revision=?').get(row.id, user, wanted);
    if (!saved) fail(404, 'not_found', 'Saved collection revision not found.');
    let snapshot;
    try { snapshot = JSON.parse(saved.snapshot); } catch { fail(404, 'not_found', 'Saved collection revision not found.'); }
    if (!this.savedCollectionAccess(user, scope, snapshot)) fail(404, 'not_found', 'Saved collection not found.');
    const draft = plain(snapshot.draft) ? snapshot.draft : {};
    const changed = this.savedCollectionFreshness(user, snapshot);
    const sources = this.savedCollectionRefs(snapshot).map(value => ({ record_id: value.record_id, version: value.version }));
    const groups = (Array.isArray(draft.groups) ? draft.groups : []).map(group => ({
      title: clipPoints(group?.title ?? '', 160),
      ...(typeof group?.rationale === 'string' && group.rationale ? { rationale: clipPoints(group.rationale, 240) } : {}),
      members: (Array.isArray(group?.members) ? group.members : []).filter(plain)
        .map(member => ({ record_id: member.record_id, version: member.version, ...(typeof member.coordinate === 'string' ? { coordinate: member.coordinate } : {}) }))
    })).filter(group => group.title || group.members.length);
    const evidence = (Array.isArray(draft.evidence) ? draft.evidence : []).filter(item => plain(item?.ref)).map(item => ({
      ref: { record_id: item.ref.record_id, version: item.ref.version, ...(typeof item.ref.coordinate === 'string' ? { coordinate: item.ref.coordinate } : {}) },
      ...(typeof item.coordinate === 'string' ? { coordinate: item.coordinate } : {}),
      ...(typeof item.preview === 'string' ? { preview: clipPoints(item.preview, 320) } : {}),
      ...(Array.isArray(item.range_codepoints) ? { range_codepoints: item.range_codepoints } : {})
    })).filter(item => typeof item.ref.record_id === 'string' && Number.isInteger(item.ref.version));
    const result = {
      collection: { id: row.id, title: row.title, revision: wanted, derived: true, created_at: row.created_at, updated_at: row.updated_at, source_count: sources.length },
      task: typeof draft.task === 'string' ? clipPoints(draft.task, 800) : '',
      sources, groups, evidence: evidence.slice(offset, offset + limit),
      evidence_total: evidence.length, next_evidence_offset: null, truncated: false,
      sources_changed: changed > 0, ...(changed ? { changed_source_count: changed } : {})
    };
    while (bytes(result) > budget) {
      const longRationale = result.groups.some(group => typeof group.rationale === 'string' && points(group.rationale).length > 80);
      if (longRationale) {
        for (const group of result.groups) if (typeof group.rationale === 'string' && points(group.rationale).length > 80)
          group.rationale = clipPoints(group.rationale, 80);
        result.truncated = true; continue;
      }
      if (points(result.task).length > 160) { result.task = clipPoints(result.task, 160); result.truncated = true; continue; }
      if (result.evidence.length > 1) { result.evidence.pop(); result.truncated = true; continue; }
      if (result.evidence.length === 1 && typeof result.evidence[0].preview === 'string' && points(result.evidence[0].preview).length > 100) {
        result.evidence[0].preview = clipPoints(result.evidence[0].preview, 100); result.truncated = true; continue;
      }
      if (result.groups.length) { result.groups.pop(); result.truncated = true; result.groups_truncated = true; continue; }
      if (result.sources.length > 1) { result.sources.pop(); result.truncated = true; result.sources_truncated = true; continue; }
      break;
    }
    result.next_evidence_offset = offset + result.evidence.length < evidence.length ? offset + result.evidence.length : null;
    return result;
  }
  save(user, args, scope, budget, key, runId) {
    // reviewed is a payload assertion, not authority. Adapters must obtain the
    // separate trusted save grant from a person; a model cannot mint this option.
    if (scope.allowCollectionSave !== true) fail(403, 'collection_save_forbidden', 'This scope does not grant derived collection saves.');
    if (args.reviewed !== true) fail(400, 'collection_review_required', 'Review the collection before saving.');
    const title = boundedText(args.title, 'Collection title', 160, false), draft = args.draft;
    if (!plain(draft)) fail(400, 'invalid_card_arguments', 'Use a reviewed collection draft.');
    if (draft.evidence !== undefined && (!Array.isArray(draft.evidence) || draft.evidence.length > MAX_REFS)) fail(400, 'invalid_card_arguments', 'Use at most 20 exact evidence excerpts.');
    if (draft.groups !== undefined && (!Array.isArray(draft.groups) || draft.groups.length > 10)) fail(400, 'invalid_card_group', 'Use at most 10 proposed groups.');
    const inputRefs = draft.refs ?? draft.candidate_refs ?? draft.candidates ?? draft.selected_refs ?? (draft.evidence ? draft.evidence.map(item => item.ref) : [...(draft.groups ?? []).flatMap(group => group.members), ...referenceList(draft.unassigned ?? [], { empty: true })]);
    const sources = this.resolveMany(user, inputRefs, scope), groups = this.validateGroups(user, sources, draft.groups ?? [], scope);
    const evidence = (draft.evidence ?? []).map(item => {
      if (!plain(item)) fail(400, 'invalid_card_arguments', 'Use an exact evidence excerpt.');
      const source = this.resolve(user, item.ref, scope);
      if (!sources.some(value => identity(value.ref) === identity(source.ref))) fail(400, 'invalid_card_reference', 'Evidence must belong to the reviewed collection.');
      const range = item.range_codepoints;
      if (!Array.isArray(range) || range.length !== 2 || range.some(value => !Number.isInteger(value) || value < 0) || range[1] < range[0] || range[1] > points(source.text).length || item.preview !== points(source.text).slice(...range).join('')) fail(400, 'invalid_source_quote', 'Evidence must quote the exact saved source range.');
      return { ref: source.ref, preview: item.preview, range_codepoints: range, coordinate: source.coordinate };
    });
    const normalized = { derived: true, task: boundedText(draft.task ?? '', 'Task', 1000), refs: sources.map(source => source.ref), groups, evidence };
    if (bytes(normalized) > 32000) fail(413, 'collection_too_large', 'Use a smaller reviewed collection draft.');
    const revision = integer(args.expected_revision, undefined, 0, 2147483647);
    if (args.collection_id !== undefined) validateID(args.collection_id);
    // Source validation intentionally precedes receipt replay: a stale receipt
    // must not make a deleted/inaccessible original usable again.
    return this.store.receipt(user, 'card:collection:save', key, args, () => {
      const previous = args.collection_id ? this.store.db.prepare('SELECT * FROM card_collections WHERE id=? AND user_id=?').get(args.collection_id, user) : null;
      if (args.collection_id && !previous) fail(404, 'not_found', 'Collection not found.');
      if (revision !== (previous?.revision ?? 0)) fail(409, 'collection_revision_conflict', 'Review the latest collection revision before saving.');
      const timestamp = new Date().toISOString(), id = previous?.id ?? randomUUID();
      const collection = { id, title, revision: revision + 1, derived: true, source_count: sources.length, created_at: previous?.created_at ?? timestamp, updated_at: timestamp };
      const result = requireFits({ collection }, budget);
      if (previous) this.store.db.prepare('UPDATE card_collections SET title=?,revision=?,updated_at=? WHERE id=? AND user_id=?').run(title, collection.revision, timestamp, id, user);
      else this.store.db.prepare('INSERT INTO card_collections VALUES(?,?,?,?,?,?)').run(id, user, title, collection.revision, timestamp, timestamp);
      this.store.db.prepare('INSERT INTO card_collection_revisions VALUES(?,?,?,?)').run(id, user, collection.revision, JSON.stringify({ ...collection, draft: normalized, ...(runId ? { run_id: boundedText(runId, 'Run identity', 200) } : {}) }));
      this.store.event(user, 'collection', id, collection);
      return result;
    });
  }
}
