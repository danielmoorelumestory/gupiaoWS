'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../position-math.js');

test('常量', () => {
  assert.equal(M.MAX_SEGMENTS, 6);
  assert.deepEqual(M.SPANS, [30, 91, 183, 365, 1096, 1826, 0]);
});

test('presetRange', () => {
  assert.deepEqual(M.presetRange('2026-12-04', 30), { from: '2026-11-04', to: '2026-12-04' });
  assert.equal(M.presetRange('2024-03-01', 1).from, '2024-02-29');
  assert.deepEqual(M.presetRange('2026-12-04', 0), { from: null, to: null });
});

test('clipPoints 闭区间与不限', () => {
  const pts = ['2024-01-01', '2024-06-01', '2025-01-01'].map((d) => [1, 2, d]);
  const dates = (a) => a.map((p) => p[2]);
  assert.deepEqual(dates(M.clipPoints(pts, '2024-06-01', '2025-01-01')), ['2024-06-01', '2025-01-01']);
  assert.deepEqual(dates(M.clipPoints(pts, null, '2024-06-01')), ['2024-01-01', '2024-06-01']);
  assert.equal(M.clipPoints(pts, '', '').length, 3);
  assert.deepEqual(M.clipPoints(pts, '2030-01-01', null), []);
});

test('clipPoints 按点的日期 point[2] 裁剪，按周/按月的点也一样（总时段不带进止日之后的数据）', () => {
  const pts = [[1, 1, '2024-01-31', 0, 0, '2024-01-02'], [2, 2, '2024-02-29', 0, 0, '2024-02-01']];
  assert.deepEqual(M.clipPoints(pts, '2024-01-02', '2024-01-10'), []);
  assert.deepEqual(M.clipPoints(pts, '2024-01-15', '2024-02-10').map((p) => p[2]), ['2024-01-31']);
  // 第 7 项（期内最后一个有观测的日子）晚于点的日期时，止日按它判断
  const wk = [[1, 1, '2024-06-07', 0, 0, '2024-06-03', '2024-06-08']];
  assert.deepEqual(M.clipPoints(wk, null, '2024-06-07'), []);
  assert.equal(M.clipPoints(wk, null, '2024-06-08').length, 1);
  assert.equal(M.clipPoints(wk, '2024-06-07', null).length, 1);
});

test('overlapPoints：按周/按月的点该期 [起, 止] 与区间有交集即算在内；按天的点同 clipPoints', () => {
  // 点 [x, y, 止, xRaw, yRaw, 起]
  const pts = [[1, 1, '2024-01-31', 0, 0, '2024-01-02'], [2, 2, '2024-02-29', 0, 0, '2024-02-01'], [3, 3, '2024-03-29', 0, 0, '2024-03-01']];
  const dates = (arr) => arr.map((p) => p[2]);
  assert.deepEqual(dates(M.overlapPoints(pts, '2024-02-10', '2024-02-20')), ['2024-02-29']);
  assert.deepEqual(dates(M.overlapPoints(pts, '2024-01-31', '2024-02-01')), ['2024-01-31', '2024-02-29']);
  assert.deepEqual(dates(M.overlapPoints(pts, '2024-03-30', null)), []);
  assert.deepEqual(dates(M.overlapPoints(pts, null, '2024-01-01')), []);
  const day = [[1, 1, '2024-06-01', 0, 0], [2, 2, '2024-06-03', 0, 0]];
  assert.deepEqual(M.overlapPoints(day, '2024-06-02', '2024-06-03'), M.clipPoints(day, '2024-06-02', '2024-06-03'));
});

test('segmentStatus', () => {
  assert.equal(M.segmentStatus({ from: '2024-01-01', to: '2024-02-01' }), 'ok');
  assert.equal(M.segmentStatus({ from: '2024-02-01', to: '2024-01-01' }), 'reversed');
  assert.equal(M.segmentStatus({ from: '', to: '2024-01-01' }), 'incomplete');
  assert.equal(M.segmentStatus({ from: '2024-01-01', to: '2024-01-01' }), 'ok');
});

