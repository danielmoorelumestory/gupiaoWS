'use strict';
// 量能见底观察（PanoMath.volumeBottom + 详情页“成交热度”挂载）回归测试
// 运行：node --test tests/volume_bottom.test.cjs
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
function mk(price, amt, extra) {
  const d = dailyDates('2020-01-06', price.length);
  const s = Object.assign({ code: 'T.SH', name: '测试', category: '核心宽基', sources: {}, warnings: [], d }, extra || {});
  for (const f of FIELDS) s[f] = d.map(() => null);
  s.price = price.slice(); s.amt = amt.slice();
  return s;
}
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);
// 小参数：L=5、q=20% → K=1（当日成交额 ≤ 此前 5 日最小值才算缩量），企稳 3 日，反弹窗口 4 日，均量 3 日
const SMALL = { lookback: 5, lowPct: 20, stableDays: 3, reboundWindow: 4, avgDays: 3, horizons: [1, 2] };
const dates = (r, list) => list.map((e) => r.days.findIndex((x) => x.date === e.date));

// ---------- 缩量分位 ----------
test('缩量分位：默认 250 日 / 10%，严格更低至多 24 天为缩量，并列不算更低；第 251 个交易日才开始判定', () => {
  const hist = Array.from({ length: 250 }, (_, i) => i + 1); // 1..250
  const run = (x) => M.volumeBottom(mk(Array(251).fill(100), hist.concat([x])));
  let r = run(25); // 严格更低 24 个（1..24）；与第 25 个值并列
  const last = r.days[250];
  assert.equal(last.state, 'ok'); assert.equal(last.shrink, true);
  close(last.pct, 9.6); assert.equal(last.threshold, 25);
  assert.equal(r.params.rankLimit, 25);
  assert.equal(r.days[249].state, 'history');
  assert.equal(r.historyShort, 250); assert.equal(r.evaluable, 1);
  assert.equal(r.firstEvaluable, r.days[250].date);
  r = run(25.5); // 严格更低 25 个 → 分位 10%，不是缩量
  assert.equal(r.days[250].shrink, false); close(r.days[250].pct, 10);
  r = run(0.5); // 历史最低
  assert.equal(r.days[250].shrink, true); assert.equal(r.days[250].pct, 0);
});

test('回看窗口只含此前 L 日：不含当日、不含 L+1 日前', () => {
  // idx0=1（只有 L+1 窗口会纳入）、idx1..5=9、idx6=8
  const r = M.volumeBottom(mk(Array(7).fill(10), [1, 9, 9, 9, 9, 9, 8]), SMALL);
  assert.equal(r.days[5].state, 'ok');
  assert.equal(r.days[5].shrink, false, 'idx5 窗口 idx0..4 含 1，9 不是缩量');
  assert.equal(r.days[6].shrink, true, 'idx6 窗口 idx1..5 全为 9，8 是缩量');
  assert.equal(r.days[6].threshold, 9);
});

// ---------- 缺数 / 历史不足 ----------
test('缺数：当日或窗口内任一成交额缺失/≤0 → 不判定；收盘缺失行不算交易日', () => {
  const amt = Array(20).fill(100); amt[7] = null; amt[15] = 0;
  const r = M.volumeBottom(mk(Array(20).fill(10), amt), SMALL);
  const st = r.days.map((x) => x.state);
  assert.deepEqual(st.slice(0, 5), Array(5).fill('history'));
  assert.equal(st[5], 'ok'); assert.equal(st[6], 'ok');
  for (let i = 7; i <= 12; i++) assert.equal(st[i], 'missing', 'idx' + i);
  assert.equal(st[13], 'ok'); assert.equal(st[14], 'ok');
  for (let i = 15; i <= 19; i++) assert.equal(st[i], 'missing', 'idx' + i);
  assert.equal(r.missing, 11); assert.equal(r.evaluable, 4); assert.equal(r.historyShort, 5);

  const p = Array(8).fill(10); p[3] = null; p[5] = -1;
  const r2 = M.volumeBottom(mk(p, Array(8).fill(100)), SMALL);
  assert.equal(r2.tradingDays, 6); assert.equal(r2.skippedRows, 2);
  assert.equal(r2.days.length, 6);
  assert.ok(!r2.days.some((x) => x.date === dailyDates('2020-01-06', 8)[3]));
});

