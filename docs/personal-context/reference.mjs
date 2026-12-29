// Offline, synthetic projection example. The caller and extraction results are
// fixtures. No authentication, persistence, model, network or product API.
import { createHash } from 'node:crypto';

export const stages = [
  { day: '2026-12-21', label: '第一次记录' },
  { day: '2026-12-24', label: '补充近况' },
  { day: '2026-12-26', label: '改了主意' },
  { day: '2026-12-28', label: '新的一周' }
];

// Explicit example dates are evaluated at midnight in Asia/Shanghai.
export const sources = [
  { id: 'a', stage: 0, kind: 'chat', text: '我叫阿禾，做独立摄影出版。平时请用中文和我聊。' },
  { id: 'b', stage: 0, kind: 'note', text: '写游记时，我习惯从沿途的一个场景写起。' },
  { id: 'c', stage: 0, kind: 'note', text: '出门旅行我偏爱火车。小林倒是更爱坐夜巴。' },
  { id: 'd', stage: 0, kind: 'note', text: '清晨一个人去了河边拍照。' },
  { id: 'e', stage: 1, kind: 'note', text: '本周专心做《京都散步手册》，到 12 月 27 日。' },
  { id: 'f', stage: 1, kind: 'note', text: '天刚亮就去旧车站拍了两卷黑白胶片。' },
  { id: 'g', stage: 1, kind: 'chat', text: '这次给朋友的明信片用英文写就好。' },
  { id: 'h', stage: 2, kind: 'chat', text: '以后写游记，先给路线，再讲沿路的故事。' }
];

const rows = [
  { id: '1', key: 'name', value: '阿禾', from: ['a'] },
  { id: '2', key: 'work', value: '独立摄影出版', from: ['a'] },
  { id: '3', key: 'reply.language', value: 'zh', from: ['a'] },
  { id: '4', key: 'travelogue.opening', value: 'scene_first', from: ['b'] },
  { id: '5', key: 'trip.transport', value: 'rail', from: ['c'] },
  { id: '6', key: 'focus', value: '完成《京都散步手册》', from: ['e'], until: '2026-12-28T00:00:00+08:00' },
  { id: '7', key: 'pattern', value: '最近可能常在清晨拍照', from: ['d','f'], basis: 'inferred' },
  { id: '8', key: 'travelogue.opening', value: 'route_first', from: ['h'], replaces: '4' }
];

// A synthetic owner reviewed the wording of the name and the short-lived
// project label. Each grant pins these revisions separately from live enums.
export const grants = {
  writer: { audience: 'writer', exact: ['1','6'], live: ['reply.language','travelogue.opening'] },
  planner: { audience: 'planner', exact: ['1'], live: ['reply.language','trip.transport'] }
};
const values = {
  'reply.language': ['zh','en'],
  'travelogue.opening': ['scene_first','route_first'],
  'trip.transport': ['rail','bus']
};

export function current(stage, { removed = [], forgotten = [] } = {}) {
  const { day } = stages[stage];
  const seen = new Set(sources.filter(s => s.stage <= stage).map(s => s.id));
  const known = rows.filter(row => row.from.every(id => seen.has(id)));
  // A correction retires the old value even if the correction later disappears.
  const retired = new Set(known.map(row => row.replaces).filter(Boolean));
  return known.filter(row => !retired.has(row.id) && !forgotten.includes(row.key)
    && !row.from.some(id => removed.includes(id))
    && (!row.until || Date.parse(day + 'T00:00:00+08:00') < Date.parse(row.until)));
}

// Only the already resolved recipient is an input to the product equivalent.
// These synthetic IDs and switches model decisions made by the service.
export function read(stage, recipient, options = {}) {
  const grant = Object.hasOwn(grants, recipient) && grants[recipient];
  if (!grant || options.revoked) return { error: 'profile_unavailable', discard: true };
  const items = [];
  for (const row of current(stage, options)) {
    if (row.basis === 'inferred') continue;
    const reviewed = grant.exact.includes(row.id);
    const live = grant.live.includes(row.key) && values[row.key]?.includes(row.value);
    if (!reviewed && !live) continue;
    items.push({ field: row.key, value: row.value, basis: reviewed ? 'approved' : 'stated',
      ...(row.until ? { valid_until: row.until } : {}) });
  }
  items.sort((a,b) => a.field.localeCompare(b.field, 'en'));
  // Illustrative deterministic IDs for public fixtures. Real revisions are
  // random, per grant and projection generation, never content fingerprints.
  const revision = 'demo_' + createHash('sha256').update(JSON.stringify([recipient, items])).digest('hex').slice(0,12);
  const base = { schema: 'profile.v1', revision, use: 'context_only' };
  if (options.ifRevision === revision) return { ...base, state: 'unchanged' };
  return { ...base, state: items.length ? 'ready' : 'empty', items };
}
