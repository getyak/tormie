// Deterministic analysis of one already-authorized snapshot. No storage or model calls.
import { compileWords } from './word-matcher.mjs';
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stop = new Set(`the and or that this what from into were there some then have here they for
not but can you your me my we he she it with to of on at
as an by in if be do so its all about just our out how more
has is are was had will when one up no any who these than would like
http https www com org cn html png jpg amp 自己 一个 一种 这个 那个 我们
你们 他们 这些 那些 今天 昨天 明天 现在 刚刚 刚才 今天早上 时候 时间 一下 一些 一点
什么 可能 没有 然后 所以 就是 还是 应该 需要 因为 可以 有些 其实 但是 如果 怎么
如何 不是 很多 也是 为什么 这样 这样子 那样 这种 那种 觉得 这个时候 一定 还有 有点 只是
知道 已经 以及 到底 或者 同时 对于 来说 看到 让我 有一 有个 就会 就可以 一直 不会
不能 不要 而且 这么 那么 那么多 自己的 我觉得 本身 比较 很多时候 好像 确实 目前 所有 通过
比如 发现 比如说 真的 做到 其中 里面 特别 非常 问题 之前 之后 一个个 每个 一次 个人
事情 东西 其他 当时 出来 最后 这样的话 各种 每天 一样 一起 开始 本来 一般 最近 希望
感觉 一段 更多 只有 直接 方面 一天 大家 能够 任何 包括 甚至 作为 存在 因此 形成
而是 另外 有时候 过来 进行 一定要 它们 必须 重要 一切 越来越 继续 不同 关系 让人 以前
第一个 以后 方式 每次 过去 不过 到了 产生 记得 然后呢 结果 等等 基本 叫做 对吧 虽然
两个 主要 可能会 到时候 这样一个 当下 出现 应用程序`.split(/\s+/u));
const han = /^\p{Script=Han}+$/u;
const latin = /^\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*$/u;
const boundary = /^[的了是有很就把也和与这那在都要被到去不让着我你他它她而从但呀吧啊个能还会对给为才又再]|[的了是有很就把也和与这那在都要被让着而从但呀吧啊个还对给为才又再]$/u;
const fold = str => str.normalize('NFKC').toLowerCase();
const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);
const dayNumber = date => Date.parse(date) / 86400000;

function layer({ text, meta, kind }) {
  const derived = meta?.text_layer === 'derived_transcript' ||
    (!meta?.text_layer && meta?.source === 'ios' && kind === 'audio' && meta?.transcript?.derived === true);
  if (text?.trim()) return { text, derived };
  const transcript = meta?.transcript;
  return { text: transcript?.derived === true ? transcript.text || '' : '', derived: true };
}

export function tokenize(source) {
  // Exclude addresses and URLs from discovery, without joining the words across them.
  return fold(source).replace(/(?:https?:\/\/|www\.)[^\s<>，。]+|[\w.+-]+@[\w.-]+/gu, ' ')
    .match(/\p{Script=Han}+|\p{Script=Latin}[\p{Script=Latin}\p{M}\d]*/gu) || [];
}

export function segmentedTerms(runs) {
  const vocabulary = new Map();
  for (const run of runs) {
    // Delimiters are useful evidence for a short personal name, even when
    // ICU splits it into individual characters or the neighbours never vary.
    const whole = run.join('');
    if (run.length >= 2 && run.length <= 4 && !boundary.test(whole) && !stop.has(whole))
      vocabulary.set(whole, 'word');
    for (const { segment, isWordLike } of segmenter.segment(whole)) {
      if (isWordLike && [...segment].length > 1 && !stop.has(segment)) vocabulary.set(segment, 'word');
    }
  }
  return vocabulary;
}

// Count repeated Han sequences. A frequent string must have a frequent prefix.
// Keeping only successful prefixes limits intermediate memory on long notes.
export function discover(runs, minCount) {
  const vocabulary = segmentedTerms(runs), counts = new Map();
  let size = 0;
  for (const run of runs) for (const ch of run) { bump(counts,ch); size++; }
  for (let n = 2; n <= 6; n++) {
    const next = new Map();
    for (const run of runs) {
      for (let i = 0; i <= run.length - n; i++) {
        const prefix = run.slice(i, i + n - 1).join('');
        if ((counts.get(prefix) || 0) >= minCount) bump(next, prefix + run[i+n-1]);
      }
    }
    for (const [word, count] of next) if (count >= minCount) counts.set(word, count);
  }
  const candidates = new Map();
  for (const [term, count] of counts) {
    const chars = [...term];
    if (chars.length < 2 || vocabulary.has(term) || stop.has(term) || boundary.test(term)) continue;
    let strength = Infinity;
    for (let i = 1; i < chars.length; i++) {
      const left = counts.get(chars.slice(0,i).join('')), right = counts.get(chars.slice(i).join(''));
      strength = Math.min(strength, Math.log2(size * count / (left * right)));
    }
    // PMI cannot exceed the surprisal of the phrase in a tiny corpus.
    if (strength >= Math.min(5, 0.65 * Math.log2(size / count))) candidates.set(term, { left: new Map(), right: new Map() });
  }
  for (const run of runs) {
    for (let i = 0; i < run.length; i++) {
      let term = run[i];
      for (let j = i+1; j < run.length && j-i < 6; j++) {
        term += run[j];
        const pair = candidates.get(term);
        if (pair) { bump(pair.left, run[i-1] ?? ''); bump(pair.right, run[j+1] ?? ''); }
      }
    }
  }
  for (const [term, pair] of candidates) {
    const entropy = map => {
      let h = 0;
      for (const n of map.values()) { const p = n/counts.get(term); h -= p * Math.log2(p); }
      return h;
    };
    if (Math.min(entropy(pair.left), entropy(pair.right)) >= 1) vocabulary.set(term, 'phrase');
  }
  return vocabulary;
}