test('空数据与日期乱序：返回 empty / invalid，不抛错', () => {
  assert.equal(M.volumeBottom(mk([], [])).status, 'empty');
  assert.equal(M.volumeBottom(null).status, 'empty');
  const s = mk([1, 2, 3], [1, 2, 3]); s.d = [s.d[0], s.d[2], s.d[1]];
  const r = M.volumeBottom(s);
  assert.equal(r.status, 'invalid'); assert.match(r.reason, /升序/);
});

// ---------- 企稳 / 反弹 / 失效 / 重复 ----------
// 基础：idx0-4 amt 100 价 10；idx5 缩量（amt 50，收盘 10）；idx6 10（持平）、idx7 10.5、idx8 10.2 → idx8 企稳；窗口 idx9..12
function chainCase(tail) {
  const price = [10, 10, 10, 10, 10, 10, 10, 10.5, 10.2].concat(tail.map((x) => x[0]));
  const amt = [100, 100, 100, 100, 100, 50, 100, 100, 100].concat(tail.map((x) => x[1]));
  return M.volumeBottom(mk(price, amt), SMALL);
}
test('企稳：持平算不低于，企稳记在第 3 日（s+3）而非缩量日', () => {
  const r = chainCase([[9.9, 100]]);
  assert.equal(r.shrink.length, 1); assert.equal(r.shrink[0].trigger, true);
  assert.deepEqual(dates(r, r.shrink), [5]);
  assert.deepEqual(dates(r, r.stable), [8]);
  assert.equal(r.stable[0].shrinkDate, r.days[5].date);
  assert.equal(r.chains[0].status, 'rebound-pending');
  assert.equal(r.current.chain.windowLeft, 3);
  assert.equal(r.current.chain.windowEndDate, null, '窗口末日在数据之后');
});

test('反弹窗口边界：f+W 当日可触发（含右端）', () => {
  const r = chainCase([[9.9, 100], [9.8, 100], [9.7, 100], [9.9, 200]]);
  assert.deepEqual(dates(r, r.rebound), [12]);
  assert.equal(r.rebound[0].dayInWindow, 4);
  close(r.rebound[0].avgAmt, 100); assert.equal(r.rebound[0].prevClose, 9.7);
  assert.equal(r.chains[0].status, 'rebound');
  assert.equal(r.current.chain, null);
});

test('反弹窗口边界：f+W+1 才放量 → f+W 日窗口失效，之后不再补记反弹', () => {
  const r = chainCase([[9.9, 100], [9.8, 100], [9.7, 100], [9.6, 100], [9.9, 200]]);
  assert.equal(r.rebound.length, 0);
  assert.equal(r.chains[0].status, 'expired');
  assert.equal(r.chains[0].endDate, r.days[12].date);
});

test('企稳日本身不算反弹窗口（窗口从 f+1 起）', () => {
  // idx8 收盘 10.8 > 10.5 且 amt 200 > 均量，但是企稳确认日，不触发；idx9 再放量上涨才触发
  const price = [10, 10, 10, 10, 10, 10, 10, 10.5, 10.8, 11];
  const amt = [100, 100, 100, 100, 100, 50, 100, 100, 200, 300];
  const r = M.volumeBottom(mk(price, amt), SMALL);
  assert.deepEqual(dates(r, r.stable), [8]);
  assert.deepEqual(dates(r, r.rebound), [9]);
  assert.equal(r.rebound[0].dayInWindow, 1);
});

test('放量反弹严格条件：收盘持平或成交额等于均量都不触发', () => {
  let r = chainCase([[10.2, 200]]); // 收盘 = 前收
  assert.equal(r.rebound.length, 0);
  r = chainCase([[10.3, 100]]); // 成交额 = 前 3 日均量 100
  assert.equal(r.rebound.length, 0);
  r = chainCase([[10.3, 100.01]]);
  assert.deepEqual(dates(r, r.rebound), [9]);
});

test('均量窗口缺数：当日不能触发但占用窗口天数，并计入 missingDays', () => {
  // idx9 amt 缺失 → idx9..12 都不能触发（当日缺或前 3 日含缺）；idx12 是 f+4，窗口失效
  const r = chainCase([[10.3, null], [10.4, 200], [10.5, 200], [10.6, 200], [10.7, 300]]);
  assert.equal(r.rebound.length, 0);
  assert.equal(r.chains[0].status, 'expired');
  assert.equal(r.chains[0].missingDays, 4);
});

