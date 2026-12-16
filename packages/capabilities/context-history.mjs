// Operate only on already authorised, quoted history. Never mutate the transcript,
// synthesise an instruction, or shorten the current request or a tool receipt.
const marker = '\n[… excerpt · read the original if needed …]\n';
const correction = /(?:更正|纠正|修正|改成|改为|以后|不要|别再|记住|上次说错|\b(?:correction|actually|instead|never|do not|from now on|remember)\b)/iu;

export function lastCorrection(text) {
  let index=-1;
  for(const match of text.matchAll(new RegExp(correction.source,'giu')))index=match.index;
  return index;
}

export function excerptText(text, length, correctionAt) {
  if (text.length <= length) return text;
  if (length <= marker.length) return '…';
  // Retain the last explicit correction even if it is buried in the middle.
  // The model still sees role metadata and visible gaps on both sides.
  if(length>=256){
    const index=correctionAt??lastCorrection(text);
    if(index>length/3 && index<text.length-length/2){
      const budget=length-2*marker.length;
      const middle=Math.floor(budget/2);
      const start=Math.floor((budget-middle)/3);
      const tail=budget-middle-start;
      const clean=s=>s.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'');
      return clean(text.slice(0,start))+marker+clean(text.slice(index,index+middle))+marker+clean(text.slice(-tail));
    }
  }
  const room = length - marker.length;
  const head = Math.floor(room / 3);
  const tail = room - head;
  const start = /[\uD800-\uDBFF]/.test(text[head - 1]) ? head - 1 : head;
  const end = /[\uDC00-\uDFFF]/.test(text[text.length - tail]) ? tail - 1 : tail;
  return text.slice(0, start) + marker + (end ? text.slice(-end) : '');
}

// A budget includes the actual wrapper and escaping used by its caller.
// Rank before dropping whole turns. Share the remaining space across long
// messages, without charging short messages for room they do not need.
export function fitHistory(rows, fits, maxRows = Infinity, minimal = row => row) {
  if (rows.length <= maxRows && fits(rows)) return rows;
  const lastUser = rows.findLastIndex(r => r.role === 'user');
  const firstUser = rows.findIndex(r => r.role === 'user');
  const ranked = rows.map((r,i) => ({i, priority:
    i === lastUser ? 5 : i === rows.length-1 ? 4 :
    r.role === 'user' && correction.test(r.text) ? 3 : i === firstUser ? 2 : 1
  })).sort((a,b) => b.priority-a.priority || b.i-a.i);
  const selected = ranked.slice(0,Math.max(0,maxRows));
  const matches=new Map();
  const project = (count, limit, strip) => selected.slice(0,count).sort((a,b)=>a.i-b.i).map(({i}) => {
    const row=rows[i], base=strip ? minimal(row) : row;
    if(limit>=256 && row.text.length>limit && !matches.has(i))matches.set(i,lastCorrection(row.text));
    const text=excerptText(row.text,limit,matches.get(i));
    return text===row.text ? base : {...base,text};
  });
  function largest(high, predicate) {
    let low=0;
    while(low<high){
      const mid=Math.ceil((low+high)/2);
      if(predicate(mid))low=mid;else high=mid-1;
    }
    return low;
  }
  const strip=!fits(project(selected.length,128,false));
  let count=largest(selected.length,n=>fits(project(n,128,strip)));
  if(!count && selected.length && fits(project(1,0,strip)))count=1;
  if(!count)return [];
  const length=selected.slice(0,count).reduce((n,{i})=>Math.max(n,rows[i].text.length),0);
  const limit=largest(length,n=>fits(project(count,n,strip)));
  return project(count,limit,strip);
}
