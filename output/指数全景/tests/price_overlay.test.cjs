// 详情主图叠加收盘点位（右轴）回归：叠加范围、开关、跨页签/跨指数保持、稀疏与价格页签不叠、悬浮日期标注。
// 在 node:vm 中以最小 DOM stub 加载真实 analytics.js + position-math.js + detail.js；序列全部是测试 fixture（合成值）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DIR = path.join(__dirname, '..');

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
  for (const f of ['analytics.js', 'position-math.js', 'detail.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), win, { filename: f });
  return win;
})();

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
const DATES = dailyDates('2024-06-03', 600);
const PE_FROM = 100; // PE 晚于价格开始
const PE_TO = 580;   // PE 早于价格结束
function series(code, cols) {
  const s = { code, name: '测试', category: '核心宽基', description: '', sources: {}, warnings: [], market: 'A', d: DATES.slice() };
  for (const f of FIELDS) s[f] = DATES.map((d, i) => (cols[f] ? cols[f](i) : null));
  return s;
}
const price = (i) => 3000 + 300 * Math.sin(i / 40);
const S = series('000300.SH', {
  price, chg: () => 0.1,
  pe: (i) => (i >= PE_FROM && i <= PE_TO ? 12 + Math.sin(i / 30) : null),
  pb: (i) => 1.3 + i / 10000
});
const SPARSE = series('000905.SH', { price, pe: (i) => (i === DATES.length - 1 ? 22.1 : null) });

// 挂载并捕获每张图的 option；返回可继续点击的会话
function open(s, metric) {
  const charts = [];
  const origCreate = W.document.createElement;
  W.echarts = { init(el) { const c = { el, opt: null, setOption(o) { this.opt = o; }, dispose() {}, resize() {} }; charts.push(c); return c; } };
  W.document.createElement = function (tag) {
    const el = makeEl(tag);
    el.querySelector = function (sel) {
      const m = /data-pd-chart="(\w+)"/.exec(sel);
      if (!m || this.innerHTML.indexOf('data-pd-chart="' + m[1] + '"') < 0) return null;
      const c = makeEl('div'); c.key = m[1]; return c;
    };
    el.contains = () => true;
    return el;
  };
  const c = makeEl('div');
  W.PanoDetail.render(c, s, { metric, range: 'all' });
  const rootEl = c.children[0];
  const api = {
    html: () => rootEl.innerHTML,
    main: () => { const x = charts.filter((ch) => ch.el.key === 'main').pop(); return x && x.opt; },
    click(attr, value) {
      const btn = { getAttribute: (k) => (k === attr ? value : null) };
      const target = { closest: (sel) => (sel.indexOf(attr) >= 0 ? btn : null) };
      rootEl.listeners.click.forEach((f) => f({ target }));
    },
    close() { W.PanoDetail.dispose(); W.document.createElement = origCreate; delete W.echarts; }
  };
  return api;
}
function mainSection(html) {
  const i = html.indexOf('class="pd-card pd-main');
  assert.ok(i >= 0, '找不到主卡');
  return html.slice(i, html.indexOf('</section>', i));
}
function priceSeries(opt) { return opt.series.find((x) => x.id === 'price'); }

test('PE 页签：主图叠加收盘点位于右轴，价格只取 PE 有数据的日期段，分位带仍在 PE 轴', () => {
  const v = open(S, 'pe');
  try {
    const opt = v.main();
    assert.ok(Array.isArray(opt.yAxis) && opt.yAxis.length === 2, '双纵轴');
    assert.equal(opt.yAxis[1].position, 'right');
    assert.equal(opt.yAxis[1].splitLine.show, false, '右轴不画网格线');
    assert.equal(opt.series[0].id, 'pe');
    assert.ok(opt.series[0].markArea, '20/80 分位带保留在 PE 系列');
    assert.ok(!opt.series[0].yAxisIndex, 'PE 在左轴');
    const p = priceSeries(opt);
    assert.ok(p, '有收盘点位系列');
    assert.equal(p.name, '收盘点位');
    assert.equal(p.yAxisIndex, 1);
    assert.equal(p.data[0][0], DATES[PE_FROM], '价格从 PE 首个观测日开始');
    assert.equal(p.data[p.data.length - 1][0], DATES[PE_TO], '价格到 PE 最后观测日为止');
    assert.equal(p.data.length, PE_TO - PE_FROM + 1);
    assert.ok(opt.grid.right >= 40, '给右轴留出标签空间');
    const main = mainSection(v.html());
    assert.match(main, /data-pd-overlay="price"[^>]*aria-pressed="true"/);
    assert.match(main, /收盘点位（右轴）/);
  } finally { v.close(); }
});