test('企稳失败：任一日收盘低于缩量日收盘 → 当日失败；同日若缩量则重新起链（锚定新缩量日）', () => {
  const price = [10, 10, 10, 10, 10, 10, 10.1, 9.99, 10, 10, 10];
  const amt = [100, 100, 100, 100, 100, 50, 100, 40, 100, 100, 100];
  const r = M.volumeBottom(mk(price, amt), SMALL);
  assert.equal(r.chains.length, 2);
  assert.equal(r.chains[0].status, 'stab-failed'); assert.equal(r.chains[0].endDate, r.days[7].date);
  assert.equal(r.chains[1].shrinkDate, r.days[7].date); assert.equal(r.chains[1].shrinkClose, 9.99);
  assert.deepEqual(r.shrink.map((e) => e.trigger), [true, true]);
  assert.deepEqual(dates(r, r.stable), [10]);
  assert.equal(r.chains[0].stableDate, null, '失败链不得事后补记企稳');
});

test('重复触发：链进行中的连续缩量日只标缩量日、不开新链；每条链至多一次企稳与一次反弹', () => {
  // idx5、idx6、idx7 都是缩量（每日都 ≤ 此前 5 日最小值），收盘不跌 → 只有一条链
  const price = [10, 10, 10, 10, 10, 10, 10, 10, 10.2, 10.5, 10.6, 10.7];
  const amt = [100, 100, 100, 100, 100, 50, 40, 30, 100, 200, 300, 400];
  const r = M.volumeBottom(mk(price, amt), SMALL);
  assert.deepEqual(dates(r, r.shrink), [5, 6, 7]);
  assert.deepEqual(r.shrink.map((e) => e.trigger), [true, false, false]);
  assert.equal(r.chains.length, 1);
  assert.deepEqual(dates(r, r.stable), [8]);
  assert.deepEqual(dates(r, r.rebound), [9], '后续同样放量上涨的 idx10、idx11 不重复记反弹');
  assert.equal(r.counts.shrinkAll, 3); assert.equal(r.counts.shrinkTrigger, 1);
});

// ---------- 放量比较的数值稳定性（审核回归：均值刚好相等不得触发） ----------
// 默认参数、270 个有效行：第 0–253 行收盘 100、第 254 行起 101。成交额全相同时，第 250 行（并列不算更低）缩量触发，
// 第 253 行企稳，窗口 254..263；只有第 254 行收盘上涨，所以放量与否只取决于 amt[254] 与第 234–253 行均值的比较。
function eqCase(amtFn) {
  const price = Array.from({ length: 270 }, (_, i) => (i < 254 ? 100 : 101));
  const amt = Array.from({ length: 270 }, (_, i) => amtFn(i));
  return M.volumeBottom(mk(price, amt));
}
test('数值稳定：成交额持续为同一小数（如 15000.01 亿元），第 254 行刚好等于均值 → 不触发放量反弹', () => {
  for (const v of [15000.01, 0.1, 1234.57, 9999.99, 18463.61, 0.3]) {
    const r = eqCase(() => v);
    // 第 263 行链窗口失效，同日仍为缩量日（并列）→ 按规则当日重新起链
    assert.deepEqual(dates(r, r.shrink.filter((e) => e.trigger)), [250, 263], String(v));
    assert.deepEqual(dates(r, r.stable), [253, 266], String(v) + '（第二条链 263 起、266 企稳，此后收盘持平也不触发）');
    assert.equal(r.rebound.length, 0, v + '：等于均值不是严格高于');
    assert.equal(r.chains[0].status, 'expired', String(v));
    assert.equal(r.chains[0].endDate, r.days[263].date);
  }
});

