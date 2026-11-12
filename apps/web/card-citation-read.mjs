import { validateInsightRead } from './insight-sources.mjs';

/** A deliberate browser preview reads just this saved revision. This endpoint
 * does not invoke the Agent or inherit an Agent's broader card permissions. */
export async function readCitationSource(request, source, { signal, ...options } = {}) {
  const ref = Object.fromEntries(['record_id', 'version', 'coordinate', 'source_hash'].filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  const response = await request('/card-tools/call', {
    ...options, signal, method: 'POST',
    body: { name: 'tormie_notes_read', arguments: { ...ref, offset: 0, length: 3000 }, scope: { kind: 'selected', refs: [{ record_id: ref.record_id, version: ref.version }] } }
  });
  const result = response?.result;
  if (signal?.aborted) throw new DOMException('The source preview was closed.', 'AbortError');
  const checked = validateInsightRead(source, result);
  return { ...checked, captured_at: checked.captured_at || source.captured_at };
}
