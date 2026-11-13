import { randomUUID } from 'node:crypto';
import { fail, sha, validateID } from './store.mjs';
import { normalizeTag } from './tags.mjs';
import { recordTextLayer } from './record-text.mjs';
import {evaluateNotes} from './note-eval.mjs';
import { prepareCardQuery, matchCardLayer, cardExcerpt } from './card-search.mjs';
import { cardMetadata, omitCardDetails } from './card-evidence.mjs';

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
const dateBounds = { type: 'object', description: 'Absolute ISO timestamps with Z or an offset. gte is inclusive; lt is exclusive.', properties: { gte: { type: 'string', format: 'date-time' }, lt: { type: 'string', format: 'date-time' } }, additionalProperties: false, minProperties: 1 };
const filterSchema = { type: 'object', properties: {
  ...Object.fromEntries([...fields].map(field => [field, dateBounds])),
  tags: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 20, description: 'All specified tag paths must match; a parent includes descendants.' },
  kinds: { type: 'array', items: { enum: [...kinds] }, maxItems: 5 },
  timezone: { type: 'string', maxLength: 100, description: 'IANA timezone for interpreting/reporting calendar dates; absolute bounds retain their own offset.' }
}, additionalProperties: false };
const chunkProperties = { offset: { type: 'integer', minimum: 0, description: 'Unicode codepoint offset into this exact saved text layer.' }, length: { type: 'integer', minimum: 1, maximum: MAX_TEXT_POINTS } };
const metadataOnlySchema = { type: 'boolean', description: 'Return source metadata without any source text. Preserved in batch continuations.' };
const queryProperties = { query: { type: 'string', maxLength: 500, description: 'Keywords, not instructions. Omit for filter-only browsing. Example: Tormei or 想换工作.' }, mode: { enum: ['auto', 'literal', 'fuzzy', 'semantic', 'hybrid'], description: 'auto (default): literal, Chinese word segmentation and conservative Latin spelling tolerance. literal: exact normalized substrings, all words required. Semantic/hybrid report unavailable semantic retrieval and literal fallback.' }, filters: filterSchema, sort: { enum: ['relevance', 'captured_desc', 'captured_asc'] }, limit: { type: 'integer', minimum: 1, maximum: 20 }, cursor: { type: ['string', 'null'] } };
export const cardToolBudget = name => ['tormie_notes_search', 'tormie_notes_read'].includes(name) ? 10000 : 4000;
const definition = (name, description, properties, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

export const CARD_TOOL_NAMES = Object.freeze(['tormie_notes_search', 'tormie_notes_read', 'tormie_notes_on_date', 'tormie_notes_terms', 'tormie_notes_related', 'tormie_groups_preview', 'tormie_context_build', 'tormie_collection_save', 'tormie_notes_list', 'tormie_eval', 'tormie_notes_stats']);
export const cardToolDefinitions = [
  definition(CARD_TOOL_NAMES[0], 'Find authorized exact-version cards with multilingual lexical/spelling matching, strict tag/date filters, relevance sorting, source metadata, match evidence and executable read_args. Previews are partial evidence; follow next_cursor for more candidates. No semantic synonyms, model calls or attachment reads.', queryProperties),
  definition(CARD_TOOL_NAMES[1], 'Read exact saved text and source metadata. Use record_id+version for one card, OR requests for up to 20 independently chunked reads. Every batch member is authorized before output. Use metadata_only to inspect context without text. Follow next_read, next_requests or ref+next_offset; omissions are explicit. Originals and derived_transcript stay separate; attachments are not read.', { ...schemaRef.properties, ...chunkProperties, metadata_only: metadataOnlySchema, requests: { type: 'array', minItems: 1, maxItems: MAX_REFS, items: { ...schemaRef, properties: { ...schemaRef.properties, ...chunkProperties, metadata_only: metadataOnlySchema } } } }),
  definition(CARD_TOOL_NAMES[2], 'Find captured, created or modified cards on inclusive calendar dates in an IANA timezone.', { ...queryProperties, date: { type: 'string' }, start_date: { type: 'string' }, end_date: { type: 'string' }, timezone: { type: 'string' }, field: { enum: [...fields] } }),
  definition(CARD_TOOL_NAMES[3], 'Extract deterministic literal terms and exact source spans, without a model or stored index.', { refs: schemaRefs, max_terms: { type: 'integer', minimum: 1, maximum: 20 }, language: { type: 'string', maxLength: 40 } }, ['refs']),
  definition(CARD_TOOL_NAMES[4], 'Find lexical candidates from exact seeds and explicit query expansions. Similarity does not imply agreement.', { ...queryProperties, seeds: schemaRefs, expansions: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 10 } }, ['seeds']),
  definition(CARD_TOOL_NAMES[5], 'Validate a temporary Agent-proposed grouping. Titles and relationships remain inferred; originals are unchanged.', { candidates: schemaRefs, groups: { type: 'array', maxItems: 10, items: { type: 'object', properties: { title: { type: 'string', maxLength: 160 }, members: schemaRefs, rationale: { type: 'string', maxLength: 1000 } }, required: ['title', 'members'], additionalProperties: false } } }, ['candidates', 'groups']),
  definition(CARD_TOOL_NAMES[6], 'Build a bounded transient pack of exact excerpts, prioritizing pinned sources and reporting omissions.', { task: { type: 'string', maxLength: 1000 }, refs: schemaRefs, pinned_refs: schemaRefs, groups: { type: 'array', maxItems: 10 }, byte_budget: { type: 'integer', minimum: 512, maximum: 32768 } }, ['refs']),
  definition(CARD_TOOL_NAMES[7], 'Save a reviewed derived collection with separate derivative permission, exact sources and revision protection.', { title: { type: 'string', maxLength: 160 }, draft: { type: 'object' }, reviewed: { const: true }, expected_revision: { type: 'integer', minimum: 0 }, collection_id: { type: 'string' } }, ['title', 'draft', 'reviewed', 'expected_revision']),
  definition(CARD_TOOL_NAMES[8], 'List authorized notes using stable pages. Follow next_cursor to reach all granted notes; previews are not full reads and one page is not the whole library.', {filters:{type:'object'},limit:queryProperties.limit,cursor:queryProperties.cursor}),
  definition(CARD_TOOL_NAMES[9], 'Run a synchronous JavaScript function body with explicit return over exact admitted note snapshots. The immutable notes array contains {ref,text,captured_at,tags,kind}. No computer files, credentials, imports or network are available. Results are derived and coverage describes only the supplied batch, never the whole library.', {code:{type:'string',maxLength:16384},refs:schemaRefs}, ['code','refs']),
  definition(CARD_TOOL_NAMES[10], 'Count current visible notes within the granted scope using metadata only. Originals and transcripts count once; Trash and historical versions are excluded. Returns no source text or record IDs.', {filters:filterSchema})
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
  execute(user, name, args = {}, { scope: rawScope, budget = 4000, key, runId, allowCollectionSave = false, signal, excludedSources = [] } = {}) {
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
      case 'tormie_notes_stats': result = this.stats(user,args,scope,excludedSources); break;
      case 'tormie_eval': return this.evaluate(user,args,scope,budget,signal);
    }
    return requireFits(result, budget);
  }
  stats(user,args,scope,excludedSources=[]) {
    if(Object.keys(args).some(k=>k!=='filters'))fail(400,'invalid_card_arguments','Stats accepts supported metadata filters only.');
    const filters=normalizeFilters(args.filters),where=['r.user_id=?','r.deleted_at IS NULL'],parameters=[user];
    if(scope.kind==='selected'){
      where.push(scope.refs.length?'('+scope.refs.map(ref=>{parameters.push(ref.record_id,ref.version);return '(v.record_id=? AND v.version=?)';}).join(' OR ')+')':'0');
    }else where.push('v.version=r.version');
    // Only metadata from the authorized exact revision participates. A later
    // edit cannot reveal new tags/kind/dates through a selected old version.
    const sql=`SELECT r.id,v.version,json_extract(v.snapshot,'$.tags') AS tags,json_extract(v.snapshot,'$.kind') AS kind,${[...fields].map(field=>`json_extract(v.snapshot,'$.${field}') AS ${field}`).join(',')} FROM records r JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id WHERE ${where.join(' AND ')}`;
    const filtered=[];
    for(const field of fields)if(filters[field])for(const bound of ['gte','lt'])if(filters[field][bound]){filtered.push(`${field}${bound==='gte'?'>=':'<'}?`);parameters.push(filters[field][bound]);}
    for(const tag of filters.tags||[]){filtered.push("EXISTS(SELECT 1 FROM json_each(tags) t WHERE tormie_card_tag(t.value)=? COLLATE BINARY OR substr(tormie_card_tag(t.value),1,length(?)+1)=?||'/' COLLATE BINARY)");parameters.push(tag,tag,tag);}
    if(filters.kinds?.length){filtered.push(`kind IN (${filters.kinds.map(()=>'?').join(',')})`);parameters.push(...filters.kinds);}
    // Metadata has no text coordinate. Like contextAllows for such a ref, any
    // excluded layer of this exact version excludes its metadata contribution.
    for(const excluded of referenceList(excludedSources,{empty:true,max:100})){filtered.push('NOT (id=? AND version=?)');parameters.push(excluded.record_id,excluded.version);}
    const {count}=this.store.db.prepare(`SELECT count(DISTINCT id) AS count FROM (${sql}) eligible${filtered.length?' WHERE '+filtered.join(' AND '):''}`).get(...parameters);
    return {count,scope:scope.kind,as_of:new Date().toISOString(),filters};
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
    const mode = args.mode ?? (extra.seedRefs ? 'literal' : 'auto');
    if (!['auto', 'literal', 'fuzzy', 'semantic', 'hybrid'].includes(mode)) fail(400, 'invalid_card_arguments', 'Unknown search mode.');
    const literalFallback = ['semantic', 'hybrid'].includes(mode);
    const effectiveMode = literalFallback ? 'literal' : mode;
    const rawQuery = extra.words?.join(' ') ?? args.query ?? args.q ?? '';
    const literalWords = extra.words ?? queryWords(rawQuery), plan = extra.words ? { literal: extra.words, terms: extra.words, fuzzy: ['auto', 'fuzzy'].includes(effectiveMode), segmented: ['auto', 'fuzzy'].includes(effectiveMode) } : prepareCardQuery(rawQuery, effectiveMode);
    if (plan.segmented && plan.terms.length > 40) fail(400, 'invalid_card_arguments', 'Use at most 40 segmented query terms.');
    const filters = normalizeFilters(args.filters), limit = integer(args.limit, 12, 1, 20);
    const sort = args.sort ?? (extra.seedRefs || !literalWords.length ? 'captured_desc' : 'relevance');
    if (!['relevance', 'captured_desc', 'captured_asc'].includes(sort)) fail(400, 'invalid_card_arguments', 'Unknown card sort order.');
    const eligible = this.eligible(user, scope), where = [], parameters = [...eligible.parameters];
    for (const field of fields) if (filters[field]) for (const bound of ['gte', 'lt']) if (filters[field][bound]) { where.push(`${field}${bound === 'gte' ? '>=' : '<'}?`); parameters.push(filters[field][bound]); }
    for (const tag of filters.tags || []) { where.push("EXISTS(SELECT 1 FROM json_each(tags) t WHERE tormie_card_tag(t.value)=? COLLATE BINARY OR substr(tormie_card_tag(t.value),1,length(?)+1)=?||'/' COLLATE BINARY)"); parameters.push(tag, tag, tag); }
    if (filters.kinds?.length) { where.push(`kind IN (${filters.kinds.map(() => '?').join(',')})`); parameters.push(...filters.kinds); }
    const dataRevision = this.store.db.prepare("SELECT COALESCE(MAX(seq),0) AS revision FROM changes WHERE user_id=? AND entity='record'").get(user).revision;
    const signature = fingerprint({ user, scope, mode, sort, words: literalWords, filters, dataRevision, related: extra.seedRefs ?? null });
    let after;
    if (args.cursor != null) {
      try { if (typeof args.cursor !== 'string' || args.cursor.length > 1200) throw new Error(); after = JSON.parse(Buffer.from(args.cursor, 'base64url').toString()); } catch { fail(400, 'invalid_card_cursor', 'The card cursor is invalid.'); }
      if (!plain(after) || after.s !== signature || typeof after.i !== 'string' || !Number.isInteger(after.v) || !Number.isInteger(after.r) || typeof after.t !== 'string') fail(409, 'invalid_card_cursor', 'This cursor belongs to another query, scope or data revision.');
    }
    const seedIDs = new Set(extra.seedRefs?.map(ref => ref.record_id)), seedTexts = new Set(extra.seedTexts);
    const excluded = { self: 0, duplicates: 0 }, candidates = [];
    let filteredCount = 0;
    // Iterate only owned, authorized, undeleted frozen revisions. Never fetch a
    // corpus-wide fuzzy vocabulary or load all original bodies into memory.
    const sql = `WITH eligible AS (${eligible.sql}) SELECT * FROM eligible${where.length ? ' WHERE ' + where.join(' AND ') : ''}`;
    for (const row of this.store.db.prepare(sql).iterate(...parameters)) {
      filteredCount++;
      const tags = JSON.parse(row.tags || '[]');
      let match = matchCardLayer(row.text, tags, plan, extra.any === true), coordinate = row.coordinate, text = row.text;
      const transcript = row.transcript_text === null ? null : matchCardLayer(row.transcript_text, tags, plan, extra.any === true);
      if (transcript && (!match || transcript.score > match.score || (transcript.score === match.score && transcript.matches.some(hit => hit.field === 'text') && !match.matches.some(hit => hit.field === 'text')))) { match = transcript; coordinate = 'derived_transcript'; text = row.transcript_text; }
      if (!match) continue;
      if (extra.seedRefs && seedIDs.has(row.id)) { excluded.self++; continue; }
      if (extra.seedRefs && seedTexts.has(text)) { excluded.duplicates++; continue; }
      candidates.push({ id: row.id, version: row.version, hash: row.hash, captured_at: row.captured_at, coordinate, score: match.score, match, ...(extra.seedRefs ? { text_hash: sha(text) } : {}) });
    }
    const compare = (a, b) => (sort === 'relevance' ? b.score - a.score : 0) || (sort === 'captured_asc' ? a.captured_at.localeCompare(b.captured_at) : b.captured_at.localeCompare(a.captured_at)) || b.id.localeCompare(a.id) || b.version - a.version;
    candidates.sort(compare);
    const duplicates = new Set();
    const rows = extra.seedRefs ? candidates.filter(row => { if (duplicates.has(row.text_hash)) { excluded.duplicates++; return false; } duplicates.add(row.text_hash); return true; }) : candidates;
    const position = after ? rows.findIndex(row => row.id === after.i && row.version === after.v && row.score === after.r && row.captured_at === after.t) : -1;
    if (after && position < 0) fail(409, 'invalid_card_cursor', 'The cursor position is unavailable. Restart this search.');
    const remaining = rows.slice(position + 1), eligibleCount = this.store.db.prepare(`SELECT count(*) AS count FROM (${eligible.sql})`).get(...eligible.parameters).count;
    const result = { items: [], next_cursor: null, effective_mode: effectiveMode, semantic_available: false,
      query_info: { terms: (plan.segmented ? plan.terms : plan.literal).slice(0, 20).map(term => points(term).slice(0, 80).join('')), ...((plan.segmented ? plan.terms : plan.literal).some(term => points(term).length > 80) ? { terms_truncated: true } : {}), sort, ...(literalFallback ? { fallback_reason: 'semantic_unavailable' } : {}) },
      coverage: { eligible_revisions: eligibleCount, filtered_revisions: filteredCount, matched_revisions: rows.length, indexed_revisions: 0, exhaustive: false },
      ...(extra.seedRefs ? { excluded, relationships_inferred: false } : {}), ...(extra.resolved_bounds ? { resolved_bounds: extra.resolved_bounds } : {}) };
    const cursorFor = row => Buffer.from(JSON.stringify({ s: signature, t: row.captured_at, i: row.id, v: row.version, r: row.score })).toString('base64url');
    for (const row of remaining.slice(0, limit)) {
      const resolved = this.resolve(user, { record_id: row.id, version: row.version, source_hash: row.hash, coordinate: row.coordinate }, scope);
      const item = { ...this.preview(resolved, [], 280), ...cardExcerpt(resolved.text, row.match.matches),
        matched_terms: row.match.matches.map(match => match.query), match_kind: row.match.kind,
        match_details: row.match.matches.slice(0, 6), matches_truncated: row.match.matches.length > 6,
        relevance_score: row.score, metadata: cardMetadata(resolved.record, filters.timezone) };
      item.read_args = { ...resolved.ref, offset: item.range_codepoints[0], length: Math.max(1200, item.range_codepoints[1] - item.range_codepoints[0]) };
      result.items.push(item);
      result.next_cursor = remaining.length > result.items.length ? cursorFor(row) : null;
      while (bytes(result) > budget && omitCardDetails(item)) { /* Omit optional context before exact evidence. */ }
      while (bytes(result) > budget && points(item.preview).length > 32) Object.assign(item, cardExcerpt(resolved.text, row.match.matches, Math.max(32, Math.floor(points(item.preview).length * 0.7))));
      if (bytes(result) > budget) { result.items.pop(); break; }
    }
    const last = remaining[result.items.length - 1];
    result.next_cursor = last && remaining.length > result.items.length ? cursorFor(last) : null;
    result.coverage.exhaustive = !result.next_cursor;
    if (remaining.length && !last) fail(413, 'card_budget_too_small', 'A card reference and paging cursor do not fit this budget.');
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
  chunk(resolved, args, budget, metadataOnly = false, batch = false) {
    const chars = points(resolved.text);
    const offset = integer(args.offset ?? args.offset_codepoints, 0, 0, chars.length), length = integer(args.length ?? args.limit_codepoints, 4000, 1, MAX_TEXT_POINTS);
    const result = { ref: resolved.ref, coordinate: resolved.coordinate, metadata: cardMetadata(resolved.record) };
    if (metadataOnly) {
      return requireFits(result, budget);
    }
    Object.assign(result, { text: '', range_codepoints: [offset, offset], total_codepoints: chars.length });
    const apply = count => {
      result.text = chars.slice(offset, offset + count).join('');
      result.range_codepoints[1] = offset + count;
      result.next_offset = offset + count < chars.length ? offset + count : null;
      result.text_truncated = offset > 0 || result.next_offset !== null;
      if (!batch && result.next_offset !== null && !result.omitted_fields?.includes('next_read')) result.next_read = { ...resolved.ref, offset: result.next_offset, length };
      else delete result.next_read;
    };
    const maximum = Math.min(length, chars.length - offset);
    apply(Math.min(maximum, 16));
    while (bytes(result) > budget && omitCardDetails(result)) apply(Math.min(maximum, 16));
    let low = 0, high = maximum;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2); apply(middle);
      if (bytes(result) <= budget) low = middle; else high = middle - 1;
    }
    apply(low);
    if (offset < chars.length && !result.text.length) fail(413, 'card_budget_too_small', 'A source reference and text do not fit this budget.');
    return requireFits(result, budget);
  }
  read(user, args, scope, budget) {
    if (args.metadata_only !== undefined && typeof args.metadata_only !== 'boolean') fail(400, 'invalid_card_arguments', 'metadata_only must be boolean.');
    if (args.requests === undefined) return this.chunk(this.resolve(user, args.ref ?? args, scope), args, budget, args.metadata_only === true);
    if (!Array.isArray(args.requests) || !args.requests.length || args.requests.length > MAX_REFS || ['record_id', 'version', 'ref', 'offset', 'length', 'coordinate', 'source_hash'].some(key => args[key] !== undefined)) fail(400, 'invalid_card_arguments', 'Use one exact card or one to twenty batch requests, not both.');
    // Validate ALL refs and chunk ranges before any budget-based omission.
    const sources = args.requests.map(request => {
      const resolved = this.resolve(user, request, scope);
      integer(request.offset, 0, 0, points(resolved.text).length);
      integer(request.length, 4000, 1, MAX_TEXT_POINTS);
      if (request.metadata_only !== undefined && typeof request.metadata_only !== 'boolean') fail(400, 'invalid_card_arguments', 'metadata_only must be boolean.');
      return resolved;
    });
    const result = { items: [], next_requests: [], coverage: { requested: sources.length, returned: 0, omitted: sources.length }, truncated: false };
    const next = args.requests.map((request, index) => ({ ...sources[index].ref, offset: request.offset ?? 0, length: request.length ?? 4000, ...(args.metadata_only === true || request.metadata_only === true ? { metadata_only: true } : {}) }));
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
      try { item = this.chunk(sources[index], request, available, request.metadata_only === true, true); }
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