test('数值稳定：混合小数窗口均值恰等于当日成交额 → 不触发（旧前缀差算法此例算出 15000.029999999795 会误报）', () => {
  // 第 234–253 行 15000.01 / 15000.05 交替，精确均值 15000.03；更早的行 20000，使第 250 行仍为缩量触发
  const win = (i) => (i % 2 ? 15000.05 : 15000.01);
  const r = eqCase((i) => (i < 234 ? 20000 : i < 254 ? win(i) : 15000.03));
  assert.equal(dates(r, r.shrink.filter((e) => e.trigger))[0], 250);
  assert.equal(dates(r, r.stable)[0], 253);
  assert.equal(r.rebound.length, 0);
  assert.equal(r.chains[0].status, 'expired');
  // 低于均值 1 万元（1e-4 亿元，日线数据精度）同样不触发
  const lo = eqCase((i) => (i < 234 ? 20000 : i < 254 ? win(i) : 15000.0299));
  assert.equal(lo.rebound.length, 0);
});

test('数值稳定：真实微小超出（高于均值 1 万元 = 1e-4 亿元）仍能触发', () => {
  let r = eqCase((i) => (i === 254 ? 15000.0101 : 15000.01));
  assert.deepEqual(dates(r, r.rebound), [254]);
  close(r.rebound[0].avgAmt, 15000.01, 1e-6);
  const win = (i) => (i % 2 ? 15000.05 : 15000.01);
  r = eqCase((i) => (i < 234 ? 20000 : i < 254 ? win(i) : 15000.0301));
  assert.deepEqual(dates(r, r.rebound), [254]);
  close(r.rebound[0].avgAmt, 15000.03, 1e-6);
});

// ---------- 前瞻与末端 ----------
test('前瞻：按触发日收盘计涨跌与高水位最大回撤；超出末端不计入、记前瞻不足', () => {
  // L=1、q=10% → K=1：amt ≤ 前一日即缩量。idx1 缩量（5 ≤ 10），收盘路径 100 → 110 → 99 → 120
  const r = M.volumeBottom(mk([100, 100, 110, 99, 120], [10, 5, 6, 7, 8]), { lookback: 1, lowPct: 10, horizons: [1, 2, 3, 4] });
  assert.equal(r.shrink.length, 1);
  const f = r.shrink[0].forward;
  close(f[1].ret, 10); assert.equal(f[1].mdd, 0); assert.equal(f[1].endDate, r.days[2].date);
  close(f[2].ret, -1); close(f[2].mdd, (99 / 110 - 1) * 100);
  close(f[3].ret, 20); close(f[3].mdd, (99 / 110 - 1) * 100);
  assert.equal(f[4], null);
  const sm = r.summary.shrinkAll;
  assert.equal(sm[1].n, 1); close(sm[1].meanRet, 10); assert.equal(sm[1].winRate, 100);
  assert.equal(sm[4].n, 0); assert.equal(sm[4].pending, 1);
  assert.equal(sm[4].meanRet, null); assert.equal(sm[4].meanMdd, null); assert.equal(sm[4].winRate, null);
  assert.equal(r.summary.baseline[1].n, 3); assert.equal(r.summary.baseline[1].pending, 1);
  assert.equal(r.chains[0].status, 'stab-failed'); // idx3 99 < 100
});

