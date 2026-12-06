'use strict';
// 运行：node --test tests/position_math.test.cjs
// 固定用例的预期值均为手算（见注释）；随机用例与测试内独立的 O(n²) 朴素实现对拍。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MODULE_PATH = path.join(__dirname, '..', 'position-math.js');
const P = require(MODULE_PATH);

const KEYS = ['price', 'pe', 'eps', 'amt', 'mcap', 'turn', 'profitExp'];
const FIELDS = ['price', 'chg', 'pe', 'pb', 'dy', 'mcap', 'amt', 'turn', 'eps', 'roe', 'bps', 'volume'];

// ---------- 测试辅助（与被测模块独立实现） ----------
const DAY = 86400000;
function toDay(iso) { return Date.parse(iso + 'T00:00:00Z') / DAY; }
function fromDay(n) { return new Date(n * DAY).toISOString().slice(0, 10); }
function addDays(iso, n) { return fromDay(toDay(iso) + n); }

function mk(d, cols) {
  const s = { code: 'T', name: '测试', d: d.slice() };
  for (const f of FIELDS) s[f] = (cols && cols[f]) ? cols[f].slice() : d.map(() => null);
  return s;
}
// 以 base 为起点，按天偏移生成日期
function datesAt(base, offsets) { return offsets.map((o) => addDays(base, o)); }
function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; }

// 朴素参考实现：逐点扫全窗口计数
function naivePct(days, values, years) {
  const W = 365.25 * years;
  return values.map((v, t) => {
    if (v === null) return null;
    let cnt = 0, le = 0, first = Infinity;
    for (let s = 0; s < values.length; s++) {
      if (values[s] === null) continue;
      const gap = days[t] - days[s];
      if (gap < 0 || gap > W) continue;
      cnt++;
      if (values[s] <= v) le++;
      if (days[s] < first) first = days[s];
    }
    if (cnt < 20 || days[t] - first < 45) return null;
    return Math.round(le * 1000 / cnt) / 10;
  });
}

// ---------- 导出 ----------
test('导出：CommonJS 只给 build/deriveRatio；普通 script 挂 window.PanoPositionMath', () => {
  assert.deepEqual(Object.keys(P).sort(), ['MAX_SEGMENTS', 'SPANS', 'build', 'clipPoints', 'defaultSegment', 'deriveRatio', 'freeColorSlot', 'indexRange', 'normalizeView', 'presetRange', 'segmentCellText', 'segmentStat', 'segmentStatus', 'tradingWindow']);
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(MODULE_PATH, 'utf8'), ctx);
  assert.equal(typeof ctx.window.PanoPositionMath.build, 'function');
  assert.equal(typeof ctx.window.PanoPositionMath.deriveRatio, 'function');
});

// ---------- deriveRatio ----------
test('deriveRatio：同日正价格 ÷ 非零有限 PE，负 PE 保留，无穷与非法记 null', () => {
  const d = datesAt('2026-01-01', range(0, 11));
  const s = mk(d, {
    price: [10, 10, -5, 0, 10, 10, null, 10, 10, '10', Infinity, 1e300],
    pe: [2, -4, 2, 2, 0, null, 3, NaN, Infinity, 2, 2, 1e-300]
  });
  // 10/2=5；10/-4=-2.5；负价、零价、PE=0、PE缺、价缺、NaN、PE无穷、字符串、价无穷 → null；1e300/1e-300 溢出 → null
  assert.deepEqual(P.deriveRatio(s), [5, -2.5, null, null, null, null, null, null, null, null, null, null]);
});

test('deriveRatio：与 d 等长；缺字段全 null；空/无效 series 返回 []', () => {
  const d = ['2026-01-01', '2026-01-02', '2026-01-05'];
  assert.deepEqual(P.deriveRatio({ d, price: [1, 2, 3] }), [null, null, null]);
  assert.deepEqual(P.deriveRatio({ d, price: [4], pe: [2] }), [2, null, null]);
  assert.deepEqual(P.deriveRatio({ d: [] }), []);
  assert.deepEqual(P.deriveRatio(null), []);
  assert.deepEqual(P.deriveRatio(undefined), []);
});

