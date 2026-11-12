// Both the composer and the service quote the same visible slice of an
// immutable message. A single extended grapheme can itself be very large.
const segmenter=globalThis.Intl?.Segmenter && new Intl.Segmenter(undefined,{granularity:'grapheme'});
const encoder=new TextEncoder();

export function replyExcerpt(text) {
  const clean=text.trim();
  let excerpt='',count=0,bytes=0;
  for(const part of segmenter?segmenter.segment(clean):clean){
    const character=typeof part==='string'?part:part.segment;
    if(count===600)return excerpt+'…';
    bytes+=encoder.encode(character).length;
    if(bytes>8192)return excerpt+'…';
    excerpt+=character;
    count++;
  }
  return excerpt;
}