// ---------- 未来函数 ----------
function lcg(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
function synth(n, seed) {
  const rnd = lcg(seed); const price = [], amt = []; let p = 1000, a = 5000;
  for (let i = 0; i < n; i++) {
    p *= 1 + (rnd() - 0.5) * 0.04; a *= Math.exp((rnd() - 0.5) * 0.5) * (a > 9000 ? 0.9 : a < 2000 ? 1.1 : 1);
    price.push(+p.toFixed(2)); amt.push(i === 420 || i === 421 ? null : +a.toFixed(1)); // 固定一段缺数
  }
  return mk(price, amt);
}
function truncate(s, m) {
  const o = Object.assign({}, s, { d: s.d.slice(0, m) });
  for (const f of FIELDS) o[f] = s[f].slice(0, m);
  return o;
}
// 事件在当时可确认的内容（不含前瞻结果、不含之后才会改变的链状态）
const evKey = (e) => JSON.stringify([e.date, e.close, e.amt, e.pct, e.threshold, e.trigger, e.shrinkDate, e.stableDate, e.prevClose, e.avgAmt, e.chainId]);
function assertPrefixInvariant(full, s, cut, opts) {
  const cutDate = s.d[cut - 1];
  const part = M.volumeBottom(truncate(s, cut), opts);
  const le = (list) => list.filter((e) => e.date <= cutDate).map(evKey);
  assert.deepEqual(part.shrink.map(evKey), le(full.shrink), 'shrink @' + cutDate);
  assert.deepEqual(part.stable.map(evKey), le(full.stable), 'stable @' + cutDate);
  assert.deepEqual(part.rebound.map(evKey), le(full.rebound), 'rebound @' + cutDate);
  assert.deepEqual(part.days.map((x) => JSON.stringify(x)), full.days.filter((x) => x.date <= cutDate).map((x) => JSON.stringify(x)), 'days @' + cutDate);
  // 已在截断点前结束的链完全一致；仍在进行的链只能是 pending
  const fullChains = full.chains.filter((c) => c.shrinkDate <= cutDate);
  assert.equal(part.chains.length, fullChains.length);
  part.chains.forEach((c, i) => {
    const fc = fullChains[i];
    assert.equal(c.shrinkDate, fc.shrinkDate);
    if (c.endDate) { assert.equal(c.status, fc.status); assert.equal(c.endDate, fc.endDate); }
    else assert.ok(/pending$/.test(c.status), c.status);
  });
  // anchor 参数与物理截断等价
  const anch = M.volumeBottom(s, Object.assign({}, opts, { anchor: cutDate }));
  assert.deepEqual(anch.rebound.map(evKey), part.rebound.map(evKey));
  assert.deepEqual(anch.summary, part.summary);
  return part;
}
test('无未来函数：合成序列任意截断，截断前事件与全量计算逐项相同；改动未来数据不影响过去', () => {
  const s = synth(900, 7);
  const full = M.volumeBottom(s);
  assert.ok(full.shrink.length > 20 && full.stable.length > 0, '合成序列应产生事件');
  for (let cut = 251; cut <= 900; cut += 13) assertPrefixInvariant(full, s, cut);
  // 把第 600 日之后的数据全部改掉：600 日及以前的信号不变
  const s2 = truncate(s, 900);
  for (let i = 600; i < 900; i++) { s2.price[i] = s2.price[i] * (i % 2 ? 0.5 : 1.7); s2.amt[i] = i % 3 ? 1 : 1e6; }
  const f2 = M.volumeBottom(s2), cutDate = s.d[599];
  const le = (list) => list.filter((e) => e.date <= cutDate).map(evKey);
  assert.deepEqual(le(f2.shrink), le(full.shrink));
  assert.deepEqual(le(f2.stable), le(full.stable));
  assert.deepEqual(le(f2.rebound), le(full.rebound));
});

test('前瞻末端：距末日不足 N 日的事件 forward[N] 为 null，pending 数与之相符', () => {
  const s = synth(700, 11), r = M.volumeBottom(s);
  const n = r.tradingDays;
  for (const key of ['shrinkAll', 'stable', 'rebound']) {
    const list = key === 'shrinkAll' ? r.shrink : r[key];
    for (const h of [5, 20, 60]) {
      const tail = list.filter((e) => e.idx + h > n - 1).length;
      assert.equal(r.summary[key][h].pending, tail, key + h);
      assert.equal(r.summary[key][h].n, list.length - tail);
      list.forEach((e) => assert.equal(e.forward[h] === null, e.idx + h > n - 1));
    }
  }
});

// ---------- 真实数据：独立朴素实现对拍 + 前缀不变 ----------
function loadBundle() {
  const p = path.join(DIR, 'data-bundle.js');
  if (!fs.existsSync(p)) return null;
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(p, 'utf8'), ctx);
  return ctx.window.PANO_DATA;
}
const DATA = loadBundle();
const REAL = DATA && DATA.indices.find((x) => x.code === '000985.SH');