// ---------- 空数据 ----------
function assertEmpty(out) {
  assert.deepEqual(out.dates, []);
  assert.deepEqual(Object.keys(out.metrics), KEYS);
  for (const k of KEYS) assert.deepEqual(out.metrics[k], { values: [], p3: [], p5: [], p10: [], latestIndex: -1 });
  assert.deepEqual(out.quadrants.map((q) => [q.xKey, q.yKey]), [['pe', 'amt'], ['pe', 'turn'], ['pe', 'price'], ['amt', 'turn']]);
  for (const q of out.quadrants) assert.deepEqual(q.points, []);
}

test('build：无数据、null series、锚点早于全部数据 → 空结构，latestIndex=-1', () => {
  assertEmpty(P.build(mk([]), null));
  assertEmpty(P.build(null));
  assertEmpty(P.build({}, ''));
  assertEmpty(P.build(mk(['2020-01-02'], { pe: [10] }), '2019-12-31'));
});

test('build：有日期但字段全空 → 值与分位全 null，latestIndex=-1，象限为空', () => {
  const d = datesAt('2025-01-01', range(0, 59));
  const out = P.build(mk(d), undefined);
  assert.equal(out.dates.length, 60);
  for (const k of KEYS) {
    assert.equal(out.metrics[k].latestIndex, -1);
    assert.ok(out.metrics[k].values.every((v) => v === null));
    assert.ok(out.metrics[k].p3.every((v) => v === null));
    assert.ok(out.metrics[k].p5.every((v) => v === null));
    assert.ok(out.metrics[k].p10.every((v) => v === null));
  }
  for (const q of out.quadrants) assert.deepEqual(q.points, []);
});

test('build：非法锚点抛 RangeError；d 中非法日期行被跳过', () => {
  const s = mk(['2026-01-01', '2026-02-30', 'bad', '2026-01-03'], { price: [1, 2, 3, 4] });
  assert.throws(() => P.build(s, '2026-13-01'), RangeError);
  assert.throws(() => P.build(s, '2026/01/01'), RangeError);
  const out = P.build(s);
  assert.deepEqual(out.dates, ['2026-01-01', '2026-01-03']);
  assert.deepEqual(out.metrics.price.values, [1, 4]);
});

// ---------- 分位基本口径 ----------
test('分位：含观测日、<= 计数、重复值并列，1 位小数', () => {
  // 20 个点每 3 天一个，跨度 57 天
  const d = datesAt('2025-01-01', range(0, 19).map((i) => i * 3));
  const pe = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3, 2, 3, 8, 4];
  const out = P.build(mk(d, { pe }));
  // 末点 4：<=4 的有 3,1,4,1,2,3,3,2,3,4 共 10 个 → 10/20 = 50.0
  assert.equal(out.metrics.pe.p3[19], 50);
  assert.equal(out.metrics.pe.p5[19], 50);
  // 前 19 点样本不足 20 → null
  assert.ok(out.metrics.pe.p3.slice(0, 19).every((v) => v === null));
  assert.equal(out.metrics.pe.latestIndex, 19);

  // 21 个点，末点为唯一最小值：1/21 = 4.7619 → 4.8；全部相同值 → 100
  const d2 = datesAt('2025-01-01', range(0, 20).map((i) => i * 3));
  const amt = range(0, 20).map((i) => (i === 20 ? 0.5 : 10 + i));
  const turn = d2.map(() => 7);
  const out2 = P.build(mk(d2, { amt, turn }));
  assert.equal(out2.metrics.amt.p3[20], 4.8);
  // 第 20 个点（索引 19）值 29 为当时最大 → 100
  assert.equal(out2.metrics.amt.p3[19], 100);
  assert.deepEqual(out2.metrics.turn.p3.slice(19), [100, 100]);

  // 2/3 型：24 个点里 <= 末值的 16 个 → 66.666… → 66.7
  const d3 = datesAt('2025-01-01', range(0, 23).map((i) => i * 3));
  const mcap = range(0, 23).map((i) => (i < 8 ? 100 + i : i < 23 ? 1 + i : 50));
  // 末值 50：<=50 的是索引 8..22 的 9..23（15 个）+ 自身 = 16 → 16/24
  assert.equal(P.build(mk(d3, { mcap })).metrics.mcap.p3[23], 66.7);
});

