'use strict';
// 成交额加权趋势（21 日，近似）：PanoMath.amtWeightedTrend + 中证全指“成交热度”副图
// 运行：node --test tests/amt_trend.test.cjs
// 合成 fixture 只存在于本测试；真实数据段读取本地 data-bundle.js（缺失时跳过）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DIR = path.join(__dirname, '..');
const M = require(path.join(DIR, 'analytics.js'));

const FIELDS = ['price', 'chg', 'pe', 'pb', 'dy', 'mcap', 'amt', 'turn', 'eps', 'roe', 'bps', 'volume'];
function dailyDates(start, n) {
  const out = []; const t = new Date(start + 'T00:00:00Z');
  while (out.length < n) {
    const wd = t.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(t.toISOString().slice(0, 10));
    t.setUTCDate(t.getUTCDate() + 1);
  }
  return out;
}
// market 显式给出（A/HK/US 或不给）：页面按 series.market === 'A' 启用副图，不按代码后缀猜
function mk(price, amt, code, market) {
  const d = dailyDates('2020-01-06', price.length);
  const s = { code: code || 'T.SH', name: '测试', category: '宽基谱系', sources: {}, warnings: [], d };
  if (market !== undefined) s.market = market;
  for (const f of FIELDS) s[f] = d.map(() => null);
  s.price = price.slice(); s.amt = amt.slice();
  return s;
}
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} !~ ${b}`);

// ---------- 算式与首值 ----------
test('算式：首值 C=11×amt，之后 C[t]=amt[t]+10/11×C[t-1]；等效日均 C/11', () => {
  const r = M.amtWeightedTrend(mk([1, 1, 1, 1], [100, 200, 50, 110]));
  assert.equal(r.status, 'ok');
  // 手算：C0=1100；C1=200+1000=1200；C2=50+12000/11；C3=110+10/11×C2
  const c2 = 50 + 12000 / 11, c3 = 110 + 10 / 11 * c2;
  [1100, 1200, c2, c3].forEach((v, i) => close(r.c[i], v));
  [100, 1200 / 11, c2 / 11, c3 / 11].forEach((v, i) => close(r.ema[i], v));
  assert.equal(r.ema[0], 100, '首值等效日均 = 当日成交额');
  assert.deepEqual(r.segStart, Array(4).fill(r.dates[0]));
  assert.equal(r.k, 11); assert.equal(r.span, 21); close(r.decay, 10 / 11);
});

test('等效日均与标准 EMA(21)（alpha=2/22）逐日一致；常数成交额时 C 恒为 11×amt', () => {
  const amt = Array.from({ length: 300 }, (_, i) => 1000 + 300 * Math.sin(i / 7) + (i % 13) * 17.31);
  const r = M.amtWeightedTrend(mk(Array(300).fill(10), amt));
  let e = null;
  amt.forEach((a, i) => { e = e === null ? a : e + (a - e) * 2 / 22; close(r.ema[i], e, 1e-12); });
  const k = M.amtWeightedTrend(mk(Array(50).fill(10), Array(50).fill(15000.01)));
  k.c.forEach((v) => close(v, 165000.11, 1e-12));
});

// ---------- 缺失 / 断点 / 重启 ----------
test('缺失：null、NaN、±Infinity、0、负数、字符串都断开（不插值、不当 0），恢复后按首值重启', () => {
  const bad = [null, NaN, Infinity, -Infinity, 0, -5, '100', undefined];
  for (const b of bad) {
    const r = M.amtWeightedTrend(mk([1, 1, 1, 1, 1], [100, 200, b, 300, 400]));
    assert.equal(r.c[2], null, String(b)); assert.equal(r.ema[2], null); assert.equal(r.amt[2], null);
    assert.deepEqual(r.gaps, [r.dates[2]], String(b));
    close(r.c[1], 1200);
    assert.equal(r.c[3], 3300, '重启：11×300，不承接断点前的 C');
    close(r.c[4], 400 + 3000);
    assert.equal(r.segStart[3], r.dates[3]); assert.equal(r.segStart[4], r.dates[3]);
    assert.deepEqual(r.segments.map((x) => [x.start, x.end, x.count]), [[r.dates[0], r.dates[1], 2], [r.dates[3], r.dates[4], 2]]);
  }
});

test('收盘缺失行不算交易日（跳过、计 skippedRows），不制造断点；全缺失 → nodata；乱序 → invalid；空 → empty', () => {
  const r = M.amtWeightedTrend(mk([1, null, 1, -1, 1], [100, 999, 200, 999, 300]));
  assert.equal(r.skippedRows, 2); assert.equal(r.dates.length, 3); assert.deepEqual(r.gaps, []);
  close(r.c[1], 1200); close(r.c[2], 300 + 12000 / 11);
  const nd = M.amtWeightedTrend(mk([1, 1, 1], [null, 0, NaN]));
  assert.equal(nd.status, 'nodata'); assert.equal(nd.latest, null); assert.equal(nd.gaps.length, 3);
  const s = mk([1, 1, 1], [1, 2, 3]); s.d = [s.d[0], s.d[2], s.d[1]];
  assert.equal(M.amtWeightedTrend(s).status, 'invalid');
  assert.equal(M.amtWeightedTrend(mk([], [])).status, 'empty');
});

test('latest：末日缺失时取最后一个有效日并标注非末行；segCount 为当前连续段长度', () => {
  const r = M.amtWeightedTrend(mk([1, 1, 1, 1, 1, 1], [10, 20, null, 30, 40, null]));
  assert.equal(r.latest.date, r.dates[4]); assert.equal(r.latest.isLastRow, false);
  assert.equal(r.latest.segCount, 2); assert.equal(r.latest.segStart, r.dates[3]);
  close(r.latest.c, 40 + 330 * 10 / 11);
});

// ---------- 无未来函数 / 锚点 ----------
test('前缀不变：截断或 anchor 只影响截断后，截断前每日 C 完全相同', () => {
  const n = 400;
  const amt = Array.from({ length: n }, (_, i) => (i === 120 || i === 121 ? null : 5000 + ((i * 7919) % 1000)));
  const s = mk(Array(n).fill(10), amt);
  const full = M.amtWeightedTrend(s);
  for (const cut of [1, 2, 50, 120, 122, 123, 399]) {
    const sub = Object.assign({}, s, { d: s.d.slice(0, cut) });
    for (const f of FIELDS) sub[f] = s[f].slice(0, cut);
    const part = M.amtWeightedTrend(sub);
    assert.deepEqual(part.c, full.c.slice(0, cut), 'cut ' + cut);
    const anch = M.amtWeightedTrend(s, { anchor: s.d[cut - 1] });
    assert.deepEqual(anch.c, part.c); assert.equal(anch.anchor, s.d[cut - 1]);
  }
});

// ---------- 真实数据 ----------
function loadBundle() {
  const p = path.join(DIR, 'data-bundle.js');
  if (!fs.existsSync(p)) return null;
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(p, 'utf8'), ctx);
  return ctx.window.PANO_DATA;
}
const DATA = loadBundle();
const REAL = DATA && DATA.indices.find((x) => x.code === '000985.SH');
const SNAPSHOT_DATE = '2026-11-13';
const REAL_SNAPSHOT = REAL && M.sliceSeries(REAL, 'all', SNAPSHOT_DATE);

test('真实 bundle 000985.SH：末日 2026-11-13 原始 15875.38、C=179925.59、C/11=16356.87（2 位小数，独立复算参考）', { skip: !REAL && '缺 data-bundle.js' }, () => {
  const r = M.amtWeightedTrend(REAL_SNAPSHOT);
  assert.equal(r.status, 'ok');
  assert.equal(r.latest.date, '2026-11-13');
  assert.equal(r.latest.amt, 15875.38);
  assert.equal(r.latest.c.toFixed(2), '179925.59');
  assert.equal(r.latest.ema.toFixed(2), '16356.87');
  assert.equal(r.dates.length, REAL_SNAPSHOT.d.length); assert.equal(r.gaps.length, 0); assert.equal(r.segments.length, 1);
  // 独立朴素复算：标准 EMA 公式逐日对照全序列
  let e = null;
  REAL_SNAPSHOT.amt.forEach((a, i) => { e = e === null ? a : e + (a - e) / 11; close(r.ema[i], e, 1e-12); close(r.c[i], 11 * e, 1e-12); });
});

// ---------- 详情页挂载 ----------
function makeEl(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(), className: '', innerHTML: '', parentNode: null, children: [], listeners: {},
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    querySelector() { return null; }, querySelectorAll() { return []; }, contains() { return false; }, getAttribute() { return null; }, focus() {}
  };
}
const W = (() => {
  const win = { console, setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} };
  win.window = win; win.document = { createElement: makeEl, activeElement: null };
  vm.createContext(win);
  for (const f of ['analytics.js', 'detail.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), win, { filename: f });
  return win;
})();
function render(series, range) {
  const charts = []; const connected = [];
  const origCreate = W.document.createElement;
  W.echarts = {
    init(el) { const c = { el, opt: null, group: null, setOption(o) { this.opt = o; }, dispose() {}, resize() {} }; charts.push(c); return c; },
    connect(g) { connected.push(g); }, disconnect() {}
  };
  W.document.createElement = function (tag) {
    const el = makeEl(tag);
    el.querySelector = function (sel) {
      const m = /data-pd-chart="(\w+)"/.exec(sel);
      const html = this.innerHTML;
      const at = m ? html.indexOf('data-pd-chart="' + m[1] + '"') : -1;
      if (at < 0) return null;
      const tagStr = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at));
      const c = makeEl('div'); c.key = m[1];
      c.getAttribute = (k) => { const mm = new RegExp(k + '="([^"]*)"').exec(tagStr); return mm ? mm[1] : null; };
      return c;
    };
    return el;
  };
  try {
    const c = makeEl('div');
    W.PanoDetail.render(c, series, { metric: 'amt', range: range || '10' });
    const html = c.children[0].innerHTML;
    W.PanoDetail.dispose();
    const byKey = (k) => { const x = charts.find((ch) => ch.el.key === k); return x && x.opt; };
    return { html, turn: byKey('turn'), awt: byKey('awt'), charts, connected };
  } finally { W.document.createElement = origCreate; delete W.echarts; }
}
function synth(n, gapAt, code, market) {
  const amt = Array.from({ length: n }, (_, i) => (gapAt && gapAt.includes(i) ? null : 4000 + 1500 * Math.sin(i / 25) + (i % 9) * 11.1));
  const price = Array.from({ length: n }, (_, i) => 3000 + 200 * Math.sin(i / 40));
  return mk(price, amt, code || '000985.SH', market === undefined ? 'A' : market);
}

test('页面位置（000985）：成交热度卡里，位于成交额/信号主图与图例之后、量能见底观察统计之前', () => {
  const s = synth(800);
  const { html } = render(s, 'all');
  const turnAt = html.indexOf('<section class="pd-card pd-turn');
  const end = html.indexOf('</section>', turnAt);
  const mainChart = html.indexOf('data-pd-chart="turn"', turnAt);
  const legend = html.indexOf('pd-plot-legend', mainChart);
  const awt = html.indexOf('成交额加权趋势（21 日，近似）', turnAt);
  const awtChart = html.indexOf('data-pd-chart="awt"', turnAt);
  const vb = html.indexOf('<h4>量能见底观察', turnAt);
  const vbStats = html.indexOf('全历史前瞻表现', turnAt);
  assert.ok(turnAt >= 0 && mainChart > turnAt && legend > mainChart && awt > legend && awtChart > awt && vb > awtChart && vbStats > vb && vbStats < end,
    JSON.stringify({ turnAt, mainChart, legend, awt, awtChart, vb, vbStats, end }));
  assert.match(html, /单位：人民币亿元/);
  assert.match(html, /“近似”只指对原软件的复现：这是根据原视频画面推导的口径，原软件的权重和纵轴倍率未公开/);
  assert.match(html, /等效日均 C ÷ 11 = 成交额 EMA\(21\)/);
  assert.match(html, /严格等于 alpha = 1\/11、首值取当日成交额的成交额 EMA\(21\)/);
  assert.doesNotMatch(html.slice(html.indexOf('<div class="pd-awt">')), /≈/, 'C/11 与 EMA(21) 用等号');
  assert.match(html, /不插值、不当 0/);
  assert.match(html, /只裁剪显示范围，不重置加权累加/);
  assert.match(html, /使用本指数（测试）自己的成交额/);
});

test('启用范围：market === "A" 的指数都有副图且不带量能见底；港股/美股/无 market 不出现（不按代码后缀猜）', () => {
  for (const code of ['000300.SH', '000001.SH', '399006.SZ', '000688.SH', 'XYZ.HK']) {
    const r = render(synth(800, null, code, 'A'), 'all');
    assert.match(r.html, /<h4>成交额加权趋势（21 日，近似）<\/h4>/, code); assert.ok(r.awt, code);
    assert.match(r.html, /pd-grid-stack/, code + ' 有副图时用全宽布局');
    assert.doesNotMatch(r.html, /<h4>量能见底观察/, code + ' 量能见底仍仅中证全指');
    assert.ok(!r.turn.series.some((x) => /^vb-/.test(String(x.id))), code);
    assert.deepEqual(r.connected, ['pd-turn-awt'], code + ' 与成交额主图联动');
  }
  // 代码看似 A 股但 market 不是 A：不启用
  for (const [code, market] of [['HSI.HK', 'HK'], ['SPX.US', 'US'], ['000300.SH', undefined], ['000985.SH', 'HK']]) {
    const r = render(synth(800, null, code, market === undefined ? null : market), 'all');
    assert.doesNotMatch(r.html, /成交额加权趋势/, code + '/' + market); assert.equal(r.awt, undefined);
  }
});

test('图表：主线为 C（亿元），悬浮同时给加权累计/等效日均/原始成交额；断点用 "-" 不连线；与成交额图同一 x 区间并联动', () => {
  const s = synth(600, [500, 501]);
  const { awt, turn, charts, connected } = render(s, 'all');
  const r = M.amtWeightedTrend(s);
  const ser = awt.series[0];
  assert.equal(awt.series.length, 1); assert.equal(ser.type, 'line'); assert.equal(ser.connectNulls, false);
  assert.equal(ser.sampling, undefined, '有断点时不做 lttb 抽样');
  assert.equal(awt.yAxis.name, '亿元');
  assert.equal(ser.data.length, r.dates.length);
  assert.equal(ser.data[500][1], '-'); assert.equal(ser.data[501][1], '-');
  close(ser.data[502][1], 11 * s.amt[502]);
  assert.equal(ser.data[499][1], r.c[499]);
  assert.equal(awt.xAxis.min, s.d[0]); assert.equal(awt.xAxis.max, s.d[599]);
  assert.equal(turn.xAxis.min, awt.xAxis.min); assert.equal(turn.xAxis.max, awt.xAxis.max);
  assert.equal(turn.grid.left, awt.grid.left); assert.equal(turn.grid.right, awt.grid.right);
  assert.deepEqual(connected, ['pd-turn-awt']);
  assert.ok(charts.filter((c) => c.group === 'pd-turn-awt').length === 2);
  const tip = awt.tooltip.formatter([{ marker: '', value: [s.d[499], r.c[499]] }]);
  assert.match(tip, /加权累计 C：/); assert.match(tip, /等效日均 C÷11：/); assert.match(tip, /原始成交额：/);
  assert.ok(tip.includes(s.amt[499].toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')), tip);
  assert.match(awt.tooltip.formatter([{ marker: '', value: [s.d[500], '-'] }]), /成交额缺失（断点，不插值）/);
  assert.match(awt.tooltip.formatter([{ marker: '', value: [s.d[502], ser.data[502][1]] }]), /连续段首值/);
});

test('区间切换只裁剪显示：近 1 年与全部在重叠日期上 C 完全相同（不重置），x 区间随之收窄', () => {
  const s = synth(900);
  const all = render(s, 'all').awt.series[0].data, one = render(s, '1');
  const d1 = one.awt.series[0].data;
  assert.ok(d1.length < all.length && d1.length > 200);
  const m = new Map(all.map((p) => [p[0], p[1]]));
  d1.forEach((p) => assert.equal(p[1], m.get(p[0]), p[0]));
  assert.notEqual(d1[0][1], 11 * s.amt[s.d.indexOf(d1[0][0])], '区间首日不是首值重启');
  const start = M.sliceSeries(s, '1').d[0];
  assert.equal(one.awt.xAxis.min, start); assert.equal(one.turn.xAxis.min, start);
  const pick = (h) => h.slice(h.indexOf('加权累加 C'), h.indexOf('区间内'));
  assert.equal(pick(render(s, 'all').html), pick(one.html), '最新值不随区间变化');
});

test('少量数据 / 无数据 / 新连续段：明确提示，不假画', () => {
  // 只有 5 个有效交易日
  let r = render(synth(5), 'all');
  assert.match(r.html, /当前连续段自 .+ 起只有 5 个交易日，首值按 11 × 当日成交额起算，尚未充分累积/);
  assert.equal(r.awt.series[0].showSymbol, true);
  // 末段刚重启
  r = render(synth(300, [290]), 'all');
  assert.match(r.html, /1 个成交额缺失（断点）/); assert.match(r.html, /2 个连续段/);
  assert.match(r.html, /只有 9 个交易日/);
  // 末日缺失
  r = render(synth(300, [299]), 'all');
  assert.match(r.html, /最新交易日 .+ 成交额缺失，上方数值取/);
  // 显示区间内无有效成交额：近 1 年成交额全为 0（成交热度卡仍显示，加权趋势视 ≤0 为缺失 → 明确空态、不画副图）
  const s = synth(900);
  for (let i = 600; i < 900; i++) s.amt[i] = 0;
  r = render(s, '1');
  assert.match(r.html, /所选区间没有有效成交额，无法画加权趋势；全历史最后一个有效值在 /);
  assert.ok(r.html.includes(s.d[599]));
  assert.equal(r.awt, undefined, '无有效值时不挂副图');
  assert.equal(r.turn.xAxis.min, undefined, '无副图时不改成交额图 x 轴');
  // 全历史无有效成交额 → nodata 空态
  const z = synth(400); z.amt = z.amt.map(() => 0);
  assert.match(render(z, 'all').html, /没有有效成交额（空、非有限数或 ≤ 0 均视为缺失），不画加权趋势/);
});

test('真实 bundle 渲染：000985 卡片与末日悬浮显示参考值（亿元 2 位小数），各区间末日一致', { skip: !REAL && '缺 data-bundle.js' }, () => {
  for (const range of ['1', '10', 'all']) {
    const { html, awt } = render(REAL_SNAPSHOT, range);
    assert.ok(html.includes('179,925.59 亿元'), range); assert.ok(html.includes('16,356.87 亿元'), range); assert.ok(html.includes('15,875.38 亿元'), range);
    const d = awt.series[0].data, last = d[d.length - 1];
    assert.equal(last[0], '2026-11-13');
    const tip = awt.tooltip.formatter([{ marker: '', value: last }]);
    assert.match(tip, /加权累计 C：17\.99 万亿元（179,925\.59 亿元）/);
    assert.match(tip, /等效日均 C÷11：1\.64 万亿元（16,356\.87 亿元）/);
    assert.match(tip, /原始成交额：1\.59 万亿元（15,875\.38 亿元）/);
  }
});

// ---------- 父卡空态 / 稀疏分支也挂副图（审核回归） ----------
// 收盘 300 日齐全，成交额只按给定规则有效：真正的 0/1 个有效成交额，而不是收盘不足
function amtOnly(n, fn, code, market) {
  const price = Array.from({ length: n }, (_, i) => 3000 + i);
  return mk(price, Array.from({ length: n }, (_, i) => fn(i)), code || '000985.SH', market === undefined ? 'A' : market);
}
function turnSection(html) {
  const at = html.indexOf('<section class="pd-card pd-turn');
  return html.slice(at, html.indexOf('</section>', at));
}

test('A 股（000985）只有 1 个有效成交额（父卡走稀疏分支）：仍挂副图区，画单点，无主图也渲染、不联动', () => {
  const s = amtOnly(300, (i) => (i === 150 ? 12345.67 : null));
  assert.equal(M.stats(s, 'amt', 'all').count, 1, '前提：真正只有 1 个成交额');
  const { html, turn, awt, connected, charts } = render(s, 'all');
  const sec = turnSection(html);
  assert.match(sec, /pd-turn-sparse/);
  assert.match(sec, /<h4>成交额加权趋势（21 日，近似）<\/h4>/);
  assert.match(sec, /区间内仅 1 个有效值，只画单点/);
  assert.match(sec, /加权趋势口径说明/);
  assert.match(sec, /135,802.37 亿元/, 'C = 11 × 12345.67');
  assert.equal(turn, undefined, '稀疏分支没有成交额主图');
  assert.ok(awt, '无主图时副图照样挂载');
  const pts = awt.series[0].data.filter((p) => p[1] !== '-');
  assert.equal(pts.length, 1); assert.equal(pts[0][0], s.d[150]); close(pts[0][1], 11 * 12345.67);
  assert.equal(awt.series[0].showSymbol, true, '单点要画出符号');
  assert.equal(awt.series[0].data.length, 300, '其余交易日为断点');
  assert.deepEqual(connected, [], '只有一张图不联动');
  assert.ok(charts.every((c) => c.group == null));
});

test('A 股（000985）完全没有成交额（父卡走空态分支）：副图区给独立标题、口径与空态，不挂图', () => {
  // null / NaN：父卡统计也无观测 → 父卡空态分支
  for (const bad of [null, NaN]) {
    const s = amtOnly(300, () => bad);
    assert.equal(M.stats(s, 'amt', 'all').count, 0, '前提：真正 0 个成交额');
    const { html, turn, awt, connected } = render(s, 'all');
    const sec = turnSection(html);
    assert.match(sec, /数据源未提供成交额/, String(bad));
    assert.match(sec, /<h4>成交额加权趋势（21 日，近似）<\/h4>/, String(bad));
    assert.match(sec, /没有有效成交额（空、非有限数或 ≤ 0 均视为缺失），不画加权趋势/, String(bad));
    assert.match(sec, /加权趋势口径说明/);
    assert.equal(awt, undefined); assert.equal(turn, undefined); assert.deepEqual(connected, []);
  }
  // 0 / 负数：父卡原有统计按有限数计入（既有行为不变，照常画主图）；副图按 ≤0 缺失给独立空态，不挂图、不联动
  for (const bad of [0, -1]) {
    const { html, turn, awt, connected } = render(amtOnly(300, () => bad), 'all');
    const sec = turnSection(html);
    assert.match(sec, /没有有效成交额（空、非有限数或 ≤ 0 均视为缺失），不画加权趋势/, String(bad));
    assert.ok(turn, '父卡主图照旧'); assert.equal(turn.xAxis.min, undefined, '无副图时不改主图 x 轴');
    assert.equal(awt, undefined); assert.deepEqual(connected, []);
  }
});

test('A 股（000985）所选区间无成交额但更早有值（父卡空态分支）：副图区给区间空态，指向最后有效日', () => {
  const s = amtOnly(900, (i) => (i < 500 ? 5000 + i : null));
  const { html, awt } = render(s, '1');
  const sec = turnSection(html);
  assert.match(sec, /所选区间没有成交额观测/);
  assert.match(sec, /所选区间没有有效成交额，无法画加权趋势；全历史最后一个有效值在 /);
  assert.ok(sec.includes(s.d[499]));
  assert.equal(awt, undefined);
});

test('港股 / 美股 / 无 market 的稀疏与空态成交热度不变：不出现副图区；其他 A 股稀疏时同样挂副图', () => {
  for (const fn of [(i) => (i === 150 ? 12345.67 : null), () => null]) {
    for (const [code, market] of [['HSI.HK', 'HK'], ['SPX.US', 'US'], ['000300.SH', null]]) {
      const { html, awt } = render(amtOnly(300, fn, code, market), 'all');
      const sec = turnSection(html);
      assert.doesNotMatch(sec, /pd-awt|加权趋势/, code);
      assert.equal(awt, undefined);
    }
    const a = render(amtOnly(300, fn, '399006.SZ', 'A'), 'all');
    assert.match(turnSection(a.html), /<h4>成交额加权趋势（21 日，近似）<\/h4>/);
  }
});

// ---------- 真实 bundle：A 股多指数（创业板指、科创50、沪深300）各自独立 ----------
function naiveC(series) {
  // 按文字定义独立复算：收盘 > 0 才算交易日；成交额有限且 > 0 才有效，否则断开并在下一个有效日以 11×amt 重启
  const out = new Map(); let c = null;
  series.d.forEach((d, i) => {
    const p = series.price[i], a = series.amt[i];
    if (!(typeof p === 'number' && p > 0)) return;
    if (!(typeof a === 'number' && isFinite(a) && a > 0)) { c = null; out.set(d, null); return; }
    c = c === null ? 11 * a : a + (10 / 11) * c; out.set(d, c);
  });
  return out;
}
const pick = (code) => DATA && DATA.indices.find((x) => x.code === code);

test('真实 bundle：创业板指、科创50、沪深300 都按自己的成交额出图，末日数值各自独立', { skip: !DATA && '缺 data-bundle.js' }, () => {
  const expect = {
    // 末日 2026-11-13：原始成交额 / C / C÷11（2 位小数，由 naiveC 独立复算核对）
    '399006.SZ': ['创业板指', '1927.07', '21275.14', '1934.10', 3995, 0],
    '000688.SH': ['科创50', '1000.08', '9408.47', '855.32', 1663, 0],
    '000300.SH': ['沪深300', '4602.46', '51315.86', '4665.08', 5309, 0]
  };
  const lastC = [];
  for (const [code, [name, amt, c, e, n, gaps]] of Object.entries(expect)) {
    const s = M.sliceSeries(pick(code), 'all', SNAPSHOT_DATE);
    assert.equal(s.market, 'A', code + ' market 来自数据');
    const r = M.amtWeightedTrend(s), ref = naiveC(s);
    assert.equal(r.latest.date, '2026-11-13');
    assert.equal(r.latest.amt.toFixed(2), amt); assert.equal(r.latest.c.toFixed(2), c); assert.equal(r.latest.ema.toFixed(2), e);
    assert.equal(r.dates.length, n); assert.equal(r.gaps.length, gaps, code + ' 断点数');
    r.dates.forEach((d, i) => { const v = ref.get(d); if (v === null) assert.equal(r.c[i], null); else close(r.c[i], v, 1e-12); });
    // 页面：卡片、悬浮、图上的值都是本指数的
    const { html, awt, turn, connected } = render(s, 'all');
    const sec = turnSection(html);
    assert.match(sec, new RegExp('使用本指数（' + name + '）自己的成交额'));
    const fmt2 = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    assert.ok(sec.includes(fmt2(c) + ' 亿元') && sec.includes(fmt2(e) + ' 亿元') && sec.includes(fmt2(amt) + ' 亿元'), code);
    const pts = awt.series[0].data;
    assert.equal(pts.length, n); assert.equal(pts[n - 1][1].toFixed(2), c);
    assert.equal(pts.filter((p) => p[1] === '-').length, gaps);
    assert.equal(turn.xAxis.min, awt.xAxis.min); assert.equal(turn.xAxis.max, awt.xAxis.max); assert.equal(awt.xAxis.max, '2026-11-13');
    assert.ok(pts[0][0] >= awt.xAxis.min); assert.deepEqual(connected, ['pd-turn-awt']);
    assert.doesNotMatch(html, /<h4>量能见底观察/, code);
    lastC.push(r.latest.c);
  }
  assert.equal(new Set(lastC.map((x) => x.toFixed(2))).size, 3, '三只指数数值互不相同');
  // 国证官网提供了创业板指这两日的实际成交额，趋势连续。
  const cy = pick('399006.SZ'), r = M.amtWeightedTrend(cy);
  const g = r.dates.indexOf('2014-10-08');
  assert.equal(cy.sources.amt.provider, 'cnindex');
  assert.deepEqual(r.amt.slice(g, g + 2), [162.86, 194.69]);
  assert.equal(r.segStart[g + 1], r.segStart[g]);
  // 科创50 第一天就是首值
  const kc = M.amtWeightedTrend(pick('000688.SH')); close(kc.c[0], 11 * kc.amt[0]);
});

test('真实 bundle：A 股有成交额时出副图，港美不出；量能见底只在中证全指', { skip: !DATA && '缺 data-bundle.js' }, () => {
  const a = DATA.indices.filter((s) => s.market === 'A'), other = DATA.indices.filter((s) => s.market !== 'A');
  assert.ok(a.length >= 30); assert.deepEqual(Array.from(other, (s) => s.market).sort(), ['HK', 'HK', 'HK', 'US', 'US', 'US']);
  for (const s of a) {
    const { html, awt } = render(s, '10');
    if (M.stats(s, 'amt', '10').count) {
      assert.ok(awt && awt.series[0].data.some((p) => p[1] !== '-'), s.code + ' 有可画值');
    } else {
      assert.match(html, /成交额加权趋势/, s.code + ' 提示成交额缺失');
      assert.equal(awt, undefined, s.code);
    }
    assert.equal(/<h4>量能见底观察/.test(html), s.code === '000985.SH', s.code);
  }
  for (const s of other) {
    const { html, awt } = render(s, '10');
    assert.doesNotMatch(html, /成交额加权趋势/, s.code); assert.equal(awt, undefined, s.code);
    assert.doesNotMatch(html, /<h4>量能见底观察/, s.code);
  }
});
