import { recordTextLayer } from './record-text.mjs';

const clip = (value, length) => typeof value === 'string' ? [...value].slice(0, length).join('') : null;
export function cardMetadata(record, requestedTimezone, includeAttachments = true) {
  const tags = Array.isArray(record.tags) ? record.tags : [], assets = Array.isArray(record.assets) ? record.assets : [];
  const meta = record.meta || {}, layers = [];
  let timezone = requestedTimezone ?? meta.timezone ?? 'UTC', timezoneSource = requestedTimezone ? 'query' : meta.timezone ? 'stored_metadata' : 'fallback';
  let formatter;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); }
  catch { timezone = 'UTC'; timezoneSource = 'fallback'; formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); }
  const localTime = value => {
    if (!Number.isFinite(Date.parse(value))) return null;
    const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  };
  for (const coordinate of ['original_text', 'derived_transcript']) {
    try { recordTextLayer(record, coordinate); layers.push(coordinate); } catch { /* Missing text layer, never substitute another. */ }
  }
  const metadata = {
    captured_at: record.captured_at, created_at: record.created_at, updated_at: record.updated_at, kind: record.kind,
    display_timezone: timezone, display_timezone_source: timezoneSource,
    local_captured_at: localTime(record.captured_at), local_created_at: localTime(record.created_at), local_updated_at: localTime(record.updated_at),
    timezone: clip(meta.timezone, 100), timezone_provenance: meta.timezone_inferred === true ? 'inferred' : 'unspecified',
    tags: tags.slice(0, 12).map(tag => clip(tag, 100)), tag_count: tags.length,
    tags_truncated: tags.length > 12 || tags.some(tag => [...tag].length > 100),
    source: clip(meta.source, 80), available_layers: layers,
    transcript: layers.includes('derived_transcript') ? { derived: true, provider: clip(meta.transcript?.provider, 80) } : null,
  };
  if (!includeAttachments) return metadata;
  return {
    ...metadata,
    attachments: assets.slice(0, 4).map(asset => typeof asset === 'string' ? { id: clip(asset, 80) } : {
      id: clip(asset?.id, 80), filename: clip(asset?.filename, 120), mime_type: clip(asset?.mime_type, 100),
      ...(Number.isSafeInteger(asset?.size_bytes) ? { size_bytes: asset.size_bytes } : {})
    }), attachment_count: assets.length, attachments_truncated: assets.length > 4, attachments_read: false,
  };
}

// Keep authority, text coordinates and progress ahead of optional rich context.
export function omitCardDetails(item) {
  const field = ['metadata', 'read_args', 'next_read'].find(key => Object.hasOwn(item, key));
  if (!field) return false;
  delete item[field];
  (item.omitted_fields ??= []).push(field);
  return true;
}