// 朴素参考实现：直接按文字定义写，排序求第 K 小值做阈值、切片算前瞻，不复用被测代码
function naive(series) {
  const L = 250, K = 25, S = 3, W = 10, A = 20;
  const rows = series.d.map((d, i) => ({ d, c: series.price[i], a: series.amt[i] }))
    .filter((x) => typeof x.c === 'number' && x.c > 0)
    .map((x) => ({ d: x.d, c: x.c, a: typeof x.a === 'number' && x.a > 0 ? x.a : null }));
  const shrink = [], stable = [], rebound = [];
  let ch = null;
  for (let t = 0; t < rows.length; t++) {
    let isShrink = false;
    if (t >= L) {
      const win = rows.slice(t - L, t).map((x) => x.a);
      if (rows[t].a !== null && win.every((v) => v !== null)) {
        const th = win.slice().sort((x, y) => x - y)[K - 1];
        isShrink = rows[t].a <= th;
      }
    }
    if (ch && ch.ph === 'S') {
      if (rows[t].c < ch.c) ch = null;
      else if (++ch.k === S) { ch.ph = 'R'; ch.f = t; stable.push(rows[t].d); }
    } else if (ch && ch.ph === 'R') {
      const win = t >= A ? rows.slice(t - A, t).map((x) => x.a) : null;
      const ok = win && win.every((v) => v !== null) && rows[t].a !== null;
      // 精确比较：成交额按 6 位小数的十进制字符串转 BigInt（单位 1e-6 亿元），判定 a×A > Σ窗口
      const big = (v) => BigInt(v.toFixed(6).replace('.', ''));
      if (ok && rows[t].c > rows[t - 1].c && big(rows[t].a) * BigInt(A) > win.reduce((x, y) => x + big(y), 0n)) { rebound.push(rows[t].d); ch = null; }
      else if (t - ch.f === W) ch = null;
    }
    if (isShrink) { shrink.push([rows[t].d, !ch]); if (!ch) ch = { ph: 'S', c: rows[t].c, k: 0 }; }
  }
  return { shrink, stable, rebound, rows };
}

test('真实数据 000985.SH：与朴素参考实现逐事件一致，前瞻数值抽查一致', { skip: !REAL && '缺 data-bundle.js' }, () => {
  const r = M.volumeBottom(REAL), ref = naive(REAL);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.shrink.map((e) => [e.date, e.trigger]), ref.shrink);
  assert.deepEqual(r.stable.map((e) => e.date), ref.stable);
  assert.deepEqual(r.rebound.map((e) => e.date), ref.rebound);
  assert.ok(r.rebound.length > 0 && r.stable.length > 0);
  const idx = Object.fromEntries(ref.rows.map((x, i) => [x.d, i]));
  for (const e of r.rebound.concat(r.stable, r.shrink.filter((x, i) => i % 17 === 0))) {
    for (const h of [5, 20, 60]) {
      const i = idx[e.date];
      if (i + h >= ref.rows.length) { assert.equal(e.forward[h], null); continue; }
      const path_ = ref.rows.slice(i, i + h + 1).map((x) => x.c);
      let pk = -Infinity, mdd = 0;
      for (const c of path_) { pk = Math.max(pk, c); mdd = Math.min(mdd, (c / pk - 1) * 100); }
      close(e.forward[h].ret, (path_[h] / path_[0] - 1) * 100, 1e-9);
      close(e.forward[h].mdd, mdd, 1e-9);
    }
  }
});