test('分位：半数进位 6.25 → 6.3，37.5 不被浮点误差吞掉', () => {
  // 32 个点，末值为第 2 小：2/32 = 6.25% → 6.3
  const d = datesAt('2025-01-01', range(0, 31).map((i) => i * 2));
  const eps = range(0, 31).map((i) => (i === 0 ? 1 : i === 31 ? 2 : 100 + i));
  assert.equal(P.build(mk(d, { eps })).metrics.eps.p3[31], 6.3);
  // 32 个点 <= 末值 12 个：12/32 = 37.5
  const eps2 = range(0, 31).map((i) => (i < 11 ? i : i === 31 ? 20 : 100 + i));
  assert.equal(P.build(mk(d, { eps: eps2 })).metrics.eps.p3[31], 37.5);
});

test('门槛：19 点不出值；20 点跨度 44 天不出值，45 天出值', () => {
  const base = '2025-03-01';
  const d19 = datesAt(base, range(0, 18).map((i) => i * 10));
  assert.ok(P.build(mk(d19, { pe: d19.map((_, i) => i) })).metrics.pe.p3.every((v) => v === null));

  const off44 = range(0, 18).concat(44);
  const off45 = range(0, 18).concat(45);
  const v = range(1, 20);
  const o44 = P.build(mk(datesAt(base, off44), { pe: v }));
  const o45 = P.build(mk(datesAt(base, off45), { pe: v }));
  assert.equal(o44.metrics.pe.p3[19], null);
  assert.equal(o44.metrics.pe.p5[19], null);
  assert.equal(o45.metrics.pe.p3[19], 100);
  assert.equal(o45.metrics.pe.p5[19], 100);
});

// ---------- 时间边界 ----------
function boundaryCase(gap) {
  // 一个远端大值点，然后在 gap 天后结束的 24 个近端小值点（末点 500）
  const base = '2018-01-01';
  const offsets = [0].concat(range(0, 23).map((i) => gap - 23 * 2 + i * 2));
  const values = [1000].concat(range(0, 22).map((i) => i + 1), [500]);
  return { d: datesAt(base, offsets), values };
}

test('3 年窗口 = 1095.75 天：相隔 1095 天在窗内，1096 天出窗', () => {
  let c = boundaryCase(1095);
  let out = P.build(mk(c.d, { amt: c.values }));
  // 窗内 25 点，<=500 的 24 个 → 96.0
  assert.equal(out.metrics.amt.p3[24], 96);
  c = boundaryCase(1096);
  out = P.build(mk(c.d, { amt: c.values }));
  // 远端点出窗，24 点全 <=500 → 100
  assert.equal(out.metrics.amt.p3[24], 100);
  assert.equal(out.metrics.amt.p5[24], 96);
});

test('5 年窗口 = 1826.25 天：相隔 1826 天在窗内，1827 天出窗', () => {
  let c = boundaryCase(1826);
  let out = P.build(mk(c.d, { mcap: c.values }));
  assert.equal(out.metrics.mcap.p5[24], 96);
  assert.equal(out.metrics.mcap.p3[24], 100);
  c = boundaryCase(1827);
  out = P.build(mk(c.d, { mcap: c.values }));
  assert.equal(out.metrics.mcap.p5[24], 100);
});

test('10 年截取：起点含，前一天不含，锚点后剔除；默认锚点为最后日期；非交易日锚点', () => {
  const d = ['2016-11-12', '2016-11-13', '2020-01-02', '2026-11-13', '2026-11-14'];
  const s = mk(d, { price: [1, 2, 3, 4, 5] });
  const out = P.build(s, '2026-11-13');
  assert.deepEqual(out.dates, ['2016-11-13', '2020-01-02', '2026-11-13']);
  assert.deepEqual(out.metrics.price.values, [2, 3, 4]);
  assert.equal(out.metrics.price.latestIndex, 2);

  // 默认锚点 = 2026-11-14 → 起点 2016-11-14
  assert.deepEqual(P.build(s).dates, ['2020-01-02', '2026-11-13', '2026-11-14']);
  assert.deepEqual(P.build(s, '').dates, ['2020-01-02', '2026-11-13', '2026-11-14']);
  // 周日锚点 2026-11-15：只取 <= 锚点
  assert.deepEqual(P.build(s, '2026-11-15').dates, ['2020-01-02', '2026-11-13', '2026-11-14']);
});

