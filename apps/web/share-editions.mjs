// A draft owns words and composition only. Never serialize a record or its attachments as a preference.
export function shareCandidates(records, current) {
  return (records || []).flatMap(record => {
    if (!record || record.id === current.id || record.deleted_at || record.deletedAt || record.trashed_at) return [];
    const text = String(record.text ?? record.body ?? '');
    const date = record.captured_at || record.capturedAt || record.created_at || record.createdAt;
    return text.trim() && Number.isFinite(Date.parse(date)) ? [{text, date, record}] : [];
  });
}

function day(value) {
  if (!value) return;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(+date)) return;
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
export function daysApart(a,b) {
  const days = Math.abs(Date.parse(day(a)) - Date.parse(day(b))) / 86400000;
  return Number.isFinite(days) ? days : null;
}

// Detect destinations in raw Markdown too. No DNS, tracking requests or model calls.
const risks = /https?:\/\/[^\s<>"）。，、]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|(?<!\w))@[\w.-]{2,}|(?:\/Users\/|\/home\/|[a-z]:\\)[^\s)]+|(?:\+?\d[\d ().-]{7,}\d)(?!\d)|(?:地址|住址|address|姓名|name)\s*[：:]\s*[^\n，。;]{2,90}|[\p{Script=Han}]{2,}(?:路|街|巷)\d+号|\d+ +[a-z. ]+ +(?:road|st|street|avenue|ave|lane)\b/gimu;
export function privateWords(words) {
  return [...new Set(String(words).match(risks) || [])];
}
export function redact(value, replacements) {
  return Object.entries(replacements).sort(([a],[b])=>b.length-a.length)
    .reduce((text,[key,mode])=>key && mode !== 'keep' ? text.replaceAll(key, mode === 'mask' ? '•••' : '') : text, value);
}
export function pickStyle(options) {
  return Object.fromEntries(['style','font','alignment','textSize','format','photoLayout','showsSignature'].map(key=>[key,options[key]]));
}
export function samplesFor(document) {
  if (document.audio) return 'voice';
  if (document.kind !== 'note') return document.kind;
  if (document.blocks[0]?.images?.length) return 'gallery';
  return document.blocks[0].text.length > 220 ? 'essay' : 'short';
}

export function composeEdition(original, draft, t) {
  const {items, mode, anonymous, replacements} = draft;
  const pair = mode === 'compare' && items.length === 2;
  const showDates = !anonymous && draft.dates;
  const dates = items.map(item=>day(item.date));
  const span = pair && showDates ? daysApart(...dates) : null;
  const blocks = items.map((item,index)=>{
    const {text, author, date, heading, images, derived, emphasis, startPage} = item;
    const labels = [!anonymous && author, derived && t(draft.edited && item.origin===0?'share.editedTranscript':'share.transcriptSource'),
      showDates && date && (items.length > 1 || pair) && day(date)?.replaceAll('-','.'),
      heading].filter(Boolean);
    return {text:redact(text,replacements), images, author:redact(labels.join('   ·   '),replacements),
      emphasis, startPage: startPage || (pair && draft.arrangement==='letters' && index>0) || (mode==='book' && index>0)};
  });
  // A comparison has its own date captions. Never relabel another entry with the first note's metadata.
  const ownsMedia = items.some(item=>item.origin===0);
  const sameNote = ownsMedia && items.length===1 && !anonymous;
  return {...original, blocks, derived:!!original.derived && sameNote,
    tags:sameNote?original.tags:[], audio:ownsMedia?original.audio:undefined, date:items.length === 1 && !anonymous ? items[0].date : undefined,
    location:sameNote ? original.location : undefined,
    title:original.derived && draft.edited ? t('share.editedTranscript') : original.title,
    span, arrangement:pair ? draft.arrangement : undefined, count:new Set(items.map(i=>i.origin)).size};
}

export function waveform(buffer, start, end, count = 84) {
  const channels = Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
  const from = Math.floor(start * buffer.sampleRate);
  const width = (Math.min(buffer.length,Math.ceil(end*buffer.sampleRate))-from)/count;
  const bins = Array.from({length:count},(_,i)=>{
    let peak = 0;
    for (const channel of channels) {
      for (let j=Math.floor(from+i*width); j<Math.floor(from+(i+1)*width); j++) peak=Math.max(peak,Math.abs(channel[j]));
    }
    return peak;
  });
  const max = Math.max(.02,...bins);
  return bins.map(value=>Math.sqrt(value/max));
}
export function clock(seconds) {
  return [Math.floor(seconds/60), Math.floor(seconds%60)].map(value=>String(value).padStart(2,'0')).join(':');
}