test('真实数据 000985.SH：多个截断点前缀不变（无未来函数）', { skip: !REAL && '缺 data-bundle.js' }, () => {
  const full = M.volumeBottom(REAL);
  const n = REAL.d.length;
  for (const cut of [251, 260, 1000, 2500, 3333, 4100, 4800, 5200, n - 61, n - 7, n - 1]) assertPrefixInvariant(full, REAL, cut);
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
function loadEnv() {
  const win = { console, setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} };
  win.window = win; win.document = { createElement: makeEl, activeElement: null };
  vm.createContext(win);
  for (const f of ['analytics.js', 'detail.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), win, { filename: f });
  return win;
}
const W = loadEnv();
function renderWithChart(series, range) {
  const options = [];
  const origCreate = W.document.createElement;
  W.echarts = { init() { return { setOption(o) { options.push(o); }, dispose() {}, resize() {} }; } };
  W.document.createElement = function (tag) {
    const el = makeEl(tag);
    el.querySelector = function (sel) {
      const m = /data-pd-chart="(\w+)"/.exec(sel);
      const html = this.innerHTML;
      const at = m ? html.indexOf('data-pd-chart="' + m[1] + '"') : -1;
      if (at < 0) return null;
      const tagEnd = html.indexOf('>', at), tagStr = html.slice(html.lastIndexOf('<', at), tagEnd);
      const c = makeEl('div');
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
    return { html, options };
  } finally { W.document.createElement = origCreate; delete W.echarts; }
}

test('详情页：只在 000985.SH 的成交热度内挂量能见底观察；其他指数不显示', () => {
  const s = synth(700, 7); s.code = '000985.SH'; s.name = '中证全指';
  const { html, options } = renderWithChart(s, 'all');
  assert.match(html, /量能见底观察/);
  assert.match(html, /pd-grid-stack/);
  const turnAt = html.indexOf('<section class="pd-card pd-turn'), vbAt = html.indexOf('量能见底观察');
  assert.ok(turnAt >= 0 && vbAt > turnAt && vbAt < html.indexOf('</section>', turnAt), '挂在成交热度卡片内');
  assert.match(html, /规则定义与统计口径/);
  assert.match(html, /基准：全部可判定交易日/);
  assert.match(html, /无足够前瞻样本|前瞻不足/);
  const r = M.volumeBottom(s);
  // 成交热度卡的图：成交额为柱状（成交额页签的主图也叠加收盘点位，但成交额是折线）
  const turn = options.find((o) => (o.series || []).some((x) => x.id === 'amt' && x.type === 'bar') && (o.series || []).some((x) => x.id === 'price'));
  for (const [key, id] of [['shrinkAll', 'vb-shrink'], ['stable', 'vb-stable'], ['rebound', 'vb-rebound']]) {
    const ser = turn.series.find((x) => x.id === id);
    const list = key === 'shrinkAll' ? r.shrink : r[key];
    assert.deepEqual(Array.from(ser.data, (p) => p[0]), list.map((e) => e.date), id + ' 全部信号日期在“全部”区间上图');
    assert.equal(ser.yAxisIndex, 1);
  }
  const trig = turn.series.find((x) => x.id === 'vb-trigger');
  assert.deepEqual(Array.from(trig.data, (p) => p[0]), r.shrink.filter((e) => e.trigger).map((e) => e.date));
  // tooltip：信号散点只列与悬停日期同日的点
  const tip = turn.tooltip.formatter([
    { seriesId: 'amt', seriesName: '成交额', marker: '', value: ['2021-01-04', 100] },
    { seriesId: 'vb-rebound', seriesName: '放量反弹', marker: '', value: ['2021-01-05', 1000] },
    { seriesId: 'vb-stable', seriesName: '价格企稳', marker: '', value: ['2021-01-04', 999] }
  ]);
  assert.doesNotMatch(tip, /放量反弹/); assert.match(tip, /价格企稳（收盘 999/);

  const other = synth(700, 7); other.code = '000300.SH';
  const o = renderWithChart(other, 'all');
  assert.doesNotMatch(o.html, /量能见底观察/);
  assert.match(o.html, /pd-grid-even/);
  assert.ok(!o.options.some((op) => (op.series || []).some((x) => /^vb-/.test(String(x.id)))));
});

test('详情页：区间按钮只裁剪图上标注，信号统计用全部历史', () => {
  const s = synth(900, 7); s.code = '000985.SH';
  const a = renderWithChart(s, 'all'), b = renderWithChart(s, '1');
  const pick = (h) => h.slice(h.indexOf('全历史前瞻表现'), h.indexOf('放量反弹事件明细'));
  assert.equal(pick(a.html), pick(b.html));
  const shr = (opts) => opts.find((o) => (o.series || []).some((x) => x.id === 'vb-shrink')).series.find((x) => x.id === 'vb-shrink').data;
  assert.ok(shr(b.options).length <= shr(a.options).length);
  const start = M.sliceSeries(s, '1').d[0];
  assert.ok(shr(b.options).every((p) => p[0] >= start));
});

test('详情页：历史不足 250 日时显示明确空态，不画信号', () => {
  const s = synth(120, 3); s.code = '000985.SH';
  const { html, options } = renderWithChart(s, 'all');
  assert.match(html, /没有可判定的交易日/);
  // 成交热度卡的图：成交额为柱状（成交额页签的主图也叠加收盘点位，但成交额是折线）
  const turn = options.find((o) => (o.series || []).some((x) => x.id === 'amt' && x.type === 'bar') && (o.series || []).some((x) => x.id === 'price'));
  assert.ok(turn.series.filter((x) => /^vb-/.test(String(x.id))).every((x) => x.data.length === 0));
});
