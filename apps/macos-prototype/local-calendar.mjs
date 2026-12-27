import { recordVisible } from './card-state.mjs';

// One chronological index per local workspace revision. Only timestamps and
// references live here. The account store owns the originals and sync barriers.
const indexes = new WeakMap();
function calendarIndex(store) {
  const revision = store.recordsRevision;
  const previous = indexes.get(store);
  if (previous?.revision === revision) return previous;
  const rows = [];
  for (const note of store.data.records) {
    if (note.remoteDeleted || note.deleted_at || !recordVisible(store, note.id) ||
        (note.user_id && note.user_id !== store.data.owner?.id)) continue;
    const stamp = Date.parse(note.captured_at || note.capturedAt || note.createdAt || note.created_at);
    if (Number.isFinite(stamp)) rows.push({ stamp, note });
  }
  rows.sort((a,b) => a.stamp - b.stamp || (a.note.id < b.note.id ? -1 : a.note.id > b.note.id ? 1 : 0));
  function lowerBound(time) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (rows[mid].stamp < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const index = { revision, rows, lowerBound };
  indexes.set(store, index);
  return index;
}

function project({ stamp, note }, preview = false) {
  const { id, version, kind, text, assets, derivedTranscript, syncState, meta } = note;
  return { id, version, kind, syncState, captured_at: new Date(stamp).toISOString(),
    text: preview ? text.trim().slice(0,160) : text, assets, derivedTranscript,
    meta: { text_layer: meta?.text_layer, audio_duration_seconds: meta?.audio_duration_seconds } };
}

const invalid = () => Object.assign(new Error('Choose a valid calendar range.'), { status: 400 });
export function localCalendar(store, query, { from, before }, sort) {
  const { rows, lowerBound, revision } = calendarIndex(store);
  const partial = !!store.data.owner && !store.data.cloudSync?.ready;
  if (query.has('days')) {
    const raw = query.get('days');
    if (!/^-?\d{1,13}(,-?\d{1,13}){28,31}$/.test(raw)) throw invalid();
    const days = raw.split(',').map(Number);
    if (days.some((n,i) => i && (n < days[i-1] || n-days[i-1] > 172800))) throw invalid();
    const bounds = days.map(n => lowerBound(n * 1000));
    const counts = bounds.slice(1).map((end,i) => end - bounds[i]);
    const previews = query.has('previews') ? counts.flatMap((n,i) => n ? [project(rows[bounds[i]],true)] : []) : undefined;
    return { counts, previews, partial };
  }
  const limit = Number(query.get('limit'));
  if ((!from && !before) || ![1,50].includes(limit)) throw invalid();
  const lo = from ? lowerBound(Date.parse(from)) : 0;
  const hi = before ? lowerBound(Date.parse(before)) : rows.length;
  const cursor = query.get('cursor');
  const offset = cursor ? Number(cursor.split('.')[1]) : 0;
  if (cursor && (!Number.isSafeInteger(offset) || offset < 1 || offset >= hi-lo || cursor !== revision+'.'+offset))
    throw Object.assign(new Error('Cached notes changed. Refresh the day.'), { status: 409 });
  const page = sort === 'oldest' ? rows.slice(lo+offset,Math.min(hi,lo+offset+limit))
    : rows.slice(Math.max(lo,hi-offset-limit),hi-offset).reverse();
  return { records:page.map(row => project(row)), partial, total:hi-lo,
    sort_scope:sort, capture_scope:{from,before}, next_cursor: offset+limit < hi-lo ? revision+'.'+(offset+limit) : null };
}
