import { validateInsightRead } from './insight-sources.mjs';
import { citationPassage } from './card-citation-core.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

/** A deliberate browser preview reads just this saved revision. This endpoint
 * does not invoke the Agent or inherit an Agent's broader card permissions. */
export async function readCitationSource(request, source, { signal, ...options } = {}) {
  const ref = Object.fromEntries(['record_id', 'version', 'coordinate', 'source_hash'].filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  const passage = citationPassage(source), offset = passage?.range_codepoints[0] ?? 0;
  const response = await request('/card-tools/call', {
    ...options, signal, method: 'POST',
    body: { name: 'tormie_notes_read', arguments: { ...ref, offset, length: 3000 }, scope: { kind: 'selected', refs: [{ record_id: ref.record_id, version: ref.version }] } }
  });
  const result = response?.result;
  if (signal?.aborted) throw new DOMException(say('cite.previewClosed'), 'AbortError');
  const checked = validateInsightRead(source, result);
  // Legacy or in-progress receipts can have a longer quote than this preview.
  if (passage && (checked.range_codepoints?.[0] !== offset || !checked.text.startsWith([...passage.quote].slice(0, 512).join('')))) {
    throw new Error(say('cite.passageUnverified'));
  }
  return { ...checked, captured_at: checked.captured_at || checked.metadata?.captured_at || source.captured_at };
}
