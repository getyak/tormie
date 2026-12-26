// An undo can restore the same version. Pin the time on the first receipt,
// never on a retry. Older saved requests must retain their exact JSON.
export function observedSource(record) {
  const stamp = record?.updated_at ?? record?.updatedAt;
  return typeof stamp === 'string' && stamp ? { expected_updated_at: stamp } : {};
}
export function guardUnstampedSource(body) {
  return body?.expected_updated_at ? {} : { headers: { 'X-Tormie-Require-Unrestored': '1' } };
}

function progressVersion(record) { return record.version || record.currentVersion || 1; }
function matchingJob(record) {
  const job = record?.voice_processing;
  if (job?.record_id && job.record_id !== (record.id || record.uuid)) return;
  return job;
}
export function visibleVoiceJob(record) {
  const job = matchingJob(record);
  // A saved caption supersedes a prior failure. A late successful result may
  // still need review against the edited note, so keep that action available.
  if (job?.status === 'failed' && job.expected_version < progressVersion(record)) {
    if (!(job.expected_version > 0) || String(record.text || '').trim() || record.meta?.transcript) return;
    const ids = job.asset_ids ?? [job.asset_id];
    const originals = new Set((record.assets || []).filter(asset => /^(audio|video)\//i.test(asset?.mime_type || asset?.mimeType)).map(asset => asset.id));
    if (!Array.isArray(ids) || !ids.length || !ids.every(id => id && originals.has(id))) return;
  }
  return job;
}

const jobStages = new Map([['queued', 0], ['processing', 1], ['needs_review', 2], ['complete', 3], ['failed', 3], ['cancelled', 3]]);
function keepPreviousJob(previous, next) {
  if (!next) return true;
  const before = Date.parse(previous.updated_at), after = Date.parse(next.updated_at);
  if (previous.id === next.id) {
    const a = jobStages.get(previous.status), b = jobStages.get(next.status);
    // A busy provider can move an active job back to queued.
    if (a < 2 && b < 2 && Number.isFinite(before) && Number.isFinite(after) && before !== after) return before > after;
    if (a !== undefined && b !== undefined && a !== b) return a > b;
  } else {
    // The service restarts attempt numbering for each saved version.
    for (const field of ['expected_version', 'attempt']) {
      if (!Number.isSafeInteger(previous[field]) || !Number.isSafeInteger(next[field])) break;
      if (previous[field] !== next[field]) return previous[field] > next[field];
    }
  }
  return Number.isFinite(before) && (!Number.isFinite(after) || before > after);
}

export function mergeRecordProgress(current, incoming) {
  if (!current || !(current.id || current.uuid) || (current.id || current.uuid) !== (incoming.id || incoming.uuid)) return incoming;
  if (progressVersion(current) !== progressVersion(incoming)) {
    return progressVersion(current) > progressVersion(incoming) ? current : incoming;
  }
  // Undo restores the same content version with a new stamp and no old job.
  const before = Date.parse(current.updated_at ?? current.updatedAt);
  const after = Date.parse(incoming.updated_at ?? incoming.updatedAt);
  if (Number.isFinite(before) && Number.isFinite(after) && before !== after) return before > after ? current : incoming;
  const previous = matchingJob(current);
  return previous && keepPreviousJob(previous, matchingJob(incoming))
    ? { ...incoming, voice_processing: previous }
    : incoming;
}

// One provenance rule for stored notes, shared by the service and every client
// view. Keep DOM and presentation code out of this module. Accepted explicit meta.text_layer values are original_text and
// derived_transcript. Missing, null or empty values are legacy unlabeled
// records: only iOS audio with a boolean derived transcript is a derived body.
// Any other value is malformed and fails closed as original text. A normalized
// Mac cache record may declare derivedTranscript when no layer is stored.
export function recordBodyLayer(record) {
 const meta = record?.meta || {};
 const declared = meta.text_layer;
 if (typeof declared === 'string' && declared !== '') return declared === 'derived_transcript' ? 'derived_transcript' : 'original_text';
 if (declared != null && declared !== '') return 'original_text';
 // Legacy captions can have a separate attached transcript. Keep both layers.
 if (record?.text && meta.transcript?.text != null && meta.transcript.text !== record.text) return 'original_text';
 if (record?.derivedTranscript === true) return 'derived_transcript';
 return record?.kind === 'audio' && meta.source === 'ios' && meta.transcript?.derived === true ? 'derived_transcript' : 'original_text';
}

export function derivedRecordBody(record) { return recordBodyLayer(record) === 'derived_transcript'; }

// A rough measure in half-width columns keeps CJK prose and explicit line breaks
// from being treated like a short Latin caption. Stop scanning once the band is known.
export function noteCopyLength(text) {
 const copy=String(text||'').trim();
 if(!copy)return 'none';
 let width=0,lines=1;
 for(const char of copy){
  if(char==='\r')continue;
  if(char==='\n')lines++;
  else width+=char.codePointAt(0)<0x2e80?1:2;
  if(width>480||lines>8)return 'long';
 }
 return width<=160&&lines<=3?'short':'medium';
}

// Presentation only. Keep the provider string intact for cue offsets, source
// quotes and optimistic edit checks. Never reflow human corrections.
export function spokenParagraphs(text, transcript) {
 if (typeof text !== 'string' || transcript?.edited || transcript?.provider === 'user-edited' || !/\p{Script=Han}/u.test(text)) return text;
 return text.split('\n').map(line => {
  const clean = line.replace(/([\p{Script=Han}，。！？、；：“（《])[ \t\u00a0\u3000]+(?=[\p{Script=Han}，。！？、；：”）》])/gu, '$1');
  if (clean.length < 110) return clean;
  // Prefer a sentence ending. A long run-on may have only comma pauses.
  const paragraphs = [];
  let start = 0;
  for (const match of clean.matchAll(/[。！？；]+[”’」』）]*|，/gu)) {
   const end = match.index + match[0].length;
   if (clean.length - end < 35) break;
   if (end - start < (match[0] === '，' ? 130 : 58)) continue;
   paragraphs.push(clean.slice(start,end));
   start = end;
  }
  paragraphs.push(clean.slice(start));
  return paragraphs.join('\n\n');
 }).join('\n');
}

// Search follows the displayed speech layer without rewriting stored originals.
// Manual corrections, written captions and cited versions keep exact bytes.
export function searchableNoteBody(record) {
 const transcript = record?.meta?.transcript;
 const pending = record?.pendingEdit?.status === 'pending';
 const text = pending ? record.pendingEdit.text : record?.text;
 if (typeof text !== 'string') return '';
 if (pending || !derivedRecordBody(record) ||
     (transcript?.text != null && transcript.text !== record.text)) return text;
 return spokenParagraphs(text, transcript);
}

export function searchableNoteTranscript(record) {
 const transcript = record?.meta?.transcript;
 return typeof transcript?.text === 'string' ? spokenParagraphs(transcript.text, transcript) : '';
}

export function readableNoteText(record) {
 const transcript = record.meta?.transcript;
 return derivedRecordBody(record) && (transcript?.text == null || transcript.text === record.text) && !record.pendingEdit
  ? spokenParagraphs(record.text, transcript) : record.text;
}