test('10 年截取：闰日锚点 2024-02-29 → 起点 2014-02-28', () => {
  const d = ['2014-02-27', '2014-02-28', '2014-03-03', '2024-02-29'];
  const out = P.build(mk(d, { pe: [1, 2, 3, 4] }), '2024-02-29');
  assert.deepEqual(out.dates, ['2014-02-28', '2014-03-03', '2024-02-29']);
});

test('只展示最近 10 年，但滚动窗口可回看展示起点之前的历史', () => {
  // 锚点 2026-01-31 → 展示起点 2016-01-31。起点前 30 个点（2015-12，值 1），起点后 21 个点（值 100..80）
  const pre = datesAt('2015-12-01', range(0, 29));
  const inside = datesAt('2016-02-01', range(0, 20).map((i) => i * 3));
  const d = pre.concat(inside, ['2026-01-31']);
  const pe = pre.map(() => 1).concat(range(0, 20).map((i) => 100 - i), [50]);
  const out = P.build(mk(d, { pe }), '2026-01-31');
  // 输出只含展示区间
  assert.equal(out.dates[0], '2016-02-01');
  assert.equal(out.dates.length, 22);
  assert.equal(out.metrics.pe.values[0], 100);
  assert.equal(out.metrics.pe.values.length, 22);
  // 第 19 个点（值 82）：3 年窗口含起点前 30 个 1 + 起点后 19 个 → 31/49 = 63.3（只看展示区间只有 19 点会是 null）
  assert.equal(out.metrics.pe.p3[18], 63.3);
  // 第 20 个点（值 81）→ 31/50 = 62.0；5 年、10 年窗口同样含起点前历史
  assert.equal(out.metrics.pe.p3[19], 62);
  assert.equal(out.metrics.pe.p5[19], 62);
  assert.equal(out.metrics.pe.p10[19], 62);
  // 末点 2026-01-31（值 50）：3/5 年窗口只剩自身 → null；10 年窗口含 2016-02-01 起的 21 点 + 自身（2015-12 已出窗）→ 1/22 = 4.5
  assert.equal(out.metrics.pe.p3[21], null);
  assert.equal(out.metrics.pe.p5[21], null);
  assert.equal(out.metrics.pe.p10[21], 4.5);
});

// ---------- 稀疏 / 不前填 / 最新观测 ----------
test('稀疏字段：只在真实观测日给分位，不前填；latestIndex 指向该字段最后观测（可早于末日）', () => {
  // 日频 price 400 天；pe 每 7 天一个，最后一个在末日前 30 天
  const d = datesAt('2024-01-01', range(0, 399));
  const price = d.map((_, i) => 1000 + i);
  const pe = d.map((_, i) => (i % 7 === 0 && i <= 369 ? 10 + (i % 5) : null));
  const out = P.build(mk(d, { price, pe }));
  const m = out.metrics.pe;
  for (let i = 0; i < d.length; i++) {
    if (pe[i] === null) {
      assert.equal(m.values[i], null);
      assert.equal(m.p3[i], null);
      assert.equal(m.p5[i], null);
    }
  }
  assert.equal(m.latestIndex, 364); // 364 是 <=369 的最后一个 7 的倍数
  assert.equal(out.dates[m.latestIndex], addDays('2024-01-01', 364));
  assert.notEqual(m.p3[m.latestIndex], null);
  assert.equal(out.metrics.price.latestIndex, 399);
  // price 单调上升，每个有值的分位都是 100
  assert.ok(out.metrics.price.p3.filter((v) => v !== null).every((v) => v === 100));
  // 前 19 个日频点无分位，第 20 个点（跨度 19 天 < 45）也没有；第 46 个点（跨度 45）起有
  assert.equal(out.metrics.price.p3[44], null);
  assert.equal(out.metrics.price.p3[45], 100);
});

