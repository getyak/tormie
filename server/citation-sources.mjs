const object = value => value && typeof value === 'object' && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
export const messageCitationSources = message => object(message) && Object.hasOwn(message,'citation_sources') ? array(message.citation_sources) : array(message?.sources);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function reference(value) {
  if (!object(value) || !uuid.test(value.record_id || '') || !Number.isSafeInteger(value.version) || value.version < 1) return null;
  const coordinate = value.coordinate ?? 'original_text';
  if (!['original_text','derived_transcript'].includes(coordinate) || value.source_hash !== undefined && typeof value.source_hash !== 'string') return null;
  return { record_id:value.record_id.toLowerCase(),version:value.version,coordinate,...(value.source_hash !== undefined ? {source_hash:value.source_hash} : {}) };
}
const key = ref => `${ref.record_id}:${ref.version}:${ref.coordinate}`;
function resultData(value) {
  if (typeof value === 'string') { try { value=JSON.parse(value); } catch { return null; } }
  if (!object(value) || value.isError === true || value.error) return null;
  let data=value.structuredContent?.data ?? value.structuredContent ?? value;
  if (Array.isArray(data.content)) {
    const text=data.content.find(item=>item.type==='text');
    if (!text) return null;
    try { data=JSON.parse(text.text); } catch { return null; }
  }
  return object(data) && data.isError !== true && !data.error ? data : null;
}
function inspectedReference(item) {
  return object(item) && !item.error && item.isError !== true && !(item.ref?.coordinate && item.coordinate && item.ref.coordinate !== item.coordinate)
    ? reference({...item.ref,coordinate:item.ref?.coordinate ?? item.coordinate}) : null;
}

// Only complete, versioned layers from the hosted Notes executor qualify.
// Legacy previews, word matches and split excerpts remain candidates.
export function exactSearchText(item) {
  if (item?.exact_text!==true || item.text_truncated!==false || !item.ref?.source_hash ||
      item.ref.coordinate!==item.coordinate || typeof item.preview!=='string' || !item.preview.trim() ||
      item.range_codepoints?.[0]!==0 || item.range_codepoints[1]!==item.total_codepoints ||
      [...item.preview].length!==item.total_codepoints) return;
  return item.preview;
}
export const inlineNoteSearch = name => name==='tormie_notes_search' || name==='tormie_notes_related';
export function inspectedPassages(name,data){
  if(name==='tormie_notes_read')return inspectedNoteReads(data);
  if(!inlineNoteSearch(name) || data?.isError || data?.error)return [];
  return array(data?.items).flatMap(item=>{
    const quote=exactSearchText(item);
    const ref=quote && inspectedReference(item);
    return ref ? [{ref,quote,range_codepoints:item.range_codepoints}] : [];
  });
}

export function inspectedNoteReads(data) {
  if (!object(data) || data.isError === true || data.error) return [];
  const items = Array.isArray(data.items) ? data.items : [data];
  return items.flatMap(item => {
    const ref = inspectedReference(item);
    if (!ref || typeof item.text !== 'string' || !item.text.trim()) return [];
    return [{ ref, quote: item.text, ...(item.range_codepoints === undefined ? {} : { range_codepoints: item.range_codepoints }) }];
  });
}
function inspectedReferences(name, result) {
  const data=resultData(result);
  if (!data) return [];
  if (name === 'tormie_notes_read' || inlineNoteSearch(name)) return inspectedPassages(name,data).map(item=>item.ref);
  if (name === 'tormie_notes_compare_versions') return array(data.sources).map(reference).filter(Boolean);
  if (name === 'tormie_context_build') return array(data.evidence)
    .filter(item=>object(item) && typeof (item.text ?? item.preview) === 'string').map(inspectedReference).filter(Boolean);
  if (name === 'tormie_library_recall') return array(data.evidence).map(item=>reference(item.source)).filter(Boolean);
  return [];
}

/** A service-owned allowlist for inline citations, separate from historical
 * grounding semantics. Select only already-saved source objects: this neither
 * expands a quote nor adds a reference/body beyond the message's source limit.
 * Undefined preserves fallback for legacy replies without known provenance. */
export function projectCitationSources({sources = [],input,remotePayload,remoteCalls = []} = {}) {
  if (!object(input)) return undefined;
  // context_sources is a permission/dependency manifest, which also contains
  // search candidates. Only the separate inspected history manifest is proof.
  const explicit=[...array(input.sources),...array(input.citation_context_sources),...array(input.scoped_analysis?.inspected),...array(input.tool_state?.memory_sources).filter(source=>source?.quote)].map(reference).filter(Boolean);
  const known=input.note_grounding === true || input.remote_chat === true || Array.isArray(input.citation_context_sources) || explicit.length > 0;
  if (!known) return undefined;
  const inspected=[...explicit];
  for (const request of array(input.tool_state?.requests)) {
    if (!object(request) || !['tormie-cards','tormie_cards','tormie-library'].includes(request.connection_id) || request.status !== 'complete' || request.evidence_withheld) continue;
    inspected.push(...inspectedReferences(request.tool,request.result));
  }
  if (input.remote_chat === true) {
    // The caller loads this payload and these receipts by the same owner/run.
    inspected.push(...[...array(remotePayload?.sources),...array(remotePayload?.history).flatMap(messageCitationSources)].map(reference).filter(Boolean));
    for (const call of array(remoteCalls)) {
      if (object(call) && call.status === 'complete') inspected.push(...inspectedReferences(call.name,call.result));
    }
  }
  const admitted=new Map();
  for (const ref of inspected) {
    const hashes=admitted.get(key(ref)) || new Set();hashes.add(ref.source_hash);admitted.set(key(ref),hashes);
  }
  return array(sources).filter(source=>{
    const ref=reference(source),hashes=ref && admitted.get(key(ref));
    return hashes && (hashes.has(undefined) || hashes.has(ref.source_hash));
  });
}
