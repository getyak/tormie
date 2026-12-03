import { recordTextLayer } from '../../server/record-text.mjs';
import { sha } from '../../server/store.mjs';
import { recordLink } from '../../apps/web/desktop-card-menu.mjs';

// Consumer context limits are independent of the backend model context budget.
// These projections never mutate originals or return imported active markup.
export const MAX_TOOL_BYTES = 32 * 1024;
const points = value => Array.from(typeof value === 'string' ? value : '');
const clip = (value, max) => { const text = points(value); return { text: text.slice(0, max).join(''), truncated: text.length > max }; };
const field = (value, max = 160) => typeof value === 'string' ? clip(value, max).text : value;
export class OutputBudgetError extends Error {
  constructor() { super('Tormie result exceeds the 32 KiB tool budget. Reduce the requested limit, or read a note in smaller chunks using offset and max_chars.'); }
}
export function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { data } };
}
export function boundedResult(data) {
  const result = toolResult(data);
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_TOOL_BYTES) throw new OutputBudgetError();
  return result;
}
// Read-only retries shrink the actual API page, preserving its opaque cursor.
export async function adaptivePage(read, project, args, cap) {
  let limit = Math.min(args.limit || cap, cap);
  for (;;) {
    const data = project(await read({ ...args, limit }), limit);
    try { boundedResult(data); return data; }
    catch (error) {
      if (!(error instanceof OutputBudgetError) || limit === 1) throw error;
      limit = Math.max(1, Math.floor(limit / 2));
    }
  }
}
function sourceMeta(meta = {}) {
  const result = {};
  let truncated = false;
  for (const name of ['schema_version', 'source', 'source_id', 'source_hash', 'text_sha256', 'timezone', 'timezone_inferred', 'text_layer']) {
    if (!['string', 'number', 'boolean'].includes(typeof meta[name])) continue;
    const value = field(meta[name]); result[name] = value;
    if (value !== meta[name]) truncated = true;
  }
  if (meta.transcript && typeof meta.transcript === 'object') result.transcript = { derived: meta.transcript.derived === true, provider: field(meta.transcript.provider, 80), original_asset_id: field(meta.transcript.original_asset_id, 80) };
  return { ...result, ...(truncated ? { metadata_truncated: true } : {}) };
}
function assetMetadata(asset) {
  if (typeof asset === 'string') return { id: field(asset, 80) };
  return Object.fromEntries(['id', 'sha256', 'filename', 'mime_type', 'size_bytes', 'kind'].filter(name => asset?.[name] !== undefined).map(name => [name, field(asset[name], name === 'filename' ? 120 : 80)]));
}
export function noteSummary(record, preview = 240) {
  if (!record) return record;
  const text = clip(record.text, preview);
  const tags = Array.isArray(record.tags) ? record.tags : [];
  const assets = Array.isArray(record.assets) ? record.assets : [];
  return { id: field(record.id, 80), version: record.version, kind: field(record.kind, 32), captured_at: field(record.captured_at, 64), created_at: field(record.created_at, 64), updated_at: field(record.updated_at, 64), text: text.text, text_truncated: text.truncated,
    tags: tags.slice(0, 12).map(tag => field(tag, 64)), tags_truncated: tags.length > 12 || tags.some(tag => points(tag).length > 64),
    assets: assets.slice(0, 8).map(assetMetadata), asset_count: assets.length, assets_truncated: assets.length > 8, meta: sourceMeta(record.meta) };
}
export function notesPage(page, limit) {
  if (!Array.isArray(page.records) || page.records.length > limit) throw new OutputBudgetError();
  return { records: page.records.map(record => noteSummary(record)), next_cursor: page.next_cursor ?? null, total: page.total, server_time: page.server_time, effective_limit: limit };
}
export function noteChunk(detail, { version, coordinate, offset = 0, max_chars = 6000 }) {
  const versions = Array.isArray(detail.versions) ? detail.versions : [];
  const original = version === undefined || version === detail.record?.version ? detail.record : versions.find(record => record.version === version);
  if (!original) throw new Error('Requested source version is unavailable.');
  const layer = recordTextLayer(original, coordinate), text = points(layer.text);
  if (offset > text.length) throw new Error('Offset exceeds the original text length.');
  const base = noteSummary(original, 0);
  const record = { ...base, coordinate: layer.coordinate, text: '', offset, next_offset: null, text_truncated: false, total_chars: text.length };
  const { voice_processing, ...snapshot } = original;
  const ref = { record_id: original.id, version: original.version, source_hash: sha(JSON.stringify(snapshot)), coordinate: layer.coordinate };
  const data = { record, ref, versions: versions.slice(-20).map(record => ({ version: record.version, captured_at: field(record.captured_at, 64), updated_at: field(record.updated_at, 64), source_hash: field(record.meta?.source_hash, 80) })), version_count: versions.length, versions_truncated: versions.length > 20 };
  const apply = count => { record.text = text.slice(offset, offset + count).join(''); record.next_offset = offset + count < text.length ? offset + count : null; record.text_truncated = offset > 0 || record.next_offset !== null; };
  // UTF-8 and JSON escaping can exceed a byte budget even below max_chars.
  // Shorten only this explicit text chunk, preserving a reachable next_offset.
  let low = 0; let high = Math.min(max_chars, text.length - offset);
  while (low < high) { const mid = Math.ceil((low + high) / 2); apply(mid); if (Buffer.byteLength(JSON.stringify(toolResult(data))) <= MAX_TOOL_BYTES) low = mid; else high = mid - 1; }
  apply(low);
  if (!low && offset < text.length) throw new OutputBudgetError();
  boundedResult(data);
  return data;
}
function sourcePreview(source) {
  const quote = clip(source.quote, 240);
  return { record_id: field(source.record_id, 80), version: source.version, source_hash: field(source.source_hash, 80), quote: quote.text, quote_truncated: quote.truncated, coordinate: field(source.coordinate, 40) };
}
export function messageSummary(message, textLimit=1000) {
  if (!message) return message;
  const text = clip(message.text, textLimit);
  const sources = Array.isArray(message.sources) ? message.sources : [];
  return { id: field(message.id, 80), conversation_id: field(message.conversation_id, 80), role: field(message.role, 24), ...(message.evidence_state?{evidence_state:message.evidence_state}:{}), text: text.text, text_truncated: text.truncated, created_at: field(message.created_at, 64), status: field(message.status, 32), reaction_version:message.reaction_version ?? 0, reactions:(message.reactions || []).slice(0,2).map(x=>({actor:field(x.actor,24),emoji:field(x.emoji,64),updated_at:field(x.updated_at,64)})), reaction_actions:(message.reaction_actions || []).slice(0,2).map(x=>({type:field(x.type,40),actor:field(x.actor,24),emoji:x.emoji === null ? null:field(x.emoji,64),updated_at:field(x.updated_at,64)})), sources: sources.slice(0, 8).map(sourcePreview), source_count: sources.length, sources_truncated: sources.length > 8 };
}
export function messagesPage(page, limit, supportsEvidence) {
  if (!Array.isArray(page.messages) || page.messages.length > limit) throw new OutputBudgetError();
  return { messages: page.messages.map(message=>{
    // Leave room in both MCP envelopes for the evidence-state field.
    if(supportsEvidence && message.evidence_state==='eligible')return messageSummary(message,960);
    const {id,conversation_id,role,status,created_at}=message;
    const state=['ineligible','scope_required','unavailable'].includes(message.evidence_state)?message.evidence_state:'unavailable';
    return messageSummary({id,conversation_id,role,status,created_at,evidence_state:state,text:'',sources:[]});
  }), next_cursor: page.next_cursor ?? null, effective_limit: limit };
}
export function runSummary(run) {
  if (!run) return run;
  const metrics = Object.fromEntries(Object.entries(run.metrics || {}).filter(([, value]) => typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean').slice(0, 24));
  // Raw run previews have no current model-evidence attestation. This also
  // protects callers whose local MCP grants are narrower than their API token.
  // Read the completed message through the guarded, scope-aware history route.
  return { id: field(run.id, 80), conversation_id: field(run.conversation_id, 80), status: field(run.status, 32), message_id: field(run.message_id, 80), kind: field(run.kind, 32), attempt: run.attempt, partial_text: '', partial_text_truncated: Boolean(run.partial_text), partial_text_available: false, error: run.error ? { code: field(run.error.code, 80), retryable: Boolean(run.error.retryable) } : null, metrics };
}
export function conversationSummary(conversation) {
  const title = clip(conversation.title, 160);
  return { id: field(conversation.id, 80), title: title.text, title_truncated: title.truncated, updated_at: field(conversation.updated_at, 64) };
}
export function savedNote(result, { readAllowed = true } = {}) {
  // Saving has already committed. Return identifiers and a small preview rather
  // than an error merely because the original itself is large.
  const record = noteSummary(result.record, 240);
  record.tags = []; record.assets = []; record.tags_truncated = Boolean(result.record.tags?.length); record.assets_truncated = Boolean(result.record.assets?.length);
  const verification = readAllowed ? { state: 'read_back_required', tool: 'tormie_notes_read', arguments: { id: record.id, version: record.version } } : { state: 'unavailable', required_scope: 'records:read' };
  return { saved: true, record, verification, ...(readAllowed ? { open_url: recordLink(record) } : {}),
    feedback: result.feedback ? { status: field(result.feedback.status, 32) } : undefined };
}
export function acceptedMessage(result) {
  const message = messageSummary(result.message);
  // Acknowledgements need stable original-version references, not quote bodies.
  if (message) { message.sources = message.sources.map(({ quote, ...source }) => ({ ...source, quote_truncated: true })); }
  return { accepted: true, message, run: runSummary(result.run) };
}