test('normalizeView', () => {
  const def = { span: 1096, custom: { from: '', to: '' }, segments: [], freq: 'day' };
  assert.equal(M.normalizeView({ freq: 'week' }).freq, 'week');
  assert.equal(M.normalizeView({ freq: 'month' }).freq, 'month');
  assert.equal(M.normalizeView({ freq: 'year' }).freq, 'day');
  assert.deepEqual(M.normalizeView(null), def);
  assert.deepEqual(M.normalizeView('x'), def);
  assert.deepEqual(M.normalizeView({ span: 7 }), def);
  assert.deepEqual(
    M.normalizeView({ span: 'custom', custom: { from: '2023-01-01', to: 'bad' } }).custom,
    { from: '2023-01-01', to: '' }
  );
  assert.equal(M.normalizeView({ span: 'custom' }).span, 'custom');
  const eight = [];
  for (let i = 1; i <= 8; i++) eight.push({ from: '2024-0' + i + '-01', to: '2024-0' + i + '-15' });
  assert.equal(M.normalizeView({ segments: eight }).segments.length, 6);
  assert.deepEqual(
    M.normalizeView({ segments: [null, 3, { from: '2024-01-01', to: '2024-02-01' }] }).segments,
    [{ from: '2024-01-01', to: '2024-02-01', c: 0 }]
  );
  assert.equal(M.normalizeView({ span: 0 }).span, 0);
});

test('defaultSegment', () => {
  assert.deepEqual(M.defaultSegment({ from: null, to: null }, '2016-01-04', '2026-12-04'), { from: '2026-11-04', to: '2026-12-04' });
  assert.deepEqual(M.defaultSegment({ from: '2026-11-20', to: '2026-12-04' }, '2016-01-04', '2026-12-04'), { from: '2026-11-20', to: '2026-12-04' });
  assert.deepEqual(M.defaultSegment({ from: '', to: '2019-12-31' }, '2021-12-13', '2026-12-04'), { from: '2021-12-13', to: '2021-12-13' });
  assert.deepEqual(M.defaultSegment({ from: '2024-01-01', to: '' }, '2016-01-04', '2026-12-04'), { from: '2026-11-04', to: '2026-12-04' });
});

test('normalizeView 色位 c', () => {
  const seg = (d) => ({ from: '2024-01-0' + d, to: '2024-02-0' + d });
  const cs = (v) => M.normalizeView(v).segments.map((s) => s.c);
  assert.deepEqual(cs({ segments: [seg(1), seg(2), seg(3)] }), [0, 1, 2]);
  assert.deepEqual(cs({ segments: [{ ...seg(1), c: 2 }, { ...seg(2), c: 2 }, { ...seg(3), c: 9 }, { ...seg(4), c: 1.5 }] }), [2, 0, 1, 3]);
  const kept = M.normalizeView({ segments: [{ ...seg(1), c: 0 }, { ...seg(2), c: 1 }, { ...seg(3), c: 2 }] });
  kept.segments.splice(0, 1);
  assert.deepEqual(cs(JSON.parse(JSON.stringify(kept))), [1, 2]);
});

