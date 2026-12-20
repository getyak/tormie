/** Historical iOS transcripts remain derived; explicit layer metadata wins. */
export function derivedRecordBody(record){return record?.meta?.text_layer!==undefined?record.meta.text_layer==='derived_transcript':record?.kind==='audio'&&record.meta?.source==='ios'&&record.meta?.transcript?.derived===true;}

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
 if (pending || !(derivedRecordBody(record) || record?.derivedTranscript === true) ||
     (transcript?.text != null && transcript.text !== record.text)) return text;
 return spokenParagraphs(text, transcript);
}

export function searchableNoteTranscript(record) {
 const transcript = record?.meta?.transcript;
 return typeof transcript?.text === 'string' ? spokenParagraphs(transcript.text, transcript) : '';
}

export function readableNoteText(record) {
 const transcript = record.meta?.transcript;
 return (derivedRecordBody(record) || record.derivedTranscript) && (transcript?.text == null || transcript.text === record.text) && !record.pendingEdit
  ? spokenParagraphs(record.text, transcript) : record.text;
}
