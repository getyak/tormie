import { randomUUID } from 'node:crypto';
import { fail, sha, validateID } from './store.mjs';
import { normalizeTag } from './tags.mjs';
import { recordTextLayer } from './record-text.mjs';
import {evaluateNotes} from './note-eval.mjs';

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const points = value => [...value];
const fold = value => String(value).normalize('NFKC').toLowerCase();
const recordIdentity = value => `${value.record_id}:${value.version}`;
const identity = value => `${recordIdentity(value)}:${value.coordinate ?? 'default'}`;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const fingerprint = value => sha(JSON.stringify(canonical(value)));
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const fields = new Set(['captured_at', 'created_at', 'updated_at']);
const kinds = new Set(['text', 'audio', 'image', 'video', 'file']);
const MAX_REFS = 20;
const MAX_TEXT_POINTS = 20000;
const schemaRef = { type: 'object', properties: { record_id: { type: 'string' }, version: { type: 'integer', minimum: 1 }, source_hash: { type: 'string' }, coordinate: { enum: ['original_text', 'derived_transcript'] } }, required: ['record_id', 'version'], additionalProperties: false };
const schemaRefs = { type: 'array', items: schemaRef, maxItems: MAX_REFS };
const queryProperties = { query: { type: 'string', maxLength: 500 }, mode: { enum: ['literal', 'semantic', 'hybrid'] }, filters: { type: 'object' }, limit: { type: 'integer', minimum: 1, maximum: 20 }, cursor: { type: ['string', 'null'] } };
const definition = (name, description, properties, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

export const CARD_TOOL_NAMES = Object.freeze(['tormie_notes_search', 'tormie_notes_read', 'tormie_notes_on_date', 'tormie_notes_terms', 'tormie_notes_related', 'tormie_groups_preview', 'tormie_context_build', 'tormie_collection_save', 'tormie_notes_list', 'tormie_eval']);
export const cardToolDefinitions = [
  definition(CARD_TOOL_NAMES[0], 'Search authorized cards with literal terms, tags and date filters. Semantic modes report literal fallback.', queryProperties),
  definition(CARD_TOOL_NAMES[1], 'Read one exact saved text layer using Unicode codepoint offsets. Omit coordinate for the existing body; use derived_transcript for attached spoken words. Attachments are separate.', { ...schemaRef.properties, offset: { type: 'integer', minimum: 0 }, length: { type: 'integer', minimum: 1, maximum: MAX_TEXT_POINTS } }, ['record_id', 'version']),
  definition(CARD_TOOL_NAMES[2], 'Find captured, created or modified cards on inclusive calendar dates in an IANA timezone.', { ...queryProperties, date: { type: 'string' }, start_date: { type: 'string' }, end_date: { type: 'string' }, timezone: { type: 'string' }, field: { enum: [...fields] } }),
  definition(CARD_TOOL_NAMES[3], 'Extract deterministic literal terms and exact source spans, without a model or stored index.', { refs: schemaRefs, max_terms: { type: 'integer', minimum: 1, maximum: 20 }, language: { type: 'string', maxLength: 40 } }, ['refs']),
  definition(CARD_TOOL_NAMES[4], 'Find lexical candidates from exact seeds and explicit query expansions. Similarity does not imply agreement.', { ...queryProperties, seeds: schemaRefs, expansions: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 10 } }, ['seeds']),
  definition(CARD_TOOL_NAMES[5], 'Validate a temporary Agent-proposed grouping. Titles and relationships remain inferred; originals are unchanged.', { candidates: schemaRefs, groups: { type: 'array', maxItems: 10, items: { type: 'object', properties: { title: { type: 'string', maxLength: 160 }, members: schemaRefs, rationale: { type: 'string', maxLength: 1000 } }, required: ['title', 'members'], additionalProperties: false } } }, ['candidates', 'groups']),
  definition(CARD_TOOL_NAMES[6], 'Build a bounded transient pack of exact excerpts, prioritizing pinned sources and reporting omissions.', { task: { type: 'string', maxLength: 1000 }, refs: schemaRefs, pinned_refs: schemaRefs, groups: { type: 'array', maxItems: 10 }, byte_budget: { type: 'integer', minimum: 512, maximum: 32768 } }, ['refs']),
  definition(CARD_TOOL_NAMES[7], 'Save a reviewed derived collection with separate derivative permission, exact sources and revision protection.', { title: { type: 'string', maxLength: 160 }, draft: { type: 'object' }, reviewed: { const: true }, expected_revision: { type: 'integer', minimum: 0 }, collection_id: { type: 'string' } }, ['title', 'draft', 'reviewed', 'expected_revision']),
  definition(CARD_TOOL_NAMES[8], 'List authorized notes using stable pages. Follow next_cursor to reach all granted notes; previews are not full reads and one page is not the whole library.', {filters:{type:'object'},limit:queryProperties.limit,cursor:queryProperties.cursor}),
  definition(CARD_TOOL_NAMES[9], 'Run a synchronous JavaScript function body with explicit return over exact admitted note snapshots. The immutable notes array contains {ref,text,captured_at,tags,kind}. No computer files, credentials, imports or network are available. Results are derived and coverage describes only the supplied batch, never the whole library.', {code:{type:'string',maxLength:16384},refs:schemaRefs}, ['code','refs'])
];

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
function normalizeFilters(value = {}) {
  if (!plain(value) || Object.keys(value).some(key => ![...fields, 'tags', 'kinds', 'timezone'].includes(key))) fail(400, 'invalid_card_filter', 'Use supported card filters.');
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
function queryWords(value) {
  boundedText(value, 'Query', 500);
  const words = [...new Set(fold(value).trim().split(/\s+/u).filter(Boolean))];
  if (words.length > 20) fail(400, 'invalid_card_arguments', 'Use at most 20 literal query terms.');
  return words;
}
function markUsage(result) {
  result.byte_usage = 0;
  for (let attempt = 0; attempt < 5; attempt++) { const count = bytes(result); if (result.byte_usage === count) break; result.byte_usage = count; }
  return result;
}
function requireFits(result, budget) {
  if (bytes(result) > budget) fail(413, 'card_budget_too_small', 'The structured evidence envelope does not fit this byte budget.');
  return result;
}

export class CardTools {
  constructor(store) {
    this.store = store;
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
    if (scope.kind === 'selected' && !scope.refs.some(item => recordIdentity(item) === recordIdentity(requested))) fail(403, 'card_out_of_scope', 'This exact card version is outside the granted scope.');
    // validateSources checks current ownership/deletion and then the immutable
    // revision. An edit preserves that revision; deletion never resurrects it.
    const checked = this.store.validateSources(user, [{ record_id: requested.record_id, version: requested.version, quote: '' }])[0];
    if (requested.source_hash !== undefined && requested.source_hash !== checked.source_hash) fail(409, 'source_hash_mismatch', 'The source hash does not match this saved revision.');
    const grant = scope.kind === 'selected' && scope.refs.find(item => recordIdentity(item) === recordIdentity(requested));
    if (grant?.source_hash !== undefined && grant.source_hash !== checked.source_hash) fail(409, 'source_hash_mismatch', 'The granted source hash no longer matches.');
    const row = this.store.db.prepare('SELECT snapshot,hash FROM revisions WHERE user_id=? AND record_id=? AND version=?').get(user, requested.record_id, requested.version);
    if (!row) fail(409, 'source_version_missing', 'The cited source version is unavailable.');
    const record = JSON.parse(row.snapshot), layer = recordTextLayer(record, requested.coordinate);
    return { record, text: layer.text, ref: { record_id: requested.record_id, version: requested.version, source_hash: row.hash, coordinate: layer.coordinate }, coordinate: layer.coordinate };
  }
  resolveMany(user, values, scope, options) {
    const resolved = referenceList(values, options).map(value => this.resolve(user, value, scope));
    return [...new Map(resolved.map(source => [identity(source.ref), source])).values()];
  }
  execute(user, name, args = {}, { scope: rawScope, budget = 4000, key, runId, allowCollectionSave = false, signal } = {}) {
    const scope = this.scope(rawScope);
    if (allowCollectionSave === true) scope.allowCollectionSave = true;
    if (!CARD_TOOL_NAMES.includes(name)) fail(404, 'unknown_card_tool', 'Unknown card tool.');
    if (!plain(args) || bytes(args) > 64000) fail(400, 'invalid_card_arguments', 'Use bounded card-tool arguments.');
    budget = integer(budget, 4000, 512, 32768);
    let result;
    switch (name) {
      case 'tormie_notes_search': result = this.search(user, args, scope, budget); break;
      case 'tormie_notes_on_date': result = this.onDate(user, args, scope, budget); break;
      case 'tormie_notes_read': result = this.read(user, args, scope, budget); break;
      case 'tormie_notes_terms': result = this.terms(user, args, scope, budget); break;
      case 'tormie_notes_related': result = this.related(user, args, scope, budget); break;
      case 'tormie_groups_preview': result = this.groups(user, args, scope, budget); break;
      case 'tormie_context_build': result = this.context(user, args, scope, Math.min(budget, integer(args.byte_budget ?? args.budget_bytes, budget, 512, 32768))); break;
      case 'tormie_collection_save': result = this.save(user, args, scope, budget, key, runId); break;
      case 'tormie_notes_list': {
        if(Object.keys(args).some(key=>!['filters','limit','cursor'].includes(key)))fail(400,'invalid_card_arguments','Listing accepts only filters, limit and cursor.');
        result=this.query(user,{...args,query:''},scope,budget);break;
      }
      case 'tormie_eval': return this.evaluate(user,args,scope,budget,signal);
    }
    return requireFits(result, budget);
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
  eligible(user, scope) {
    const parameters = [user, user];
    let selected = 'v.version=r.version';
    if (scope.kind === 'selected') {
      selected = scope.refs.length ? '(' + scope.refs.map(value => { parameters.push(value.record_id, value.version); return '(v.record_id=? AND v.version=?)'; }).join(' OR ') + ')' : '0';
    }
    // Every selectable field comes from the frozen revision, never the current
    // text/tags of a selected historical card.
    const bodyDerived = `(json_extract(v.snapshot,'$.meta.text_layer')='derived_transcript' OR ((json_extract(v.snapshot,'$.meta.text_layer') IS NULL OR json_extract(v.snapshot,'$.meta.text_layer') IN ('',0)) AND json_extract(v.snapshot,'$.meta.source')='ios' AND json_extract(v.snapshot,'$.kind')='audio' AND json_type(v.snapshot,'$.meta.transcript.derived')='true'))`;
    return { sql: `SELECT r.id,v.version,v.hash,v.snapshot,json_extract(v.snapshot,'$.text') AS text,
      CASE WHEN ${bodyDerived} THEN 'derived_transcript' ELSE 'original_text' END AS coordinate,
      CASE WHEN ${bodyDerived} THEN NULL WHEN json_type(v.snapshot,'$.meta.transcript.derived')='true' AND json_type(v.snapshot,'$.meta.transcript.text')='text' THEN json_extract(v.snapshot,'$.meta.transcript.text') END AS transcript_text,
      json_extract(v.snapshot,'$.tags') AS tags,json_extract(v.snapshot,'$.kind') AS kind,json_extract(v.snapshot,'$.captured_at') AS captured_at,json_extract(v.snapshot,'$.created_at') AS created_at,json_extract(v.snapshot,'$.updated_at') AS updated_at FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id WHERE r.user_id=? AND v.user_id=? AND r.deleted_at IS NULL AND ${selected}`, parameters };
  }
  query(user, args, scope, budget, extra = {}) {
    const mode = args.mode ?? 'literal';
    if (!['literal', 'semantic', 'hybrid'].includes(mode)) fail(400, 'invalid_card_arguments', 'Unknown search mode.');
    const words = extra.words ?? queryWords(args.query ?? args.q ?? '');
    const filters = normalizeFilters(args.filters);
    const limit = integer(args.limit, 12, 1, 20);
    const eligible = this.eligible(user, scope), where = [], parameters = [...eligible.parameters];
    const matches = field => words.map(word => { parameters.push(word, word); return `(instr(tormie_card_fold(${field}),?)>0 OR EXISTS(SELECT 1 FROM json_each(tags) literal_tag WHERE instr(tormie_card_fold(literal_tag.value),?)>0))`; }).join(extra.any ? ' OR ' : ' AND ');
    const bodyMatch = words.length ? matches('text') : '1';
    const transcriptMatch = words.length ? `transcript_text IS NOT NULL AND (${matches('transcript_text')})` : '0';
    where.push('(body_match OR transcript_match)');
    for (const field of fields) if (filters[field]) for (const bound of ['gte', 'lt']) if (filters[field][bound]) { where.push(`${field}${bound === 'gte' ? '>=' : '<'}?`); parameters.push(filters[field][bound]); }
    for (const tag of filters.tags || []) { where.push("EXISTS(SELECT 1 FROM json_each(tags) t WHERE tormie_card_tag(t.value)=? COLLATE BINARY OR substr(tormie_card_tag(t.value),1,length(?)+1)=?||'/' COLLATE BINARY)"); parameters.push(tag, tag, tag); }
    if (filters.kinds?.length) { where.push(`kind IN (${filters.kinds.map(() => '?').join(',')})`); parameters.push(...filters.kinds); }
    const filtered = `WITH eligible AS (${eligible.sql}), matched AS (SELECT *,(${bodyMatch}) AS body_match,(${transcriptMatch}) AS transcript_match FROM eligible), filtered AS (SELECT id,version,hash,snapshot,CASE WHEN body_match THEN text ELSE transcript_text END AS text,CASE WHEN body_match THEN coordinate ELSE 'derived_transcript' END AS coordinate,tags,kind,captured_at,created_at,updated_at FROM matched WHERE ${where.join(' AND ')})`;
    const dataRevision = this.store.db.prepare('SELECT COALESCE(MAX(seq),0) AS revision FROM changes WHERE user_id=?').get(user).revision;
    const signature = fingerprint({ user, scope, words, filters, dataRevision, related: extra.seedRefs ?? null });
    let from = 'filtered', querySQL = filtered;
    let excluded;
    if (extra.seedRefs) {
      const ids = [...new Set(extra.seedRefs.map(value => value.record_id))], texts = [...new Set(extra.seedTexts)];
      const exclusion = `id NOT IN (${ids.map(() => '?').join(',')}) AND text NOT IN (${texts.map(() => '?').join(',')})`;
      const counted = this.store.db.prepare(`${filtered} SELECT count(*) AS total,sum(CASE WHEN id IN (${ids.map(() => '?').join(',')}) THEN 1 ELSE 0 END) AS self FROM filtered`).get(...parameters, ...ids);
      querySQL += `, remaining AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY text ORDER BY captured_at DESC,id DESC) AS duplicate_rank FROM filtered WHERE ${exclusion}), distinct_cards AS (SELECT * FROM remaining WHERE duplicate_rank=1)`;
      parameters.push(...ids, ...texts); from = 'distinct_cards';
      const count = this.store.db.prepare(`${querySQL} SELECT count(*) AS total FROM distinct_cards`).get(...parameters).total;
      excluded = { self: counted.self || 0, duplicates: counted.total - (counted.self || 0) - count };
    }
    let cursorWhere = '';
    if (args.cursor != null) {
      let cursor;
      try { if (typeof args.cursor !== 'string' || args.cursor.length > 1200) throw new Error(); cursor = JSON.parse(Buffer.from(args.cursor, 'base64url').toString()); } catch { fail(400, 'invalid_card_cursor', 'The card cursor is invalid.'); }
      if (!plain(cursor) || cursor.s !== signature || typeof cursor.t !== 'string' || typeof cursor.i !== 'string' || !Number.isInteger(cursor.v)) fail(409, 'invalid_card_cursor', 'This cursor belongs to another query, scope or data revision.');
      cursorWhere = ' WHERE (captured_at<? OR (captured_at=? AND id<?) OR (captured_at=? AND id=? AND version<?))'; parameters.push(cursor.t, cursor.t, cursor.i, cursor.t, cursor.i, cursor.v);
    }
    const rows = this.store.db.prepare(`${querySQL} SELECT * FROM ${from}${cursorWhere} ORDER BY captured_at DESC,id DESC,version DESC LIMIT ?`).all(...parameters, limit + 1);
    const eligibleCount = this.store.db.prepare(`SELECT count(*) AS count FROM (${eligible.sql})`).get(...eligible.parameters).count;
    const result = { items: [], next_cursor: null, effective_mode: 'literal', semantic_available: false, coverage: { eligible_revisions: eligibleCount, indexed_revisions: 0, exhaustive: false }, ...(excluded ? { excluded, relationships_inferred: false } : {}), ...(extra.resolved_bounds ? { resolved_bounds: extra.resolved_bounds } : {}) };
    const returnedRows = [];
    const cursorFor = row => Buffer.from(JSON.stringify({ s: signature, t: row.captured_at, i: row.id, v: row.version })).toString('base64url');
    for (const row of rows.slice(0, limit)) {
      const resolved = this.resolve(user, { record_id: row.id, version: row.version, source_hash: row.hash, coordinate: row.coordinate }, scope);
      const item = this.preview(resolved, words, 180);
      result.items.push(item); returnedRows.push(row);
      result.next_cursor = rows.length > returnedRows.length ? cursorFor(row) : null;
      while (bytes(result) > budget && points(item.preview).length > 8) this.shortenPreview(item, Math.floor(points(item.preview).length * 0.7));
      if (bytes(result) > budget) { result.items.pop(); returnedRows.pop(); break; }
    }
    const last = returnedRows.at(-1);
    result.next_cursor = last && (rows.length > returnedRows.length) ? cursorFor(last) : null;
    result.coverage.exhaustive = !result.next_cursor;
    if (rows.length && !last) fail(413, 'card_budget_too_small', 'A card reference and paging cursor do not fit this budget.');
    return requireFits(result, budget);
  }
  search(user, args, scope, budget) { return this.query(user, args, scope, budget); }
  onDate(user, args, scope, budget) {
    const timezone = args.timezone ?? args.filters?.timezone ?? 'UTC', formatter = timezoneFormatter(timezone);
    const start = calendarDate(args.date ?? args.start_date), end = calendarDate(args.end_date ?? args.date ?? args.start_date);
    if (end < start) fail(400, 'invalid_card_date', 'The end date precedes the start date.');
    const field = args.field ?? args.date_field ?? 'captured_at';
    if (!fields.has(field)) fail(400, 'invalid_card_filter', 'Choose capture, creation or modification date.');
    const resolved_bounds = { field, timezone, gte: dateBoundary(start, formatter, true), lt: dateBoundary(nextDate(end), formatter) };
    const filters = normalizeFilters(args.filters);
    if (filters[field] && (filters[field].gte !== resolved_bounds.gte || filters[field].lt !== resolved_bounds.lt)) fail(400, 'invalid_card_filter', 'Calendar dates and absolute bounds conflict.');
    return this.query(user, { ...args, filters: { ...filters, [field]: { gte: resolved_bounds.gte, lt: resolved_bounds.lt }, timezone } }, scope, budget, { resolved_bounds });
  }
  preview(resolved, words = [], length = 180) {
    const chars = points(resolved.text);
    return { ref: resolved.ref, preview: chars.slice(0, length).join(''), coordinate: resolved.coordinate, range_codepoints: [0, Math.min(chars.length, length)], text_truncated: chars.length > length, captured_at: resolved.record.captured_at, matched_terms: words.filter(word => fold(resolved.text).includes(word) || resolved.record.tags.some(tag => fold(tag).includes(word))), match_kind: 'literal' };
  }
  shortenPreview(item, length) { item.preview = points(item.preview).slice(0, length).join(''); item.range_codepoints[1] = item.range_codepoints[0] + points(item.preview).length; item.text_truncated = true; }
  read(user, args, scope, budget) {
    const resolved = this.resolve(user, args.ref ?? args, scope), chars = points(resolved.text);
    const offset = integer(args.offset ?? args.offset_codepoints, 0, 0, chars.length), length = integer(args.length ?? args.limit_codepoints, 4000, 1, MAX_TEXT_POINTS);
    const result = { ref: resolved.ref, text: chars.slice(offset, offset + length).join(''), coordinate: resolved.coordinate, range_codepoints: [offset, Math.min(chars.length, offset + length)], total_codepoints: chars.length, text_truncated: offset + length < chars.length, next_offset: offset + length < chars.length ? offset + length : null };
    while (bytes(result) > budget && result.text.length) {
      result.text = points(result.text).slice(0, Math.floor(points(result.text).length * 0.8)).join('');
      result.range_codepoints[1] = offset + points(result.text).length;
      result.next_offset = result.range_codepoints[1] < chars.length ? result.range_codepoints[1] : null;
      result.text_truncated = result.next_offset !== null;
    }
    if (offset < chars.length && !result.text.length) fail(413, 'card_budget_too_small', 'A source reference and text do not fit this budget.');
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
  related(user, args, scope, budget) {
    const sources = this.resolveMany(user, args.seeds ?? args.seed_refs ?? args.refs, scope);
    const expansions = args.expansions ?? args.query_expansions ?? [];
    if (!Array.isArray(expansions) || expansions.length > 10) fail(400, 'invalid_card_arguments', 'Use at most 10 explicit query expansions.');
    for (const expansion of expansions) boundedText(expansion, 'Query expansion', 100, false);
    const query = args.query ?? args.task ?? '';
    let words = queryWords(query);
    if (!words.length) words = [...new Set(sources.flatMap(source => (fold(points(source.text).slice(0, MAX_TEXT_POINTS).join('')).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]+/gu) || []).slice(0, 8)))].slice(0, 10);
    words = [...new Set([...words, ...expansions.map(fold)])].slice(0, 20);
    if (!words.length) fail(400, 'invalid_card_arguments', 'Add a literal query for seeds without extractable words.');
    return this.query(user, args, scope, budget, { words, any: true, seedRefs: sources.map(source => source.ref), seedTexts: sources.map(source => source.text) });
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
