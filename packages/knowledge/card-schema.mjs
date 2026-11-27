// Shared wire schemas. Keep discovery independent of storage, runtimes and credentials.
const MAX_REFS = 20;
const MAX_TEXT_POINTS = 20000;
const fields = new Set(['captured_at', 'created_at', 'updated_at']);
const kinds = new Set(['text', 'audio', 'image', 'video', 'file']);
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
const searchProperties = { ...queryProperties,
  query: { ...queryProperties.query, description: 'Use the original question or concrete terms. Omit for filter-only browsing.' },
  mode: { ...queryProperties.mode, description: 'Hybrid combines indexed keywords and local bilingual concepts. Semantic uses those concepts and reports when a query falls back to literal. Auto and fuzzy also support conservative spelling tolerance.' },
};
export const cardToolBudget = name => ['tormie_notes_search', 'tormie_notes_read'].includes(name) ? 10000 : 4000;
const definition = (name, description, properties, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

export const CARD_TOOL_NAMES = Object.freeze(['tormie_notes_search', 'tormie_notes_read', 'tormie_notes_on_date', 'tormie_notes_terms', 'tormie_notes_related', 'tormie_groups_preview', 'tormie_context_build', 'tormie_collection_save', 'tormie_notes_list', 'tormie_eval', 'tormie_notes_stats']);
export const cardToolDefinitions = [
  definition(CARD_TOOL_NAMES[0], 'Find authorized exact-version notes by keyword, spelling or hybrid concept search. Apply strict tags and dates. Treat previews as candidates. Use read_args to verify the source. Concept matches can be approximate.', searchProperties),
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
