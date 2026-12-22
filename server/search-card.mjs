// Only called with the text layer resolved by the authorized Notes executor.
// All ranges use half-open Unicode code point offsets into that exact version.
const bytes = value => Buffer.byteLength(JSON.stringify(value));

function passages(chars, start, end, count) {
  const total = chars.length;
  // Keep more space around the hit. Collapse overlapping windows near an
  // edge so a match in the opening or conclusion is never repeated.
  const side = Math.floor(count / 4);
  const middle = count - 2 * side;
  let from = Math.max(0, start - Math.floor(Math.max(0, middle - (end-start)) / 2));
  let to = Math.min(total, from + middle);
  if (from <= side) { from = 0; to = count - side; }
  else if (to >= total-side) { from = total-count+side; to = total; }
  const excerpt = (a,b) => ({text:chars.slice(a,b).join(''),range_codepoints:[a,b]});
  const out = {preview:chars.slice(from,to).join(''),range_codepoints:[from,to],
    text_truncated:true,total_codepoints:total,unread_ranges:[]};
  if (from > 0) {
    out.opening = excerpt(0,side);
    out.unread_ranges.push([side,from]);
  }
  if (to < total) {
    out.ending = excerpt(total-side,total);
    out.unread_ranges.push([to,total-side]);
  }
  return out;
}

function expand(item, text, hit, allowance) {
  const {read_args, ...base} = item;
  const chars = [...text];
  const total = chars.length;
  if (total <= allowance && text.trim()) {
    const full = {...base,preview:text,range_codepoints:[0,total],total_codepoints:total,
      text_truncated:false,exact_text:true};
    if (bytes(full) <= allowance) return full;
  }
  const [start,end] = hit?.range_codepoints ?? [0,0];
  // A split card must contain the entire match and useful context.
  let low = Math.max(32, 2*(end-start)), high = Math.min(total-1,allowance), best;
  while (low <= high) {
    const count = Math.floor((low+high)/2);
    const candidate = {...item,...passages(chars,start,end,count)};
    // Keep read_args anchored to the hit even when the preview is much wider.
    if (bytes(candidate) <= allowance) {
      best = candidate;
      low = count+1;
    } else high = count-1;
  }
  return best ?? item;
}

// Admit a ranked page first. Share the remaining space, recycling the
// unused portion of short notes without reordering results or their cursor.
export function expandSearchCards(result, originals, budget) {
  let spare = budget - bytes(result);
  const order = originals.map(({text},index)=>({index,size:Buffer.byteLength(text)}))
    .sort((a,b)=>a.size-b.size);
  for (const [i,{index}] of order.entries()) {
    const before = result.items[index];
    const {text,hit} = originals[index];
    const allowance = bytes(before)+Math.floor(spare/(order.length-i));
    const after = expand(before,text,hit,allowance);
    spare += bytes(before)-bytes(after);
    result.items[index] = after;
  }
}
