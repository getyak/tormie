import { normalizeCitation, citationKey } from './card-citations.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const excerpt = value => typeof value === 'string' ? [...value].slice(0, 16000).join('') : undefined;

function source(value, detail = value) {
  const ref = normalizeCitation(value);
  if (!ref) return null;
  const raw = detail?.quote ?? detail?.text ?? detail?.preview, quote = excerpt(raw);
  const quote_truncated = detail?.quote_truncated === true || detail?.text_truncated === true || (detail?.preview !== undefined && detail?.text_truncated !== false) || typeof raw === 'string' && [...raw].length > 16000;
  return { ...ref, ...(quote !== undefined ? { quote, quote_truncated } : {}), ...(typeof detail?.captured_at === 'string' ? { captured_at: detail.captured_at } : {}) };
}

function toolData(value) {
  if (!object(value) || value.isError === true || value.error) return null;
  let result = value.structuredContent?.data ?? value.structuredContent ?? value;
  if (Array.isArray(result.content)) {
    const text = result.content.find(item => item.type === 'text');
    if (!text) return null;
    try { result = JSON.parse(text.text); } catch { return null; }
  }
  return object(result) && result.isError !== true && !result.error ? result : null;
}

/** Saved reply sources are trusted by their owning account response. Tool
 * candidates and inferred groups do not prove that the Agent inspected a card. */
export function collectInspectedSources(sources = [], receipts = []) {
  const admitted = new Map(), conflicts = new Set();
  const admit = (value, detail) => {
    const item = source(value, detail);
    if (!item) return;
    const key = citationKey(item), previous = admitted.get(key);
    if (conflicts.has(key)) return;
    if (previous?.source_hash && item.source_hash && previous.source_hash !== item.source_hash) { admitted.delete(key); conflicts.add(key); return; }
    const keepQuote = previous?.quote !== undefined && (item.quote === undefined || !previous.quote_truncated && item.quote_truncated || previous.quote.length > item.quote.length);
    admitted.set(key, { ...previous, ...item, ...(keepQuote ? {quote:previous.quote,quote_truncated:previous.quote_truncated} : {}) });
  };
  for (const item of Array.isArray(sources) ? sources : []) admit(item, item);
  for (const receipt of Array.isArray(receipts) ? receipts : []) {
    if (!object(receipt) || !['completed', 'complete'].includes(receipt.status) || !['tormie-cards', 'tormie_cards'].includes(receipt.connectionId ?? receipt.connection_id)) continue;
    const name = receipt.name ?? receipt.tool;
    if (!['tormie_notes_read', 'tormie_context_build'].includes(name)) continue;
    const result = toolData(receipt.result);
    if (!result) continue;
    if (name === 'tormie_notes_read') {
      // Rich reads return only inspected members in items; metadata and
      // continuation references do not prove that their text was supplied.
      for (const item of Array.isArray(result.items) ? result.items : [result]) {
        if (object(item) && !item.error && item.isError !== true && typeof item.text === 'string' && !(item.ref?.coordinate && item.coordinate && item.ref.coordinate !== item.coordinate)) admit({ ...item.ref, coordinate: item.ref?.coordinate ?? item.coordinate }, item);
      }
    }
    if (name === 'tormie_context_build' && Array.isArray(result.evidence)) {
      for (const item of result.evidence) {
        if (object(item) && typeof (item.text ?? item.preview) === 'string' && !(item.ref?.coordinate && item.coordinate && item.ref.coordinate !== item.coordinate)) admit({ ...item.ref, coordinate: item.ref?.coordinate ?? item.coordinate }, item);
      }
    }
  }
  return [...admitted.values()];
}

/** A completed reply's service-owned catalog is authoritative, including an
 * empty/redacted catalog. Receipts supplement streaming and legacy replies. */
export function collectMessageCitationSources(message, receipts = []) {
  if (object(message) && Object.hasOwn(message, 'citation_sources')) return collectInspectedSources(message.citation_sources, []);
  return collectInspectedSources(message?.sources ?? message?.references ?? [], receipts);
}

/** Mac conversations retain successful reads from earlier turns of this exact
 * thread. A later run cannot retroactively authorize an older reply's links. */
export function collectInsightSources({ thread, run, runs = [] } = {}) {
  if (!thread || !run || run.threadId !== thread.id) return [];
  const frozen = !thread.direct && typeof thread.originalText === 'string' && ['original_text', 'derived_transcript'].includes(thread.sourceLayer)
    ? [{ record_id: thread.recordId, version: thread.recordVersion, coordinate: thread.sourceLayer, quote: thread.originalText, ...(thread.sourceHash ? { source_hash: thread.sourceHash } : {}), ...(thread.capturedAt ? { captured_at: thread.capturedAt } : {}) }]
    : [];
  const index = runs.findIndex(item => item.id === run.id);
  const history = (index < 0 ? [run] : runs.slice(0, index + 1)).filter(item => item.threadId === thread.id && (item.runtimeGeneration || 0) === (run.runtimeGeneration || 0));
  const supplied=history.flatMap(item=>[...(item.delegation?.sources||[]),...(item.remoteChat?.sources||[]),...(item.remoteChat?.history||[]).flatMap(message=>message.citation_sources??message.sources??[]),...(item.memorySources||[])])
    .filter(item=>typeof item?.quote==='string'&&['original_text','derived_transcript'].includes(item.coordinate))
    .map(item=>({...item,quote_truncated:true}));
  return collectInspectedSources([...frozen,...supplied], history.flatMap(item => item.toolRequests || []));
}

/** DOM attributes select only a member of the current trusted allowlist. */
export function resolveInsightCitation(anchor, sources) {
  let value;
  try { value = normalizeCitation(JSON.parse(anchor?.dataset?.cardCitation)); } catch { return null; }
  if (!value) return null;
  return sources.find(item => citationKey(item) === citationKey(value) && (item.source_hash ?? null) === (value.source_hash ?? null)) || null;
}

/** The service must return the requested immutable version and text layer.
 * Failure never falls back to the current card or a different transcript. */
export function validateInsightRead(requested, result) {
  const expected = normalizeCitation(requested);
  const actual = normalizeCitation({ ...result?.ref, coordinate: result?.ref?.coordinate ?? result?.coordinate });
  if (!expected || !actual || citationKey(expected) !== citationKey(actual) || result?.coordinate !== undefined && result.coordinate !== actual.coordinate || expected.source_hash && expected.source_hash !== actual.source_hash || typeof result?.text !== 'string') {
    throw new Error('This exact source version is unavailable.');
  }
  return { ...result, ref: actual };
}
