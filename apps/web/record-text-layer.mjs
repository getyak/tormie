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