test('价格/PE 页签同样叠加收盘点位', () => {
  const v = open(S, 'profitExp');
  try {
    const p = priceSeries(v.main());
    assert.ok(p && p.yAxisIndex === 1);
  } finally { v.close(); }
});

test('收盘点位页签本身不叠加、不显示开关', () => {
  const v = open(S, 'price');
  try {
    const opt = v.main();
    assert.ok(!Array.isArray(opt.yAxis) || opt.yAxis.length === 1);
    assert.equal(opt.series.length, 1);
    assert.doesNotMatch(v.html(), /data-pd-overlay/);
  } finally { v.close(); }
});

test('单期 PE 不出主图，也不显示叠加开关', () => {
  const v = open(SPARSE, 'pe');
  try {
    assert.equal(v.main(), undefined);
    assert.doesNotMatch(v.html(), /data-pd-overlay/);
  } finally { v.close(); }
});

test('开关：点击后隐藏价格线；切换页签与换指数后保持关闭；再点恢复', () => {
  let v = open(S, 'pe');
  try {
    v.click('data-pd-overlay', 'price');
    let opt = v.main();
    assert.equal(priceSeries(opt), undefined, '关闭后无价格系列');
    assert.ok(!Array.isArray(opt.yAxis) || opt.yAxis.length === 1, '关闭后单轴');
    assert.match(mainSection(v.html()), /data-pd-overlay="price"[^>]*aria-pressed="false"/);
    v.click('data-pd-metric', 'pb');
    assert.equal(priceSeries(v.main()), undefined, '换页签保持关闭');
  } finally { v.close(); }
  v = open(S, 'pb');
  try {
    assert.equal(priceSeries(v.main()), undefined, '换指数（重新渲染）保持关闭');
    v.click('data-pd-overlay', 'price');
    assert.ok(priceSeries(v.main()), '再点恢复叠加');
  } finally { v.close(); }
});

test('悬浮：周频指标在非披露日只吸附到价格时，仍列出截至当日最近一次观测并注明其日期', () => {
  const WK = series('000300.SH', { price, eps: (i) => (i % 5 === 0 ? 0.8 + i / 1000 : null) });
  const v = open(WK, 'eps');
  try {
    const opt = v.main();
    const fmt = opt.tooltip.formatter;
    const tip = fmt([{ seriesId: 'price', seriesName: '收盘点位', marker: '', value: [DATES[203], 3100] }]);
    assert.ok(tip.startsWith(DATES[203]), '标题仍是悬停日：' + tip);
    assert.ok(tip.includes(opt.series[0].name + '：'), '列出指标：' + tip);
    assert.ok(tip.includes('（' + DATES[200] + '）'), '注明指标观测日：' + tip);
    assert.ok(tip.indexOf(opt.series[0].name) < tip.indexOf('收盘点位'), '指标在前、价格在后');
    // 只吸附到指标、价格当天也有：不注明日期
    const tip2 = fmt([{ seriesId: 'eps', seriesName: opt.series[0].name, marker: '', value: [DATES[200], 1] }]);
    assert.ok(tip2.includes('收盘点位：') && !tip2.includes('（' + DATES[200] + '）'), tip2);
  } finally { v.close(); }
});

test('悬浮：同日不标日期；收盘点位取到不同日期的观测时注明其日期', () => {
  const v = open(S, 'pe');
  try {
    const fmt = v.main().tooltip.formatter;
    const pe = { seriesId: 'pe', seriesName: '市盈率 PE', marker: '', value: [DATES[200], 12.5] };
    const same = fmt([pe, { seriesId: 'price', seriesName: '收盘点位', marker: '', value: [DATES[200], 3100] }]);
    assert.match(same, /收盘点位：/);
    assert.doesNotMatch(same, /（\d{4}-\d{2}-\d{2}）/);
    const diff = fmt([pe, { seriesId: 'price', seriesName: '收盘点位', marker: '', value: [DATES[199], 3100] }]);
    assert.ok(diff.includes('收盘点位：') && diff.includes('（' + DATES[199] + '）'), diff);
  } finally { v.close(); }
});