export function latinCandidate(part) {
  return latin.test(part) && part.length >= 2 && part.length <= 32 && !stop.has(part) &&
    !/\d{4}|[a-f0-9]{12}/.test(part);
}

export function wordStats(records, { timeZone = 'Asia/Singapore', asOf = new Date(), watch = [], minNotes = 4 } = {}) {
  if (!Number.isSafeInteger(minNotes) || minNotes < 2) throw new Error('Invalid discovery minimum.');
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });
  const today = fmt.format(new Date(asOf)), seen = new Set(), docs = [], runs = [];
  const totals = { visible: 0, written: 0, transcripts: 0, empty: 0, recent: 0, prior: 0 };
  let owner;
  for (const row of records) {
    if (row.user_id) {
      owner ??= row.user_id;
      if (owner !== row.user_id) throw new Error('Mixed workspaces.');
    }
    if (row.deleted_at || row.excluded) continue;
    if (!row.id || seen.has(row.id)) throw new Error('Expected one current version per note.');
    seen.add(row.id);
    totals.visible++;
    const { text, derived } = layer(row);
    if (!text.trim()) { totals.empty++; continue; }
    if (!row.captured_at) throw new Error('Missing capture time.');
    const day = fmt.format(new Date(row.captured_at)), age = dayNumber(today) - dayNumber(day);
    const period = age < 0 ? null : age < 30 ? 'recent' : age < 120 ? 'prior' : null;
    if (period) totals[period]++;
    totals[derived ? 'transcripts' : 'written']++;
    const parts = tokenize(text).map(part => {
      if (!han.test(part)) return part;
      const chars = [...part];
      runs.push(chars);
      return chars;
    });
    docs.push({ day, period, parts });
  }
  const vocabulary = discover(runs, minNotes);
  const watched = [...new Set(watch.map(word => fold(word.trim())))];
  for (const term of watched) {
    if (!han.test(term) && !latin.test(term)) throw new Error('Watch a Han phrase or one Latin word.');
    vocabulary.set(term, 'watch');
  }
  const scan = compileWords(vocabulary.keys());
  const stats = new Map();
  const create = term => ({ term, method: vocabulary.get(term) || 'word', hits: 0, notes: 0,
    recent: 0, prior: 0, dates: new Set(), months: {} });
  for (const term of watched) stats.set(term, create(term));
  for (const { day, period, parts } of docs) {
    const hits = scan(parts.map(p => typeof p === 'string' ? p : p.join('')));
    for (const part of parts) {
      if (typeof part === 'string' && !vocabulary.has(part) && latinCandidate(part)) bump(hits, part);
    }
    for (const [term, count] of hits) {
      const item = stats.get(term) || create(term);
      stats.set(term, item);
      item.hits += count;
      item.notes++;
      item.dates.add(day);
      const month = day.slice(0,7);
      item.months[month] = (item.months[month] || 0) + 1;
      if (period) item[period]++;
    }
  }
  const terms = [];
  const analyzed = docs.length;
  for (const { dates, ...item } of stats.values()) {
    if (item.notes < minNotes && item.method !== 'watch') continue;
    const sorted = [...dates].sort();
    terms.push({ ...item, days: dates.size, activeMonths: Object.keys(item.months).length,
      first: sorted[0] ?? null, last: sorted.at(-1) ?? null,
      share: analyzed ? item.notes / analyzed : null,
      delta: totals.recent && totals.prior ? item.recent/totals.recent - item.prior/totals.prior : null });
  }
  terms.sort((a,b) => b.notes - a.notes || b.days - a.days || a.term.localeCompare(b.term,'zh'));
  const calendar = docs.map(d => d.day).sort();
  return { today, timeZone, totals, minNotes, analyzed, terms, first: calendar[0] ?? null, last: calendar.at(-1) ?? null };
}
