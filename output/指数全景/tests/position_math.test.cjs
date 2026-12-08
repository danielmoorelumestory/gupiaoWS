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

const KEYS = ['price', 'pe', 'eps', 'amt', 'volume', 'mcap', 'turn', 'profitExp'];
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

// 朴素参考实现：逐点扫全窗口计数；tol 给出时不超过「当值 + tol×|当值|」的都算 <= 当值（按周/按月）
function naivePct(days, values, years, tol) {
  const W = 365.25 * years;
  return values.map((v, t) => {
    if (v === null) return null;
    let cnt = 0, le = 0, first = Infinity;
    for (let s = 0; s < values.length; s++) {
      if (values[s] === null) continue;
      const gap = days[t] - days[s];
      if (gap < 0 || gap > W) continue;
      cnt++;
      if (values[s] <= (tol ? v + tol * Math.abs(v) : v)) le++;
      if (days[s] < first) first = days[s];
    }
    if (cnt < 20 || days[t] - first < 45) return null;
    return Math.round(le * 1000 / cnt) / 10;
  });
}

// ---------- 导出 ----------
test('导出：CommonJS 只给 build/deriveRatio；普通 script 挂 window.PanoPositionMath', () => {
  assert.deepEqual(Object.keys(P).sort(), ['MAX_SEGMENTS', 'SPANS', 'build', 'clipPoints', 'defaultSegment', 'deriveRatio', 'freeColorSlot', 'indexRange', 'normalizeView', 'overlapPoints', 'presetRange', 'segmentCellText', 'segmentStat', 'segmentStatus', 'tradingWindow']);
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

// ---------- 周频 PE 按收盘价估算 ----------
test('周频 PE：两次实测之间的交易日按最近实测值随收盘价同比例估算，est 标出估算日，参与分位', () => {
  // 日频 price 60 天；pe 每 7 天一个实测（0,7,…,56），声明周频
  const d = datesAt('2025-01-01', range(0, 59));
  const price = d.map((_, i) => 100 + i);
  const pe = d.map((_, i) => (i % 7 === 0 ? 20 + (i % 3) : null));
  const s = mk(d, { price, pe });
  s.sources = { pe: { frequency: 'weekly' } };
  const out = P.build(s);
  const m = out.metrics.pe;
  const expect = d.map((_, i) => {
    if (pe[i] !== null) return pe[i];
    if (i > 56) return null;                    // 最后一次实测之后不往外推
    const a = i - (i % 7);                      // 最近一次实测
    return pe[a] * price[i] / price[a];
  });
  assert.deepEqual(m.values, expect);
  assert.deepEqual(m.est, d.map((_, i) => pe[i] === null && i <= 56));
  assert.equal(m.latestIndex, 56);              // 最新值仍是实测
  // 估算日参与滚动分位：与朴素实现对拍
  assert.deepEqual(m.p3, naivePct(d.map(toDay), expect, 3));
  // 价格/PE 只用实测 PE，估算日为空
  assert.deepEqual(out.metrics.profitExp.values, d.map((_, i) => (pe[i] === null ? null : price[i] / pe[i])));
  // 象限 x 原值取估算值
  const peAmt = P.build(Object.assign(mk(d, { price, pe, amt: price }), { sources: s.sources })).quadrants[0];
  const p = peAmt.points.find((pt) => pt[2] === d[50]);
  assert.equal(p[3], expect[50]);
});

test('周频 PE：两次实测相隔超过 16 天不估算；当天无收盘价的实测不作估算起点', () => {
  // 实测在 0、17、30、44；30 当天无收盘价
  const d = datesAt('2025-01-01', range(0, 49));
  const price = d.map((_, i) => (i === 30 ? null : 50 + i));
  const pe = d.map((_, i) => ([0, 17, 30, 44].includes(i) ? 10 + i : null));
  const s = mk(d, { price, pe });
  s.availability = { pe: { frequency: 'weekly' } };   // 没有 sources 时看 availability
  const m = P.build(s).metrics.pe;
  for (let i = 1; i <= 16; i++) assert.equal(m.values[i], null, '0→17 相隔 17 天：' + i);
  for (let i = 18; i <= 29; i++) assert.equal(m.values[i], pe[17] * price[i] / price[17], '17→30 相隔 13 天：' + i);
  assert.equal(m.values[30], pe[30]);
  // 31–43 的估算起点只能是 17（30 无收盘价），17→44 相隔 27 天 > 16
  for (let i = 31; i <= 43; i++) assert.equal(m.values[i], null, '17→44 相隔 27 天：' + i);
  for (let i = 45; i <= 49; i++) assert.equal(m.values[i], null);
  assert.equal(m.est.filter(Boolean).length, 12);
});

test('周频 PE：未声明周频（日频或无声明）时不估算，也没有 est', () => {
  const d = datesAt('2025-01-01', range(0, 59));
  const price = d.map((_, i) => 100 + i);
  const pe = d.map((_, i) => (i % 7 === 0 ? 20 : null));
  for (const extra of [{}, { sources: { pe: { frequency: 'daily' } } }, { sources: { price: { frequency: 'weekly' } } }]) {
    const out = P.build(Object.assign(mk(d, { price, pe }), extra));
    assert.deepEqual(out.metrics.pe.values, pe);
    assert.equal(out.metrics.pe.est, undefined);
    assert.equal(out.weekly.metrics.pe.est, undefined);
  }
});

// 按周/按月参考实现：按 keyOf 分组（输入已升序），每组每字段取实际观测的平均值（price 只取正值），
// profitExp 取组内逐日 price/pe 的平均；日期取组内最后一个有正收盘价的日子（没有则最后一个有观测的日子），starts 取第一个
const weekOf = (iso) => Math.floor((toDay(iso) + 3) / 7);           // 周一起算
const monthOf = (iso) => iso.slice(0, 7);
const AGG = ['price', 'pe', 'eps', 'amt', 'volume', 'mcap', 'turn'];
function naiveAgg(s, keyOf, anchor) {
  const ratio = P.deriveRatio(s);
  const groups = [];
  s.d.forEach((iso, i) => {
    if (anchor && iso > anchor) return;
    const k = keyOf(iso);
    let g = groups[groups.length - 1];
    if (!g || g.key !== k) groups.push((g = { key: k, idx: [] }));
    g.idx.push(i);
  });
  const ok = (k, v) => typeof v === 'number' && isFinite(v) && (k !== 'price' || v > 0);
  const out = { dates: [], starts: [], ends: [], values: {}, spans: {} };
  for (const k of AGG.concat('profitExp')) { out.values[k] = []; out.spans[k] = []; }
  for (const g of groups) {
    const obs = g.idx.filter((i) => AGG.some((k) => ok(k, s[k][i])) || ratio[i] !== null);
    if (!obs.length) continue;
    const trade = g.idx.filter((i) => ok('price', s.price[i]));
    const rep = trade.length ? trade : obs;
    out.starts.push(s.d[rep[0]]);
    out.dates.push(s.d[rep[rep.length - 1]]);
    out.ends.push(s.d[obs[obs.length - 1]]);
    for (const k of AGG.concat('profitExp')) {
      const has = g.idx.filter((i) => { const v = k === 'profitExp' ? ratio[i] : s[k][i]; return v !== null && ok(k, v); });
      const vs = has.map((i) => (k === 'profitExp' ? ratio[i] : s[k][i]));
      out.values[k].push(vs.length ? vs.reduce((x, y) => x + y, 0) / vs.length : null);
      out.spans[k].push(has.length ? [s.d[has[0]], s.d[has[has.length - 1]], has.length] : null);
    }
  }
  return out;
}
function assertAgg(r, s, keyOf, anchor) {
  const ref = naiveAgg(s, keyOf, anchor);
  assert.deepEqual(r.dates, ref.dates);
  assert.deepEqual(r.starts, ref.starts);
  assert.deepEqual(r.ends, ref.ends);
  const days = ref.dates.map(toDay);
  for (const k of AGG.concat('profitExp')) {
    assert.deepEqual(r.metrics[k].values, ref.values[k], k);
    assert.deepEqual(r.metrics[k].spans, ref.spans[k], k + ' spans');
    assert.deepEqual(r.metrics[k].p3, naivePct(days, ref.values[k], 3, 1e-12), k + ' p3');
    assert.equal(r.metrics[k].est, undefined);
  }
  // 象限点第 6、7 项为该期第一个交易日、最后一个有观测的日子
  for (const q of r.quadrants) {
    for (const pt of q.points) {
      assert.equal(pt[5], ref.starts[ref.dates.indexOf(pt[2])]);
      assert.equal(pt[6], ref.ends[ref.dates.indexOf(pt[2])]);
    }
  }
  return ref;
}

test('周频 PE 的按周/按月：各字段取期内实际观测的平均值，市盈率只用实测值、不估算；按天照旧估算', () => {
  // 210 天：price/amt 日频；pe 每 7 天一个实测（2025-01-01 为周三，每周恰一个），63 当天无收盘价；eps 每周六一个
  const d = datesAt('2025-01-01', range(0, 209));
  const price = d.map((_, i) => (i === 63 ? null : 100 + ((i * 37) % 23)));
  const amt = d.map((_, i) => 1000 + ((i * 11) % 17));
  const pe = d.map((_, i) => (i % 7 === 0 ? 20 + (i % 5) : null));
  const eps = d.map((_, i) => (i % 7 === 3 ? 1 + i / 100 : null));
  const s = mk(d, { price, amt, pe, eps });
  s.sources = { price: { frequency: 'daily' }, amt: { frequency: 'daily' }, pe: { frequency: 'weekly' }, eps: { frequency: 'weekly' } };
  const out = P.build(s);
  const w = out.weekly;
  assert.equal(w.unit, 'week');
  assert.equal(w.weekly, undefined);
  assert.equal(w.monthly, undefined);
  const ref = assertAgg(w, s, weekOf);
  // 每周一个实测 PE：周值即实测值；每周一个 eps：周值即该值
  assert.deepEqual(ref.values.pe, ref.dates.map((_, k) => pe.find((v, i) => v !== null && weekOf(d[i]) === weekOf(ref.dates[k])) ?? null));
  assert.ok(w.quadrants[0].points.length > 0);                       // pe×amt
  assertAgg(out.monthly, s, monthOf);
  assert.equal(out.monthly.unit, 'month');
  // 按天结果不受影响：仍是估算后的逐日序列，没有 starts
  assert.equal(out.dates.length, 210);
  assert.ok(out.metrics.pe.est.some(Boolean));
  assert.equal(out.starts, undefined);
  assert.equal(out.quadrants[0].points[0].length, 5);
});

test('日频指数的按周/按月：休市周、未结束的当周当月按已有交易日平均，非正收盘价不计入', () => {
  // 2023-01-02（周一）起约两年的周一至周五；某周五休市；一天收盘价为 0；数据止于 2025-01-15（周三）
  const holiday = '2023-03-17';
  const d = datesAt('2023-01-02', range(0, 744)).filter((iso) => {
    const wd = new Date(iso + 'T00:00:00Z').getUTCDay();
    return wd >= 1 && wd <= 5 && iso !== holiday;
  });
  assert.equal(d[d.length - 1], '2025-01-15');
  const price = d.map((_, i) => (i === 40 ? 0 : 100 + ((i * 37) % 29)));
  const pe = d.map((_, i) => 10 + ((i * 13) % 11));
  const amt = d.map((_, i) => 500 + ((i * 7) % 19));
  const turn = d.map((_, i) => (i % 3 === 0 ? null : 1 + (i % 5) / 10));
  const eps = d.map((iso) => (new Date(iso + 'T00:00:00Z').getUTCDay() === 3 ? 2 + toDay(iso) % 3 : null));
  const s = mk(d, { price, pe, amt, turn, eps });
  s.sources = { pe: { frequency: 'daily' }, amt: { frequency: 'daily' }, turn: { frequency: 'daily' }, eps: { frequency: 'weekly' } };
  const out = P.build(s);
  assert.equal(out.metrics.pe.est, undefined);
  const w = assertAgg(out.weekly, s, weekOf);
  assert.ok(w.dates.includes('2023-03-16'));                         // 休市周取周四
  assert.equal(w.dates[w.dates.length - 1], '2025-01-15');            // 当周未结束取最新一天
  assert.equal(w.starts[w.starts.length - 1], '2025-01-13');
  const m = assertAgg(out.monthly, s, monthOf);
  assert.equal(m.dates[m.dates.length - 1], '2025-01-15');
  assert.equal(m.starts[m.starts.length - 1], '2025-01-01');
  assert.ok(out.monthly.metrics.pe.p3.some((v) => v !== null));       // 两年 24 个月，够 20 个观测
  const q = out.monthly.quadrants[0];
  assert.equal(q.points[q.points.length - 1][2], '2025-01-15');
});

test('按周/按月分位：观测个数不同、只差浮点误差的相同均值并列（单个原值与多个均值混排、舍入进位边界）', () => {
  // [每周值, 前 20 周每周天数, 最后一周天数]：0.1 的 3 天均值在浮点下为 0.10000000000000002；
  // 1.2345678901234 单个原值与 2 个的均值混排；1.335964980525 恰在 12 位有效数字的进位边界上
  for (const [v, n, last] of [[0.1, 3, 5], [1.2345678901234, 1, 2], [1.335964980525, 1, 3]]) {
    const d = [], amt = [];
    for (let w = 0; w < 21; w++) for (let k = 0; k < (w === 20 ? last : n); k++) { d.push(addDays('2025-01-06', w * 7 + k)); amt.push(v); }
    const w = P.build(mk(d, { amt })).weekly;
    if (n === 1) assert.equal(w.metrics.amt.values[0], v);              // 单个观测保留原值
    assert.ok(w.metrics.amt.p3.slice(19).every((p) => p === 100), String(v));
    // 追加以后的数据（略小一点的值）不改变已有各周的分位
    const more = P.build(mk(d.concat(addDays('2025-01-06', 21 * 7)), { amt: amt.concat(1.335964980523664) })).weekly;
    assert.deepEqual(more.metrics.amt.p3.slice(0, 21), w.metrics.amt.p3, String(v));
  }
  // 按天仍严格比较：真正不同的值（相对差远大于 1e-12）不并列
  const d = datesAt('2025-01-01', range(0, 20).map((i) => i * 3));      // 跨 60 天，过 45 天门槛
  const amt = d.map((_, i) => 1 + i * 1e-9);
  assert.equal(P.build(mk(d, { amt })).metrics.amt.p3[20], 100);
  assert.equal(P.build(mk(d, { amt: amt.slice().reverse() })).metrics.amt.p3[20], Math.round(1000 / 21) / 10);
});

test('成交量参与按天/按周/按月计算：按周为期内日均', () => {
  const d = datesAt('2025-01-06', range(0, 199));
  const volume = d.map((_, i) => 1e8 + ((i * 7919) % 97) * 1e6);
  const s = mk(d, { volume });
  const out = P.build(s);
  assert.deepEqual(out.metrics.volume.values, volume);
  assert.deepEqual(out.metrics.volume.p3, naivePct(d.map(toDay), volume, 3));
  assertAgg(out.weekly, s, weekOf);
  assertAgg(out.monthly, s, monthOf);
});

test('按周的点记在期内最后一个交易日：周末只有市盈率的行不当作该周日期，但市盈率仍计入均值', () => {
  // 2025-01-06（周一）起 25 周，周一至周五有收盘价，每周六另有一行只有 PE
  const d = [], price = [], pe = [];
  for (let w = 0; w < 25; w++) {
    for (let k = 0; k < 6; k++) {
      d.push(addDays('2025-01-06', w * 7 + k));
      price.push(k < 5 ? 100 + w + k : null);
      pe.push(k === 5 ? 20 + w : null);
    }
  }
  const s = mk(d, { price, pe });
  const w = P.build(s).weekly;
  assert.ok(w.dates.every((iso) => new Date(iso + 'T00:00:00Z').getUTCDay() === 5));   // 都是周五
  assert.ok(w.starts.every((iso) => new Date(iso + 'T00:00:00Z').getUTCDay() === 1));  // 都是周一
  assert.deepEqual(w.metrics.pe.values, range(0, 24).map((k) => 20 + k));
  assert.deepEqual(w.metrics.pe.spans[0], [addDays('2025-01-06', 5), addDays('2025-01-06', 5), 1]);
  assert.deepEqual(w.metrics.price.spans[0], ['2025-01-06', '2025-01-10', 5]);
  assertAgg(w, s, weekOf);
  // 自定义止日为周五：该周点记在周五，但含周六的 PE，总时段裁剪不能带进来；止日为周六才显示
  const q = w.quadrants[2];                                           // pe×price
  const fri = addDays('2025-01-06', 7 * 22 + 4), sat = addDays(fri, 1);
  const pt = q.points.find((x) => x[2] === fri);
  assert.ok(pt && pt[6] === sat);
  assert.ok(!P.clipPoints(q.points, null, fri).some((x) => x[2] === fri));
  assert.ok(P.clipPoints(q.points, null, sat).some((x) => x[2] === fri));
});

test('按周/按月只用锚点及之前的数据：锚点落在周中时，该周只平均到锚点', () => {
  const d = datesAt('2025-01-06', range(0, 199));
  const price = d.map((_, i) => 100 + i);
  const s = mk(d, { price });
  const anchor = '2025-07-02';                                        // 周三
  const out = P.build(s, anchor);
  const w = assertAgg(out.weekly, s, weekOf, anchor);
  assert.equal(w.dates[w.dates.length - 1], anchor);
  assert.equal(w.values.price[w.values.price.length - 1], (price[d.indexOf('2025-06-30')] + price[d.indexOf(anchor)] + price[d.indexOf('2025-07-01')]) / 3);
  assertAgg(out.monthly, s, monthOf, anchor);
});

test('按周/按月结果与按天用同一锚点：数据末日不是 PE 实测日时，展示区间的 10 年起点相同', () => {
  // 11 年日频 price，pe 每 7 天；末日不是 PE 日。按周若以自己的末个 PE 日为锚，10 年起点会提前
  const d = datesAt('2015-01-01', range(0, 4020));
  const price = d.map((_, i) => 100 + (i % 50));
  const pe = d.map((_, i) => (i % 7 === 0 && i < 4015 ? 20 + (i % 9) : null));
  const s = mk(d, { price, pe });
  s.sources = { price: { frequency: 'daily' }, pe: { frequency: 'weekly' } };
  const out = P.build(s);
  const startDay = toDay(out.dates[0]);
  const firstWeek = out.weekly.dates[0];
  assert.ok(toDay(firstWeek) >= startDay);
  assert.ok(toDay(firstWeek) - startDay < 7);
  // 指定锚点时两者都用它
  const a = P.build(s, '2024-06-30');
  assert.ok(a.weekly.dates[a.weekly.dates.length - 1] <= '2024-06-30');
  assert.ok(toDay(a.weekly.dates[0]) - toDay(a.dates[0]) < 7 && toDay(a.weekly.dates[0]) >= toDay(a.dates[0]));
  assert.ok(a.monthly.dates[a.monthly.dates.length - 1] <= '2024-06-30');
  assert.ok(toDay(a.monthly.dates[0]) - toDay(a.dates[0]) < 31 && toDay(a.monthly.dates[0]) >= toDay(a.dates[0]));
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
    for (const r of [out.weekly, out.monthly]) {
      if (!r) { assert.equal(out.dates.length, 0); continue; }
      assert.equal(r.starts.length, r.dates.length);
      for (let i = 0; i < r.dates.length; i++) {
        assert.ok(r.starts[i] <= r.dates[i] && (i === 0 || r.starts[i] > r.dates[i - 1]), `${s.code} ${r.unit} ${r.dates[i]}`);
      }
      for (const k of KEYS) assert.equal(r.metrics[k].p3.length, r.dates.length);
    }
  }
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `全部指数 build 耗时 ${ms}ms`);
});