// ---------- 价格/PE ----------
test('profitExp：等于同日 price/pe，负 PE 保留，并计算滚动分位', () => {
  const d = datesAt('2025-01-01', range(0, 24).map((i) => i * 3));
  const price = d.map(() => 100);
  const pe = range(0, 24).map((i) => (i === 24 ? -20 : i === 3 ? 0 : 10 + i));
  const out = P.build(mk(d, { price, pe }));
  const v = out.metrics.profitExp.values;
  assert.equal(v[0], 10);
  assert.equal(v[3], null); // PE=0
  assert.equal(v[24], -5); // 100/-20
  // 末点 -5 为全部 24 个有效比值中最小 → 1/24 = 4.1666 → 4.2
  assert.equal(out.metrics.profitExp.p3[24], 4.2);
  assert.equal(out.metrics.profitExp.latestIndex, 24);
  // 即使 series 自带 profitExp，也以 price/pe 重算
  const s2 = mk(d, { price, pe });
  s2.profitExp = d.map(() => 999);
  assert.deepEqual(P.build(s2).metrics.profitExp.values, v);
});

// ---------- 象限 ----------
test('象限：四组 x/y 顺序，严格同日两边都有 3 年分位才成点，点按日期升序，格式 [x,y,date,xRaw,yRaw]', () => {
  const d = datesAt('2025-01-01', range(0, 59));
  const pe = d.map((_, i) => 10 + (i % 7));
  // amt 只在偶数日有；price 全有；turn 全空
  const amt = d.map((_, i) => (i % 2 === 0 ? 500 + (i % 11) : null));
  const price = d.map((_, i) => 3000 + i);
  const out = P.build(mk(d, { pe, amt, price }));
  const [peAmt, peTurn, pePrice, amtTurn] = out.quadrants;
  assert.deepEqual([peAmt.xKey, peAmt.yKey], ['pe', 'amt']);
  assert.deepEqual([peTurn.xKey, peTurn.yKey], ['pe', 'turn']);
  assert.deepEqual([pePrice.xKey, pePrice.yKey], ['pe', 'price']);
  assert.deepEqual([amtTurn.xKey, amtTurn.yKey], ['amt', 'turn']);
  assert.deepEqual(peTurn.points, []);
  assert.deepEqual(amtTurn.points, []);

  const pe3 = out.metrics.pe.p3, amt3 = out.metrics.amt.p3;
  const expect = [];
  for (let i = 0; i < d.length; i++) {
    if (pe3[i] !== null && amt3[i] !== null) expect.push([pe3[i], amt3[i], d[i], pe[i], amt[i]]);
  }
  assert.ok(expect.length > 0);
  assert.deepEqual(peAmt.points, expect);
  // amt 第 20 个观测在索引 38（偶数日），跨度 38 天 < 45；首个点应在索引 46（跨度 46）
  assert.equal(peAmt.points[0][2], d[46]);
  for (const p of peAmt.points) assert.equal(amt[d.indexOf(p[2])] !== null, true);
  const dates = pePrice.points.map((p) => p[2]);
  assert.deepEqual(dates, dates.slice().sort());
  // 价格单调上升 → pe/price 的 y 都是 100
  assert.ok(pePrice.points.every((p) => p[1] === 100));
});

// ---------- 不变性与健壮性 ----------
test('不修改输入；乱序输入按日期升序输出', () => {
  const d = datesAt('2025-01-01', range(0, 39).map((i) => i * 2));
  const pe = d.map((_, i) => (i * 37) % 11);
  const s = mk(d, { pe, price: d.map((_, i) => 100 + i) });
  const snapshot = JSON.parse(JSON.stringify(s));
  const sorted = P.build(s);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), snapshot);

  const order = range(0, 39).reverse();
  const shuffled = { d: order.map((i) => d[i]), pe: order.map((i) => pe[i]), price: order.map((i) => 100 + i) };
  assert.deepEqual(P.build(shuffled), sorted);
});

