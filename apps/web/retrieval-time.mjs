// Shared relative-time query clues for server, Mac and Agent search.
// Keep this module leaf: shared-domain delivery checks require no imports or DOM.

export const relativeTimeRanges = new Set([
  'today', 'yesterday', 'last_7_days', 'last_30_days',
  'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_year',
]);

function formatterFor(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 100 || /^[+-]/u.test(timeZone)) {
    throw new RangeError('Invalid timezone.');
  }
  try {
    return new Intl.DateTimeFormat('en-CA-u-ca-iso8601', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
  } catch {
    throw new RangeError('Invalid timezone.');
  }
}

export function validTimeZone(value) {
  try { formatterFor(value); return true; } catch { return false; }
}

export function localTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

function calendarShift(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dateBoundary(value, formatter) {
  const localDate = timestamp => {
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(part => [part.type, part.value]));
    return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
  };
  const center = Date.parse(`${value}T00:00:00Z`);
  let low = center - 172800000, high = center + 172800000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(middle) < value) low = middle + 1;
    else high = middle;
  }
  return new Date(low).toISOString();
}

export function resolveRelativeTimeRange(range, timeZone = 'UTC', acceptedAt = Date.now()) {
  if (!relativeTimeRanges.has(range)) throw new RangeError('Invalid relative range.');
  const formatter = formatterFor(timeZone), today = formatter.format(acceptedAt);
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  const firstOfMonth = today.slice(0, 7) + '-01';
  const nextMonthFirst = month === 12 ? (year + 1) + '-01-01' : year + '-' + String(month + 1).padStart(2, '0') + '-01';
  const lastMonthFirst = month === 1 ? (year - 1) + '-12-01' : year + '-' + String(month - 1).padStart(2, '0') + '-01';
  const mondayOffset = -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7);
  let start, end;
  switch (range) {
    case 'today': start = today; end = calendarShift(today, 1); break;
    case 'yesterday': start = calendarShift(today, -1); end = today; break;
    case 'last_7_days': start = calendarShift(today, -6); end = calendarShift(today, 1); break;
    case 'last_30_days': start = calendarShift(today, -29); end = calendarShift(today, 1); break;
    case 'this_week': start = calendarShift(today, mondayOffset); end = calendarShift(start, 7); break;
    case 'last_week': start = calendarShift(today, mondayOffset - 7); end = calendarShift(today, mondayOffset); break;
    case 'this_month': start = firstOfMonth; end = nextMonthFirst; break;
    case 'last_month': start = lastMonthFirst; end = firstOfMonth; break;
    case 'this_year': start = year + '-01-01'; end = (year + 1) + '-01-01'; break;
    case 'last_year': start = (year - 1) + '-01-01'; end = year + '-01-01'; break;
  }
  return { gte: dateBoundary(start, formatter), lt: dateBoundary(end, formatter) };
}

const dayPeriod = '(?:早上|上午|中午|下午|晚上|夜里|半夜|凌晨|白天|傍晚)?';
const weekdayIndex = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 };
const dayCluePattern = /(上上(?:个|個)?(?:周|週|星期)|上个星期|上個星期|上星期|这个星期|這個星期|这星期|本周|本週|这周|這周|上周|上週)(?:周|週|星期)?([一二三四五六日天])/gu;
const weekBeforeLastPattern = /(?:上上(?:个|個)?(?:周|週|星期)(?![一二三四五六日天])|(?:the\s+)?week\s+before\s+last)/giu;
const previousDayPattern = new RegExp('(?:大前天|前天|大前日|前日)' + dayPeriod, 'gu');
const englishDayBeforePattern = /\b(?:the\s+)?day\s+before\s+yesterday(?:\s+(?:morning|afternoon|evening|night))?\b/giu;
// Read the entire numeral before using it as a hard date filter. Matching only
// its suffix would turn a range, decimal or malformed count into a different day.
const chineseDaysAgoPattern = /(?<![0-9零〇一二两兩三四五六七八九十百千万萬亿億])([0-9零〇一二两兩三四五六七八九十百千万萬亿億]+)天前/gu;
const englishDaysAgoPattern = /\b([0-9]+)\s+days?\s+ago\b/giu;
const approximateOrSigned = /(?:[+\-−–—~～负負几幾]|(?<!\p{L})[约約]|大概|大約|大约|\b(?:about|around|roughly|approximately|minus))\s*$/iu;
const partialCount = /(?:\.$|[零〇一二两兩三四五六七八九十百千0-9]\s*(?:或|、|和|至|到|点|點|[.,/⁄]|to|through|or|and)\s*$)/iu;