test('tradingWindow', () => {
  const days = [];
  for (let t = Date.parse('2024-01-01T00:00:00Z'); days.length < 40; t += 86400000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) days.push(new Date(t).toISOString().slice(0, 10));
  }
  assert.deepEqual(M.tradingWindow(days, days[20], 15), { from: days[5], to: days[35] });
  assert.equal(M.tradingWindow(days, days[3], 15).from, days[0]);
  assert.equal(M.tradingWindow(days, days[38], 15).to, days[39]);
  // 周六 → 取前一个交易日（周五）为中心
  const fri = days.find((d) => new Date(d + 'T00:00:00Z').getUTCDay() === 5 && days.indexOf(d) >= 16);
  const sat = new Date(Date.parse(fri + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const fi = days.indexOf(fri);
  assert.deepEqual(M.tradingWindow(days, sat, 2), { from: days[fi - 2], to: days[fi + 2] });
  assert.deepEqual(M.tradingWindow(days, '2000-01-01', 2), { from: days[0], to: days[2] });
  assert.equal(M.tradingWindow([], '2024-02-01', 15), null);
  assert.equal(M.tradingWindow(days, 'bad', 15), null);
});

test('segmentStat', () => {
  const dates = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-08'];
  const pcts = [10, null, 30.5, 20, 50];
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-03', '2024-01-05'), { end: 20, endDate: '2024-01-05', min: 20, max: 30.5 });
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-01', '2024-12-31'), { end: 50, endDate: '2024-01-08', min: 10, max: 50 });
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-02', '2024-01-03'), { end: 10, endDate: '2024-01-02', min: 10, max: 10 });
  assert.equal(M.segmentStat(dates, pcts, '2024-01-03', '2024-01-03'), null);
  assert.equal(M.segmentStat(dates, pcts, '2024-01-06', '2024-01-07'), null);
  assert.equal(M.segmentStat(dates, pcts, '2024-01-05', '2024-01-03'), null);
  assert.equal(M.segmentStat(dates, pcts, '', '2024-01-05'), null);
  assert.equal(M.segmentStat([], [], '2024-01-01', '2024-12-31'), null);
});

test('segmentStat 按周/按月：给 starts 时该期与段有交集即计入', () => {
  const dates = ['2024-01-31', '2024-02-29', '2024-03-29'];
  const starts = ['2024-01-02', '2024-02-01', '2024-03-01'];
  const pcts = [10, 20, 30];
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-02-10', '2024-02-20', starts), { end: 20, endDate: '2024-02-29', min: 20, max: 20 });
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-15', '2024-03-01', starts), { end: 30, endDate: '2024-03-29', min: 10, max: 30 });
  assert.equal(M.segmentStat(dates, pcts, '2024-02-10', '2024-02-20'), null);   // 不给 starts 按日期本身
  // 给 ends（期内最后一个有观测的日子，可晚于点的日期，如周六的 PE 实测）：只选到该日也计入这一期
  const wd = ['2024-12-06', '2024-12-13'], ws = ['2024-12-02', '2024-12-09'], we = ['2024-12-07', '2024-12-13'];
  assert.deepEqual(M.segmentStat(wd, [40, 50], '2024-12-07', '2024-12-07', ws, we), { end: 40, endDate: '2024-12-06', min: 40, max: 40 });
  assert.equal(M.segmentStat(wd, [40, 50], '2024-12-07', '2024-12-07', ws), null);
});

test('segmentStat 跳过 NaN 与 Infinity', () => {
  const dates = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05'];
  assert.deepEqual(M.segmentStat(dates, [40, NaN, 20, Infinity], '2024-01-02', '2024-01-05'), { end: 20, endDate: '2024-01-04', min: 20, max: 40 });
  assert.deepEqual(M.segmentStat(dates, [-Infinity, 35, NaN, NaN], '2024-01-02', '2024-01-05'), { end: 35, endDate: '2024-01-03', min: 35, max: 35 });
  assert.equal(M.segmentStat(dates, [NaN, Infinity, -Infinity, NaN], '2024-01-02', '2024-01-05'), null);
});

test('segmentCellText 段末分位与段内取整范围', () => {
  assert.equal(M.segmentCellText(null), '—');
  // 范围向外取整（最低向下、最高向上），段末值总在括号范围内
  assert.equal(M.segmentCellText({ end: 49.7, endDate: '2021-03-31', min: 49.7, max: 68.2 }), '49.7% (49–69)');
  assert.equal(M.segmentCellText({ end: 45.6, endDate: '2024-01-05', min: 12.3, max: 45.6 }), '45.6% (12–46)');
  assert.equal(M.segmentCellText({ end: 50, endDate: '2024-01-05', min: 50, max: 50 }), '50.0%');
  assert.equal(M.segmentCellText({ end: 50.2, endDate: '2024-01-05', min: 50.1, max: 50.4 }), '50.2% (50–51)');
  // 段内只有一个值（最低=最高）不加括号，即使不是整数
  assert.equal(M.segmentCellText({ end: 59.8, endDate: '2024-01-05', min: 59.8, max: 59.8 }), '59.8%');
  assert.equal(M.segmentCellText({ end: 100, endDate: '2024-01-05', min: 0, max: 100 }), '100.0% (0–100)');
});

test('indexRange', () => {
  const t = [100, 200, 300, 400];
  assert.deepEqual(M.indexRange(t, 150, 350), { from: 1, to: 2 });
  assert.deepEqual(M.indexRange(t, 100, 400), { from: 0, to: 3 });
  assert.deepEqual(M.indexRange(t, 350, 150), { from: 1, to: 2 });
  assert.deepEqual(M.indexRange(t, 200, 200), { from: 1, to: 1 });
  assert.equal(M.indexRange(t, 210, 290), null);
  assert.equal(M.indexRange(t, 0, 50), null);
  assert.equal(M.indexRange(t, 450, 500), null);
  assert.equal(M.indexRange([], 0, 10), null);
});
