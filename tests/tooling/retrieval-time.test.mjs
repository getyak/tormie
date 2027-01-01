import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRelativeTimeQuery, resolveRelativeTimeRange, validTimeZone, localTimeZone, relativeTimeRanges } from '../../apps/web/retrieval-time.mjs';

const acceptedAt = Date.parse('2026-12-31T12:00:00Z');

test('relative time ranges match local calendar boundaries in UTC and Asia/Shanghai', () => {
  assert.equal(relativeTimeRanges.size, 10);
  assert.deepEqual(resolveRelativeTimeRange('today', 'UTC', acceptedAt), { gte: '2026-12-31T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('yesterday', 'UTC', acceptedAt), { gte: '2026-12-30T00:00:00.000Z', lt: '2026-12-31T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_7_days', 'UTC', acceptedAt), { gte: '2026-12-25T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_30_days', 'UTC', acceptedAt), { gte: '2026-12-02T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('this_week', 'UTC', acceptedAt), { gte: '2026-12-28T00:00:00.000Z', lt: '2027-01-04T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_week', 'UTC', acceptedAt), { gte: '2026-12-21T00:00:00.000Z', lt: '2026-12-28T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('this_month', 'UTC', acceptedAt), { gte: '2026-12-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_month', 'UTC', acceptedAt), { gte: '2026-11-01T00:00:00.000Z', lt: '2026-12-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('this_year', 'UTC', acceptedAt), { gte: '2026-01-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_year', 'UTC', acceptedAt), { gte: '2025-01-01T00:00:00.000Z', lt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('today', 'Asia/Shanghai', acceptedAt), { gte: '2026-12-30T16:00:00.000Z', lt: '2026-12-31T16:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_7_days', 'Asia/Shanghai', acceptedAt), { gte: '2026-12-24T16:00:00.000Z', lt: '2026-12-31T16:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('last_month', 'Asia/Shanghai', Date.parse('2026-01-15T12:00:00Z')), { gte: '2025-11-30T16:00:00.000Z', lt: '2025-12-31T16:00:00.000Z' });
});

test('relative time ranges stay aligned across daylight-saving transitions', () => {
  assert.deepEqual(resolveRelativeTimeRange('today', 'America/New_York', Date.parse('2026-03-09T12:00:00Z')), { gte: '2026-03-09T04:00:00.000Z', lt: '2026-03-10T04:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('yesterday', 'America/New_York', Date.parse('2026-03-09T12:00:00Z')), { gte: '2026-03-08T05:00:00.000Z', lt: '2026-03-09T04:00:00.000Z' });
  assert.deepEqual(resolveRelativeTimeRange('yesterday', 'America/New_York', Date.parse('2026-11-02T12:00:00Z')), { gte: '2026-11-01T04:00:00.000Z', lt: '2026-11-02T05:00:00.000Z' });
  assert.throws(() => resolveRelativeTimeRange('never', 'UTC', acceptedAt), RangeError);
  assert.throws(() => resolveRelativeTimeRange('today', 'Mars/Olympus', acceptedAt), RangeError);
});

test('relative time query parser handles Chinese, traditional Chinese and English clues', () => {
  const parse = (query, timeZone = 'UTC') => parseRelativeTimeQuery(query, { acceptedAt, timeZone });
  assert.deepEqual(parse('上周 海边'), { query: '海边', range: 'last_week', timeZone: 'UTC', gte: '2026-12-21T00:00:00.000Z', lt: '2026-12-28T00:00:00.000Z' });
  assert.equal(parse('上周去海边').query, '去海边');
  assert.equal(parse('上週 海邊').query, '海邊');
  assert.equal(parse('上週 海邊').range, 'last_week');
  assert.equal(parse('上个月 房租').query, '房租');
  assert.equal(parse('上个月 房租').range, 'last_month');
  assert.equal(parse('这个月 预算').range, 'this_month');
  assert.equal(parse('昨天晚上 跑步').query, '跑步');
  assert.equal(parse('昨天晚上 跑步').range, 'yesterday');
  assert.equal(parse('最近7天内 海边').query, '海边');
  assert.equal(parse('最近7天内 海边').range, 'last_7_days');
  assert.equal(parse('过去三十天 记账').range, 'last_30_days');
  assert.equal(parse('yesterday coffee').query, 'coffee');
  assert.equal(parse("Yesterday's notes").query, 'notes');
  assert.equal(parse('last 7 days 跑步').range, 'last_7_days');
  assert.equal(parse('Last 7 Days 跑步').query, '跑步');
  assert.equal(parse('this month budgeting').range, 'this_month');
  assert.equal(parse('去年冬天').query, '冬天');
  assert.deepEqual({ ...parse('昨天'), query: '', range: 'yesterday' }, { query: '', range: 'yesterday', timeZone: 'UTC', gte: '2026-12-30T00:00:00.000Z', lt: '2026-12-31T00:00:00.000Z' });
  assert.deepEqual(parse('上周六 爬山'), { query: '爬山', range: 'day', date: '2026-12-26', timeZone: 'UTC', gte: '2026-12-26T00:00:00.000Z', lt: '2026-12-27T00:00:00.000Z' });
  assert.equal(parse('本周一 开会').query, '开会');
  assert.equal(parse('本周一 开会').range, 'day');
  assert.equal(parse('本周一 开会').date, '2026-12-28');
  assert.equal(parse('上周日 散步').date, '2026-12-27');
  assert.equal(parse('本週日 散步').date, '2027-01-03');
  assert.equal(parse('上周六 爬山', 'Asia/Shanghai').gte, '2026-12-25T16:00:00.000Z');
  assert.equal(parse('上周六 本周一 爬山'), null);
  assert.equal(parse('上个月底 复盘'), null);
  assert.deepEqual(parse('2026-12-25 预算'), { query: '预算', range: 'day', date: '2026-12-25', explicit: true, timeZone: 'UTC', gte: '2026-12-25T00:00:00.000Z', lt: '2026-12-26T00:00:00.000Z' });
  assert.equal(parse('2026年12月25日 聚餐').date, '2026-12-25');
  assert.equal(parse('2026年12月25号 聚餐').date, '2026-12-25');
  assert.equal(parse('2026/12/25 预算').date, '2026-12-25');
  assert.deepEqual(parse('2026年12月 预算'), { query: '预算', range: 'month', month: '2026-12', explicit: true, timeZone: 'UTC', gte: '2026-12-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.equal(parse('2026-12-25 预算', 'Asia/Shanghai').gte, '2026-12-24T16:00:00.000Z');
  assert.equal(parse('2026年12月 预算', 'Asia/Shanghai').gte, '2026-11-30T16:00:00.000Z');
  assert.equal(parse('2026-02-30 预算'), null);
  assert.equal(parse('2026年13月 预算'), null);
  assert.equal(parse('2026-12-25 2026-12-26 预算'), null);
  assert.equal(parse('2026-12-25 昨天 预算'), null);
  assert.deepEqual(parse('前天 预算'), { query: '预算', range: 'day', date: '2026-12-29', timeZone: 'UTC', gte: '2026-12-29T00:00:00.000Z', lt: '2026-12-30T00:00:00.000Z' });
  assert.equal(parse('前天 预算', 'Asia/Shanghai').gte, '2026-12-28T16:00:00.000Z');
  assert.equal(parse('大前天晚上 聚会').query, '聚会');
  assert.equal(parse('大前天晚上 聚会').date, '2026-12-28');
  assert.equal(parse('前日 散步').date, '2026-12-29');
  assert.equal(parse('大前日 散步').date, '2026-12-28');
  assert.deepEqual(parse('the day before yesterday coffee'), { query: 'coffee', range: 'day', date: '2026-12-29', timeZone: 'UTC', gte: '2026-12-29T00:00:00.000Z', lt: '2026-12-30T00:00:00.000Z' });
  assert.equal(parse('day before yesterday morning run').query, 'run');
  assert.equal(parse('day before yesterday morning run').date, '2026-12-29');
  assert.deepEqual(parse('上上周 复盘'), { query: '复盘', range: 'week', week: '2026-12-14', timeZone: 'UTC', gte: '2026-12-14T00:00:00.000Z', lt: '2026-12-21T00:00:00.000Z' });
  assert.equal(parse('上上週 復盤').week, '2026-12-14');
  assert.equal(parse('上上週 復盤').query, '復盤');
  assert.equal(parse('上上周六 爬山').date, '2026-12-19');
  assert.equal(parse('上上个星期六 爬山').date, '2026-12-19');
  assert.equal(parse('week before last plan').range, 'week');
  assert.equal(parse('week before last plan').week, '2026-12-14');
  assert.equal(parse('week before last plan').query, 'plan');
  assert.equal(parse('最近几天 海边').range, 'last_7_days');
  assert.equal(parse('最近几天 海边').query, '海边');
  assert.equal(parse('这几天 预算').query, '预算');
  assert.equal(parse('前幾天 預算').query, '預算');
  assert.equal(parse('前几天 预算').query, '预算');
  assert.equal(parse('前两天 预算').query, '预算');
  assert.equal(parse('last few days coffee').range, 'last_7_days');
  assert.equal(parse('last few days coffee').query, 'coffee');
  assert.equal(parse('past couple of days run').range, 'last_7_days');
  assert.equal(parse('past couple of days run').query, 'run');
  assert.equal(parse('last night coffee').range, 'yesterday');
  assert.equal(parse('last night coffee').query, 'coffee');
  assert.equal(parse('this morning run').range, 'today');
  assert.equal(parse('this morning run').query, 'run');
  assert.equal(parse('yesterday morning coffee').range, 'yesterday');
  assert.equal(parse('yesterday morning coffee').query, 'coffee');
  assert.equal(parse('3天前 预算').date, '2026-12-28');
  assert.equal(parse('3天前 预算').query, '预算');
  assert.equal(parse('三天前 预算').date, '2026-12-28');
  assert.equal(parse('两天前 预算').date, '2026-12-29');
  assert.equal(parse('十二天前 预算').date, '2026-12-19');
  assert.equal(parse('3天前 预算', 'Asia/Shanghai').gte, '2026-12-27T16:00:00.000Z');
  assert.deepEqual(parse('2 days ago coffee'), { query: 'coffee', range: 'day', date: '2026-12-29', timeZone: 'UTC', gte: '2026-12-29T00:00:00.000Z', lt: '2026-12-30T00:00:00.000Z' });
  assert.equal(parse('1 day ago run').date, '2026-12-30');
  assert.equal(parse('3天前 昨天 预算'), null);
  assert.equal(parse('99999天前 预算'), null);
  assert.equal(parse('前天 大前天 预算'), null);
  assert.equal(parse('上周六 上上周六 爬山'), null);
  assert.equal(parse('昨天 今天 海边'), null);
  assert.equal(parse('没有时间线索的海边'), null);
  assert.equal(parse(''), null);
  assert.equal(parse('上周 海边', 'Asia/Shanghai').gte, '2026-12-20T16:00:00.000Z');
  assert.throws(() => parse('上周 海边', 'Mars/Olympus'), RangeError);
});

test('timezone helpers validate IANA names', () => {
  assert.equal(validTimeZone('Asia/Shanghai'), true);
  assert.equal(validTimeZone('UTC'), true);
  assert.equal(validTimeZone('Mars/Olympus'), false);
  assert.equal(validTimeZone('+08:00'), false);
  assert.equal(validTimeZone(''), false);
  assert.equal(typeof localTimeZone(), 'string');
  assert.equal(validTimeZone(localTimeZone()), true);
});

test('days ago uses a complete, unambiguous count and preserves adjacent search terms', () => {
  const acceptedAt = Date.parse('2026-12-31T12:00:00Z');
  const parse = query => parseRelativeTimeQuery(query, { acceptedAt, timeZone: 'UTC' });
  for (const [count, days] of [['兩', 2], ['一百零三', 103], ['兩百一十', 210], ['一千零九', 1009],
    ['一千零一十', 1010], ['三千兩百', 3200], ['三千六百六十', 3660], ['1000', 1000], ['3660', 3660]]) {
    const expected = new Date(acceptedAt - days * 86400000).toISOString().slice(0, 10);
    assert.equal(parse(count + '天前预算')?.date, expected, count);
    assert.equal(parse(days + ' days ago budget')?.date, expected);
  }
  assert.equal(parse('纽约三天前').query, '纽约');
  assert.equal(parse('预约 三天前')?.query, '预约');
  assert.equal(parse('Q4 2 days ago')?.query, 'Q4');
  assert.equal(parse('iPhone 17 3 days ago')?.query, 'iPhone 17');
  assert.equal(parse('3天前内容').query, '内容');
  assert.equal(parse('三天前里程').query, '里程');
  for (const query of ['三四天前', '一百三天前', '几天前', '二十多天前', '三到五天前', '2至3天前', '负三天前',
    '三点五天前', '约三天前', '1.5 days ago', '-2 days ago', '2-3 days ago', '2 to 3 days ago', '3 through 5 days ago',
    'between 2 and 3 days ago', '大概两天前', '1½ days ago', '1 200 days ago',
    '1,200 days ago', '0 days ago', '3661 days ago', '一万零三天前', '3661天前', '三千六百六十一天前']) {
    assert.equal(parse(query + ' budget'), null, query);
  }
});