function dayCount(value) {
  if (/^[1-9]\d{0,3}$/.test(value)) return Number(value);
  const text = value.replace(/^[两兩]$|[两兩](?=[百千])/gu, '二').replaceAll('〇', '零');
  const digits = '零一二三四五六七八九';
  let total = 0, previous = 0;
  // A skipped place needs a single zero. A bare leading ten is valid (十二).
  const expanded = text.replace(/^十/u, '一十');
  const parts = expanded.matchAll(/(零?)([一二三四五六七八九])([千百十]?)/gu);
  let end = 0;
  for (const part of parts) {
    const place = { 千: 1000, 百: 100, 十: 10, '': 1 }[part[3]];
    if (part.index !== end || (previous && place >= previous) || Boolean(part[1]) !== (previous > place * 10)) return null;
    total += digits.indexOf(part[2]) * place;
    previous = place;
    end += part[0].length;
  }
  return end === expanded.length ? total : null;
}
const explicitDateRules = [
  { kind: 'day', pattern: /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/gu },
  { kind: 'day', pattern: /(\d{4})年(\d{1,2})月(\d{1,2})[日号號]?(?!\d)/gu },
  { kind: 'month', pattern: /(\d{4})年(\d{1,2})月(?!\d)/gu },
];
const pad2 = value => String(value).padStart(2, '0');
const clueRules = [
  { range: 'last_30_days', pattern: /(?:最近|近|过去|過去)(?:(?:30|三十)天|一个月|一個月)[内內]?/gu },
  { range: 'last_7_days', pattern: /(?:最近|近|过去|過去)(?:(?:7|七)天|一周|一週)[内內]?/gu },
  { range: 'last_7_days', pattern: /(?:最近|近|过去|過去|这|這|前)(?:几天|幾天|两天|兩天)[里裡内內]?/gu },
  { range: 'yesterday', pattern: new RegExp('(?:昨天|昨日|昨晚)' + dayPeriod, 'gu') },
  { range: 'today', pattern: new RegExp('(?:今天|今日|今晚|今早)' + dayPeriod, 'gu') },
  { range: 'this_week', pattern: /(?:本周|本週|这周|這周|这星期|這個星期|这个星期)(?![一二三四五六日天])/gu },
  { range: 'last_week', pattern: /(?:上周|上週|上个星期|上個星期|上星期)(?![一二三四五六日天])/gu },
  { range: 'this_month', pattern: /(?:本月|这个月|這個月)(?![初底中])/gu },
  { range: 'last_month', pattern: /(?:上月|上个月|上個月)(?![初底中])/gu },
  { range: 'this_year', pattern: /(?:今年|本年)/gu },
  { range: 'last_year', pattern: /(?:去年|上年)/gu },
  { range: 'today', pattern: /\b(?:today)(?:\s+(?:morning|afternoon|evening|night))?(?:['’]s)?\b/giu },
  { range: 'yesterday', pattern: /\b(?:yesterday)(?:\s+(?:morning|afternoon|evening|night))?(?:['’]s)?\b/giu },
  { range: 'today', pattern: /\bthis\s+(?:morning|afternoon|evening)\b/giu },
  { range: 'yesterday', pattern: /\blast\s+night\b/giu },
  { range: 'last_7_days', pattern: /\b(?:last|past|previous)\s+(?:few|couple(?:\s+of)?)\s+days?\b/giu },
  { range: 'this_week', pattern: /\b(?:this|current)\s+week(?:['’]s)?\b/giu },
  { range: 'last_week', pattern: /\b(?:last|previous|past)\s+week(?:['’]s)?\b/giu },
  { range: 'this_month', pattern: /\b(?:this|current)\s+month(?:['’]s)?\b/giu },
  { range: 'last_month', pattern: /\b(?:last|previous|past)\s+month(?:['’]s)?\b/giu },
  { range: 'this_year', pattern: /\b(?:this|current)\s+year(?:['’]s)?\b/giu },
  { range: 'last_year', pattern: /\b(?:last|previous|past)\s+year(?:['’]s)?\b/giu },
  { range: 'last_7_days', pattern: /\b(?:last|previous|past)\s+(?:7|seven)\s+days?(?:['’])?\b/giu },
  { range: 'last_30_days', pattern: /\b(?:last|previous|past)\s+(?:30|thirty)\s+days?(?:['’])?\b/giu },
];

export function parseRelativeTimeQuery(query, { acceptedAt = Date.now(), timeZone = localTimeZone() } = {}) {
  const normalized = String(query ?? '').normalize('NFKC').trim();
  if (!normalized) return null;
  const matches = [];
  for (const { range, pattern } of clueRules) {
    for (const match of normalized.matchAll(pattern)) {
      if (match[0]) matches.push({ range, start: match.index, end: match.index + match[0].length });
    }
  }
  const dayMatches = [...normalized.matchAll(dayCluePattern)];
  const previousDayMatches = [...normalized.matchAll(previousDayPattern), ...normalized.matchAll(englishDayBeforePattern)];
  const weekBeforeLastMatches = [...normalized.matchAll(weekBeforeLastPattern)];
  const daysAgoMatches = [...normalized.matchAll(chineseDaysAgoPattern), ...normalized.matchAll(englishDaysAgoPattern)];
  if (dayMatches.length || previousDayMatches.length || weekBeforeLastMatches.length || daysAgoMatches.length) {
    const formatter = formatterFor(timeZone), today = formatter.format(acceptedAt);
    const mondayOffset = -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7);
    for (const match of dayMatches) {
      if (!match[0]) continue;
      const base = match[1].startsWith('上上') ? -14 : match[1].startsWith('上') ? -7 : 0;
      const date = calendarShift(today, mondayOffset + base + weekdayIndex[match[2]]);
      const bounds = { gte: dateBoundary(date, formatter), lt: dateBoundary(calendarShift(date, 1), formatter) };
      matches.push({ range: 'day', day: date, bounds, start: match.index, end: match.index + match[0].length });
    }
    for (const match of previousDayMatches) {
      if (!match[0]) continue;
      const offset = match[0].startsWith('大前') ? -3 : -2;
      const date = calendarShift(today, offset);
      const bounds = { gte: dateBoundary(date, formatter), lt: dateBoundary(calendarShift(date, 1), formatter) };
      matches.push({ range: 'day', day: date, bounds, start: match.index, end: match.index + match[0].length });
    }
    for (const match of weekBeforeLastMatches) {
      if (!match[0]) continue;
      const week = calendarShift(today, mondayOffset - 14);
      const bounds = { gte: dateBoundary(week, formatter), lt: dateBoundary(calendarShift(week, 7), formatter) };
      matches.push({ range: 'week', week, bounds, start: match.index, end: match.index + match[0].length });
    }
    for (const match of daysAgoMatches) {
      if (!match[0]) continue;
      const prefix = normalized.slice(0, match.index);
      // Reject a split thousands group (1 200), but keep numbered terms
      // such as "iPhone 17" when the following count is an independent clue.
      const splitThousands = /^\d{3}$/.test(match[1]) && /\b\d{1,3}\s+$/u.test(prefix);
      if (approximateOrSigned.test(prefix) || partialCount.test(prefix) || splitThousands) continue;
      const days = dayCount(match[1]);
      if (!Number.isInteger(days) || days < 1 || days > 3660) continue;
      const date = calendarShift(today, -days);
      const bounds = { gte: dateBoundary(date, formatter), lt: dateBoundary(calendarShift(date, 1), formatter) };
      matches.push({ range: 'day', day: date, bounds, start: match.index, end: match.index + match[0].length });
    }
  }
  const explicitMatches = [];
  for (const { kind, pattern } of explicitDateRules) for (const match of normalized.matchAll(pattern)) if (match[0]) explicitMatches.push({ kind, match });
  if (explicitMatches.length) {
    const formatter = formatterFor(timeZone);
    for (const { kind, match } of explicitMatches) {
      const year = Number(match[1]), month = Number(match[2]);
      if (year < 1000 || year > 9999 || month < 1 || month > 12) continue;
      if (kind === 'day') {
        const day = Number(match[3]);
        if (day < 1 || day > 31) continue;
        const date = year + '-' + pad2(month) + '-' + pad2(day);
        const parsed = Date.parse(date + 'T00:00:00Z');
        if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) continue;
        const bounds = { gte: dateBoundary(date, formatter), lt: dateBoundary(calendarShift(date, 1), formatter) };
        matches.push({ range: 'day', day: date, bounds, start: match.index, end: match.index + match[0].length, explicit: true });
      } else {
        const first = year + '-' + pad2(month) + '-01';
        const next = month === 12 ? (year + 1) + '-01-01' : year + '-' + pad2(month + 1) + '-01';
        const bounds = { gte: dateBoundary(first, formatter), lt: dateBoundary(next, formatter) };
        matches.push({ range: 'month', month: year + '-' + pad2(month), bounds, start: match.index, end: match.index + match[0].length, explicit: true });
      }
    }
  }
  if (!matches.length) return null;
  const chosen = [];
  for (const candidate of [...matches].sort((left, right) => (right.end - right.start) - (left.end - left.start) || left.start - right.start)) {
    if (chosen.some(item => candidate.start < item.end && candidate.end > item.start)) continue;
    chosen.push(candidate);
  }
  chosen.sort((left, right) => left.start - right.start);
  const keys = new Set(chosen.map(item => item.day ? 'day:' + item.day : item.month ? 'month:' + item.month : item.week ? 'week:' + item.week : item.range));
  if (keys.size !== 1) return null;
  const first = chosen[0], range = first.day ? 'day' : first.month ? 'month' : first.week ? 'week' : first.range;
  let residual = '', cursor = 0;
  for (const item of chosen) { residual += normalized.slice(cursor, item.start) + ' '; cursor = item.end; }
  residual += normalized.slice(cursor);
  residual = residual.replace(/\s+/gu, ' ').trim().replace(/^[，。、；：,!?;:.]+|[，。、；：,!?;:.]+$/gu, '').trim();
  const bounds = first.day || first.month || first.week ? first.bounds : resolveRelativeTimeRange(range, timeZone, acceptedAt);
  return { query: residual, range, ...(first.day ? { date: first.day } : {}), ...(first.month ? { month: first.month } : {}), ...(first.week ? { week: first.week } : {}), ...(first.explicit ? { explicit: true } : {}), timeZone, ...bounds };
}