// ---------- 随机对拍 ----------
function lcg(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

test('随机对拍：稀疏、缺口、大量重复值下 p3/p5/p10 与朴素实现（含展示起点前历史）一致', () => {
  for (const seed of [1, 7, 42, 2026, 99991]) {
    const rnd = lcg(seed);
    const d = [];
    let day = toDay('2013-03-01');
    while (day < toDay('2026-11-14')) {
      d.push(fromDay(day));
      // 大部分 1 天步长，偶尔长缺口（最长约 200 天）
      day += rnd() < 0.01 ? 30 + Math.floor(rnd() * 170) : 1 + Math.floor(rnd() * 3);
    }
    const cols = {};
    for (const k of ['price', 'pe', 'eps', 'amt', 'mcap', 'turn']) {
      const density = 0.05 + rnd() * 0.95;
      const levels = 2 + Math.floor(rnd() * 40); // 少量取值 → 大量并列
      cols[k] = d.map(() => (rnd() < density ? Math.floor(rnd() * levels) - (k === 'pe' ? 5 : 0) : null));
    }
    cols.price = cols.price.map((v) => (v === null ? null : v + 1));
    const s = mk(d, cols);
    const anchor = d[d.length - 1 - Math.floor(rnd() * 50)];
    const out = P.build(s, anchor);
    assert.equal(out.dates[out.dates.length - 1] <= anchor, true);
    // 朴素实现用截至锚点的全部历史（数据起于 2013，在 20 年回看内），再取展示区间（末尾 out.dates.length 个）
    const full = d.slice(0, d.indexOf(anchor) + 1);
    const off = full.length - out.dates.length;
    assert.deepEqual(full.slice(off), out.dates);
    assert.ok(off > 0, `seed ${seed} 应有展示起点前的历史`);
    const fullDays = full.map(toDay);
    const ratio = P.deriveRatio(s);
    for (const k of KEYS) {
      const m = out.metrics[k];
      const src = k === 'profitExp' ? ratio : s[k];
      const fullVals = full.map((_, i) => (typeof src[i] === 'number' && isFinite(src[i]) && !(k === 'price' && src[i] <= 0) ? src[i] : null));
      assert.equal(m.values.length, out.dates.length);
      assert.deepEqual(m.values, fullVals.slice(off), `seed ${seed} ${k} values`);
      assert.deepEqual(m.p3, naivePct(fullDays, fullVals, 3).slice(off), `seed ${seed} ${k} p3`);
      assert.deepEqual(m.p5, naivePct(fullDays, fullVals, 5).slice(off), `seed ${seed} ${k} p5`);
      assert.deepEqual(m.p10, naivePct(fullDays, fullVals, 10).slice(off), `seed ${seed} ${k} p10`);
      let last = -1;
      m.values.forEach((v, i) => { if (v !== null) last = i; });
      assert.equal(m.latestIndex, last);
    }
  }
});

// ---------- 真实数据冒烟与效率 ----------
test('真实 bundle：全部指数对齐、分位在 [0,100] 且 1 位小数、截取在 10 年内，耗时可控', () => {
  const bundlePath = path.join(__dirname, '..', 'data-bundle.js');
  if (!fs.existsSync(bundlePath)) return;
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(bundlePath, 'utf8'), ctx);
  const data = ctx.window.PANO_DATA;
  assert.ok(data && data.indices.length > 0);
  const t0 = Date.now();
  for (const s of data.indices) {
    const out = P.build(s, data.asOf);
    if (out.dates.length) {
      const [y, m, dd] = data.asOf.split('-').map(Number);
      const start = `${y - 10}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      assert.ok(out.dates[0] >= start, `${s.code} 起点 ${out.dates[0]}`);
      assert.ok(out.dates[out.dates.length - 1] <= data.asOf);
    }
    for (const k of KEYS) {
      const m = out.metrics[k];
      assert.equal(m.values.length, out.dates.length);
      assert.equal(m.p3.length, out.dates.length);
      assert.equal(m.p5.length, out.dates.length);
      assert.equal(m.p10.length, out.dates.length);
      for (const arr of [m.p3, m.p5, m.p10]) {
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v === null) continue;
          assert.ok(m.values[i] !== null, `${s.code} ${k} 无值处不应有分位`);
          // 10 年窗口约 2400 个观测，创新低时 1/2400 舍入为 0.0
          assert.ok(v >= 0 && v <= 100, `${s.code} ${k} ${v}`);
          assert.equal(Math.round(v * 10) / 10, v);
        }
      }
      if (m.latestIndex >= 0) assert.notEqual(m.values[m.latestIndex], null);
    }
  }
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `全部指数 build 耗时 ${ms}ms`);
});
