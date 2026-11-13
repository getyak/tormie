import { fail } from './store.mjs';

// A coordinate selects one immutable text layer; it never merges originals and
// derived words or grants access to another record/version.
export function recordTextLayer(record, coordinate) {
  if (coordinate !== undefined && !['original_text', 'derived_transcript'].includes(coordinate)) fail(400, 'invalid_source_coordinate', 'Choose original text or a derived transcript.');
  const meta = record.meta || {};
  const bodyDerived = meta.text_layer === 'derived_transcript'
    || (!meta.text_layer && meta.source === 'ios' && record.kind === 'audio' && meta.transcript?.derived === true);
  const selected = coordinate ?? (bodyDerived ? 'derived_transcript' : 'original_text');
  if (selected === 'original_text') {
    if (bodyDerived) fail(409, 'source_coordinate_missing', 'This saved version has no original written text layer.');
    return { text: record.text, coordinate: selected };
  }
  if (bodyDerived) return { text: record.text, coordinate: selected };
  if (meta.transcript?.derived !== true || typeof meta.transcript.text !== 'string') fail(409, 'source_coordinate_missing', 'This saved version has no derived transcript text layer.');
  return { text: meta.transcript.text, coordinate: selected };
}
