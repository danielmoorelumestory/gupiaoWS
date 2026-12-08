/*
 * 指数全景 · 位置全景数学模块 PanoPositionMath
 * 普通 script（window.PanoPositionMath）与 CommonJS（module.exports = {build, deriveRatio}）双用，无依赖。
 * 只读输入，不修改原 series。
 *
 * 口径：
 * - 输入 series.d 为 ISO 日期（升序），各字段数组与 d 按索引对齐；非有限数一律视为无观测。
 * - build 输出 anchor（为空取 d 的最后日期）往前 10 个日历年的展示区间（两端含；2-29 回退到非闰年取 2-28）。
 *   3/5/10 年滚动历史分位的窗口可回看展示起点之前的数据（计算取 anchor 往前 20 个日历年，
 *   足够覆盖展示起点的 10 年窗口），使展示区间内每天都按完整窗口计算；数据不足窗口长度时按已有观测计算。
 * - 分位 = 窗口内有效观测中 <= 当日值的个数 / 窗口有效观测数 * 100，含观测日本身，保留 1 位小数。
 *   窗口为 [t - 365.25*年, t] 天；窗口内至少 20 个有效观测，且首末有效观测相隔 >= 45 天才给值。
 *   只在该字段当日有真实观测时给值，不前填。
 * - 例外：来源声明 PE 为周频（sources.pe 或 availability.pe 的 frequency 为 weekly）时，两次实测之间的交易日
 *   按最近一次实测值随收盘价同比例估算（PE_t = PE_a × 收盘_t ÷ 收盘_a，即假设盈利在两次实测间不变），
 *   估算值参与分位，metrics.pe.est 标出估算日。估算起点当天须有收盘价；两次实测相隔超过 16 天
 *   （春节长假最长 15 天）不估算；最后一次实测之后不往外推，最新值仍是实测。价格/PE 只用实测 PE。
 * - 另附按周结果 weekly 与按月结果 monthly（页面「按周」「按月」显示）：周按周一至周日、月按自然月分期，
 *   每期一个点，各字段取期内实际观测的平均值（成交额、换手率即日均，不是合计；周频 PE、周频每股盈利等
 *   每期只有一个观测时直接用该值），价格/PE 取期内逐日价格/PE 的平均；不估算。算分位时相对差 1e-12 以内的值
 *   视为相同，免得观测个数不同的相同均值因浮点误差排出不同分位。点记在期内最后一个交易日（有正收盘价的日子；
 *   期内没有收盘价时取最后一个有观测的日子，当期未结束即最新一天），starts 记期内第一个交易日，
 *   ends 记期内最后一个有观测的日子（可晚于点的日期，如周六的 PE 实测）；各字段另记期内自己的首末观测日
 *   与观测个数（metrics[k].spans）。分位按每期一个点的序列计算。
 * - 用 Fenwick 树配合双指针滑窗，每种窗口宽度对整列排序一次，复杂度 O(n log n)。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PanoPositionMath = api;
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var METRIC_KEYS = ['price', 'pe', 'eps', 'amt', 'volume', 'mcap', 'turn', 'profitExp'];
  // [xKey, yKey]
  var PAIRS = [['pe', 'amt'], ['pe', 'turn'], ['pe', 'price'], ['amt', 'turn']];
  var HISTORY_YEARS = 10;
  var WINDOWS = [3, 5, 10];
  // 计算回看：展示区间 + 最长窗口
  var LOOKBACK_YEARS = HISTORY_YEARS + WINDOWS[WINDOWS.length - 1];
  var DAYS_PER_YEAR = 365.25;
  var MIN_POINTS = 20;
  var MIN_SPAN_DAYS = 45;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var MAX_ESTIMATE_GAP_DAYS = 16;

  function num(v) {
    return typeof v === 'number' && isFinite(v) ? v : null;
  }

  function isLeap(y) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  }

  function daysInMonth(y, m) {
    return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }

  // 'YYYY-MM-DD' -> {y,m,d}；格式或日历非法返回 null
  function parseDate(s) {
    if (typeof s !== 'string') return null;
    var m = DATE_RE.exec(s);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (y < 1000 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d };
  }

  // 自 1970-01-01 起的天数（UTC，无时区漂移）
  function dayNumberOf(p) {
    return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
  }

  function dayNumber(iso) {
    var p = parseDate(iso);
    return p ? dayNumberOf(p) : null;
  }

  // 日历年回退：2024-02-29 回退 10 年 -> 2014-02-28
  function minusYearsDay(p, years) {
    var y = p.y - years;
    return dayNumberOf({ y: y, m: p.m, d: Math.min(p.d, daysInMonth(y, p.m)) });
  }

  function fieldArray(series, key) {
    return series && Array.isArray(series[key]) ? series[key] : [];
  }

  /**
   * 价格/PE：与 series.d 对齐。只用同日正收盘点位与非零有限 PE；负 PE 保留（结果为负），
   * 比值溢出为无穷时记 null，其他情况 null。
   */
  function deriveRatio(series) {
    var d = series && Array.isArray(series.d) ? series.d : [];
    var price = fieldArray(series, 'price');
    var pe = fieldArray(series, 'pe');
    var out = new Array(d.length);
    for (var i = 0; i < d.length; i++) {
      var p = num(price[i]);
      var e = num(pe[i]);
      var r = null;
      if (p !== null && p > 0 && e !== null && e !== 0) {
        r = p / e;
        if (!isFinite(r)) r = null;
      }
      out[i] = r;
    }
    return out;
  }

  // 来源声明的频率（sources 优先，其次 availability），小写；无声明为 ''
  function declaredFrequency(series, key) {
    var src = series && series.sources && series.sources[key];
    var av = series && series.availability && series.availability[key];
    return String((src && src.frequency) || (av && av.frequency) || '').toLowerCase();
  }

  /**
   * 周频 PE 的估算：values/price/days 按日期升序对齐（price 已剔除非正值）。
   * 返回 {values, est}：实测日原值，两次实测之间的交易日 = 最近一次「当天有收盘价且非零」的实测 × 收盘比；
   * 该起点到下一次实测相隔超过 MAX_ESTIMATE_GAP_DAYS 天、或最后一次实测之后，保持 null。
   */
  function estimateByPrice(values, price, days) {
    var n = values.length, out = values.slice(), est = new Array(n);
    var next = new Array(n), nx = -1, t;
    for (t = n - 1; t >= 0; t--) { next[t] = nx; if (values[t] !== null) nx = t; }
    var a = -1;
    for (t = 0; t < n; t++) {
      est[t] = false;
      if (values[t] !== null) {
        if (price[t] !== null && values[t] !== 0) a = t;
        continue;
      }
      if (a < 0 || price[t] === null || next[t] < 0 || days[next[t]] - days[a] > MAX_ESTIMATE_GAP_DAYS) continue;
      out[t] = values[a] * price[t] / price[a];
      est[t] = true;
    }
    return { values: out, est: est };
  }

  // 升序数组中 <= v 的元素个数
  function countAtMost(arr, v) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] <= v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /**
   * 滚动历史分位。days 为升序天数，values 与之对齐（null = 无观测）。
   * 返回与 values 对齐的数组，无观测或样本不足处为 null。
   * tol 给出时，窗口内不超过「当值 + tol × |当值|」的观测都算作 <= 当值（按周/按月用 1e-12：观测个数不同的
   * 均值只差浮点误差时并列）；只与该点自己窗口内的观测比较，后来的数据不改变历史分位。不给按原值严格比较。
   */
  function rollingPercentile(days, values, years, tol) {
    var n = values.length;
    var out = new Array(n);
    var i;
    for (i = 0; i < n; i++) out[i] = null;

    var obsPos = [], obsDay = [], obsVal = [];
    for (i = 0; i < n; i++) {
      if (values[i] !== null) {
        obsPos.push(i);
        obsDay.push(days[i]);
        obsVal.push(values[i]);
      }
    }
    var m = obsVal.length;
    if (m < MIN_POINTS) return out;

    // 坐标压缩：整列只排序一次。rank 为值在去重升序表中的名次（1 起）；
    // limit 为不超过「值 + tol×|值|」的去重值个数，计数时取 <= limit 的窗口观测（tol 为 0 时即 rank）
    var sorted = obsVal.slice().sort(function (a, b) { return a - b; });
    var uniq = [];
    for (i = 0; i < m; i++) {
      if (i === 0 || sorted[i] !== sorted[i - 1]) uniq.push(sorted[i]);
    }
    var size = uniq.length;
    var rank = new Int32Array(m), limit = new Int32Array(m);
    for (i = 0; i < m; i++) {
      rank[i] = countAtMost(uniq, obsVal[i]);
      limit[i] = tol ? countAtMost(uniq, obsVal[i] + tol * Math.abs(obsVal[i])) : rank[i];
    }

    var tree = new Int32Array(size + 1);
    function add(r, delta) {
      for (; r <= size; r += r & -r) tree[r] += delta;
    }
    function countUpTo(r) {
      var s = 0;
      for (; r > 0; r -= r & -r) s += tree[r];
      return s;
    }

    var width = DAYS_PER_YEAR * years;
    var left = 0;
    for (var j = 0; j < m; j++) {
      add(rank[j], 1);
      while (obsDay[j] - obsDay[left] > width) {
        add(rank[left], -1);
        left++;
      }
      var count = j - left + 1;
      if (count >= MIN_POINTS && obsDay[j] - obsDay[left] >= MIN_SPAN_DAYS) {
        out[obsPos[j]] = Math.round(countUpTo(limit[j]) * 1000 / count) / 10;
      }
    }
    return out;
  }

  function emptyResult() {
    var metrics = {};
    METRIC_KEYS.forEach(function (key) {
      metrics[key] = { values: [], p3: [], p5: [], p10: [], latestIndex: -1 };
    });
    return {
      dates: [],
      metrics: metrics,
      quadrants: PAIRS.map(function (pair) { return { xKey: pair[0], yKey: pair[1], points: [] }; })
    };
  }

  var AGG_KEYS = ['price', 'pe', 'eps', 'amt', 'volume', 'mcap', 'turn'];   // price 须在第一个（列 0 只计正值、定交易日）

  // 期序号：周以周一为一周起点（1970-01-01 为周四，日序号 +3 后整除 7）；月为自然月
  function periodOf(p, unit) {
    return unit === 'month' ? p.y * 12 + p.m - 1 : Math.floor((dayNumberOf(p) + 3) / 7);
  }

  /**
   * 按周/按月汇总（位置全景「按周」「按月」显示）：只用 lastDay（含）及之前的行，按期分组，
   * 每期每字段取实际观测的平均值（收盘点位只取正值；只有一个观测即该值），价格/PE 取期内逐日比值
   * （deriveRatio）的平均。期内一个观测都没有的期跳过。返回 {series, ratio}：series 的 d 为期内最后一个
   * 交易日（有正收盘价；没有则取最后一个有观测的日子），starts 为第一个，ends 为期内最后一个有观测的日子，各字段为期均值，
   * spans[k] 为该字段期内 [首个观测日, 末个观测日, 观测个数]（无观测为 null），不带来源声明；
   * ratio 与 series.d 对齐。
   */
  function aggregate(series, unit, lastDay) {
    var d = Array.isArray(series.d) ? series.d : [];
    var ratio = deriveRatio(series), src = {};
    AGG_KEYS.forEach(function (k) { src[k] = fieldArray(series, k); });
    var rows = [], ascending = true, i;
    for (i = 0; i < d.length; i++) {
      var p = parseDate(d[i]);
      if (!p) continue;
      var day = dayNumberOf(p);
      if (day > lastDay) continue;
      if (rows.length && day < rows[rows.length - 1].day) ascending = false;
      rows.push({ idx: i, day: day, key: periodOf(p, unit) });
    }
    if (!ascending) rows.sort(function (a, b) { return a.day - b.day || a.idx - b.idx; });
    // 列下标 0..5 为 AGG_KEYS，6 为价格/PE；price 只计正值
    var cols = AGG_KEYS.map(function (k) { return src[k]; }).concat([ratio]);
    var nc = cols.length, sum = new Array(nc), cnt = new Array(nc), c;
    var colKeys = AGG_KEYS.concat('profitExp'), lo = new Array(nc), hi = new Array(nc);
    var out = { d: [], starts: [], ends: [], spans: {} }, outRatio = [];
    AGG_KEYS.forEach(function (k) { out[k] = []; });
    colKeys.forEach(function (k) { out.spans[k] = []; });
    for (var g = 0; g < rows.length;) {
      var h = g, first = -1, last = -1, firstTrade = -1, lastTrade = -1;
      while (h < rows.length && rows[h].key === rows[g].key) h++;
      for (c = 0; c < nc; c++) { sum[c] = 0; cnt[c] = 0; lo[c] = -1; hi[c] = -1; }
      for (var t = g; t < h; t++) {
        var idx = rows[t].idx, seen = false;
        for (c = 0; c < nc; c++) {
          var v = num(cols[c][idx]);
          if (v === null || (c === 0 && v <= 0)) continue;
          sum[c] += v; cnt[c]++; seen = true;
          if (lo[c] < 0) lo[c] = idx;
          hi[c] = idx;
          if (c === 0) { if (firstTrade < 0) firstTrade = idx; lastTrade = idx; }
        }
        if (seen) { if (first < 0) first = idx; last = idx; }
      }
      if (first >= 0) {
        out.d.push(d[lastTrade >= 0 ? lastTrade : last]);
        out.starts.push(d[firstTrade >= 0 ? firstTrade : first]);
        out.ends.push(d[last]);
        for (c = 0; c < nc; c++) {
          var mean = cnt[c] ? sum[c] / cnt[c] : null;
          if (c < AGG_KEYS.length) out[AGG_KEYS[c]].push(mean); else outRatio.push(mean);
          out.spans[colKeys[c]].push(cnt[c] ? [d[lo[c]], d[hi[c]], cnt[c]] : null);
        }
      }
      g = h;
    }
    return { series: out, ratio: outRatio };
  }

  /**
   * build(series, anchor)
   * anchor：'YYYY-MM-DD'；null/undefined/'' 时取数据最后日期；其他非法值抛 RangeError。
   * 返回 {dates, metrics:{[key]:{values,p3,p5,p10,latestIndex}}, quadrants:[{xKey,yKey,points}]}。
   * dates 与各数组只含展示区间（最近 10 年）；分位计算可用展示起点之前最多 10 年的观测。
   * latestIndex 是该字段展示区间内最后一个真实观测在 dates 中的位置，没有观测为 -1；
   * 当前分位读 p3/p5/p10[latestIndex]，日期读 dates[latestIndex]（可能早于 dates 末日）。
   * quadrants 点为 [xPct, yPct, date, xRaw, yRaw]，取两字段同一天都有 3 年分位的日期，按日期升序。
   * 周频 PE 估算后 metrics.pe 多一个 est（与 dates 对齐的布尔数组，真为按收盘价估算），见文件头口径。
   * 另附 weekly 与 monthly：按周/按月汇总（aggregate）后同样计算的结果，结构相同、不估算、不再嵌套，
   * 与按天使用同一锚点（未给锚点时取按天的末日），展示区间一致；多带 unit（'week'/'month'）、
   * starts（与 dates 对齐，期内第一个交易日）与 ends（与 dates 对齐，期内最后一个有观测的日子，可晚于点的日期），
   * 各 metrics[k] 多 spans（与 dates 对齐，该字段期内 [首个观测日, 末个观测日, 观测个数] 或 null），
   * 象限点多第 6、7 项为该期的 starts 与 ends；分位比较时相对差 1e-12 以内视为相同。汇总后没有数据时不附。
   */
  function build(series, anchor) {
    var weeklyPe = declaredFrequency(series, 'pe') === 'weekly';
    var out = buildCore(series, anchor, { estimatePe: weeklyPe });
    if (out.dates.length) {
      var end = anchor || out.dates[out.dates.length - 1];
      [['week', 'weekly'], ['month', 'monthly']].forEach(function (u) {
        var agg = aggregate(series, u[0], dayNumber(end));
        var r = buildCore(agg.series, end, { ratio: agg.ratio, tieTolerance: 1e-12 });
        if (!r.dates.length) return;
        r.unit = u[0];
        out[u[1]] = r;
      });
    }
    return out;
  }

  function buildCore(series, anchor, opts) {
    opts = opts || {};
    var d = series && Array.isArray(series.d) ? series.d : [];

    // 合法日期的行；输入应已升序，若不是则按日期稳定排序
    var rows = [];
    var ascending = true;
    for (var i = 0; i < d.length; i++) {
      var dn = dayNumber(d[i]);
      if (dn === null) continue;
      if (rows.length && dn < rows[rows.length - 1].day) ascending = false;
      rows.push({ idx: i, day: dn });
    }
    if (!ascending) {
      rows.sort(function (a, b) { return a.day - b.day || a.idx - b.idx; });
    }

    var anchorParts;
    if (anchor === undefined || anchor === null || anchor === '') {
      if (!rows.length) return emptyResult();
      anchorParts = parseDate(d[rows[rows.length - 1].idx]);
    } else {
      anchorParts = parseDate(anchor);
      if (!anchorParts) throw new RangeError('anchor 需为有效 ISO 日期 YYYY-MM-DD：' + String(anchor));
    }
    var endDay = dayNumberOf(anchorParts);
    var startDay = minusYearsDay(anchorParts, HISTORY_YEARS);
    var calcStartDay = minusYearsDay(anchorParts, LOOKBACK_YEARS);

    // sel/days：计算区间（含回看）；off 起为展示区间
    // starts/spans：按周/按月汇总时与 d 对齐的期首日与各字段期内首末观测，shown 为展示区间的期首日
    var starts = Array.isArray(series.starts) ? series.starts : null;
    var spans = series.spans || null;
    var ends = Array.isArray(series.ends) ? series.ends : null;
    var sel = [], days = [], dates = [], shown = [], off = -1;
    for (var k = 0; k < rows.length; k++) {
      var r = rows[k];
      if (r.day >= calcStartDay && r.day <= endDay) {
        if (off < 0 && r.day >= startDay) off = sel.length;
        sel.push(r.idx);
        days.push(r.day);
        if (r.day >= startDay) { dates.push(d[r.idx]); if (starts) shown.push(starts[r.idx]); }
      }
    }
    if (!dates.length) return emptyResult();

    var ratio = opts.ratio || deriveRatio(series);
    var metrics = {};
    var calc = {};   // 计算区间（含回看）的原值，供周频 PE 估算取收盘价
    METRIC_KEYS.forEach(function (key) {
      var src = key === 'profitExp' ? ratio : fieldArray(series, key);
      var all = new Array(sel.length);
      for (var t = 0; t < sel.length; t++) {
        all[t] = num(src[sel[t]]);
        if (key === 'price' && all[t] <= 0) all[t] = null;
      }
      calc[key] = all;
      var est = null;
      if (key === 'pe' && opts.estimatePe) {
        var filled = estimateByPrice(all, calc.price, days);   // METRIC_KEYS 中 price 在 pe 之前
        all = filled.values;
        est = filled.est.slice(off);
      }
      var values = all.slice(off);
      var latestIndex = -1;
      for (var u = 0; u < values.length; u++) {
        if (values[u] !== null) latestIndex = u;
      }
      metrics[key] = { values: values, latestIndex: latestIndex };
      if (est) metrics[key].est = est;
      if (spans) metrics[key].spans = sel.slice(off).map(function (idx) { return spans[key][idx]; });
      WINDOWS.forEach(function (years) {
        metrics[key]['p' + years] = rollingPercentile(days, all, years, opts.tieTolerance).slice(off);
      });
    });

    var quadrants = PAIRS.map(function (pair) {
      var x = metrics[pair[0]], y = metrics[pair[1]];
      var points = [];
      for (var t = 0; t < dates.length; t++) {
        if (x.p3[t] !== null && y.p3[t] !== null) {
          var pt = [x.p3[t], y.p3[t], dates[t], x.values[t], y.values[t]];
          if (starts) pt.push(shown[t]);
          if (starts && ends) pt.push(ends[sel[off + t]]);
          points.push(pt);
        }
      }
      return { xKey: pair[0], yKey: pair[1], points: points };
    });

    var result = { dates: dates, metrics: metrics, quadrants: quadrants };
    if (starts) result.starts = shown;
    if (starts && ends) result.ends = sel.slice(off).map(function (idx) { return ends[idx]; });
    return result;
  }

  // ---- 视图状态纯函数：总时段区间、裁剪、高亮段状态、存储校验 ----
  var MAX_SEGMENTS = 6;
  // 总时段预设天数，0 = 全部
  var SPANS = [30, 91, 183, 365, 1096, 1826, 0];

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function isoOfDay(dn) {
    var t = new Date(dn * 86400000);
    return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
  }

  /** 预设总时段：0 -> 两端 null；否则 to=lastDate，from=lastDate 往前 spanDays 天（UTC 日历日）。 */
  function presetRange(lastDate, spanDays) {
    if (!spanDays) return { from: null, to: null };
    var dn = dayNumber(lastDate);
    if (dn === null) return { from: null, to: null };
    return { from: isoOfDay(dn - spanDays), to: lastDate };
  }

  /**
   * 象限总时段用：按 point[2]（ISO 日期，按周/按月为期内最后一个交易日）闭区间筛选；from/to 为 null 或空串表示不限。
   * 按周/按月的点带第 7 项（期内最后一个有观测的日子，如周六的 PE 实测）时，止日按它判断，不带进止日之后的数据。
   */
  function clipPoints(points, from, to) {
    return points.filter(function (p) {
      return (!from || p[2] >= from) && (!to || (p.length > 6 ? p[6] : p[2]) <= to);
    });
  }

  /**
   * 时间段高亮用：点所代表的日期区间与 [from, to] 有交集即计入。按天的点区间就是 point[2] 当天；
   * 按周/按月的点带第 6、7 项（期内第一个交易日、最后一个有观测的日子），区间为 [point[5], point[6]]。
   * from/to 为空表示不限。
   */
  function overlapPoints(points, from, to) {
    return points.filter(function (p) {
      return (!from || (p.length > 6 ? p[6] : p[2]) >= from) && (!to || (p.length > 5 ? p[5] : p[2]) <= to);
    });
  }

  /** 高亮段状态：任一端缺失/非法 incomplete；起日晚于止日 reversed；否则 ok。 */
  function segmentStatus(seg) {
    var a = seg ? dayNumber(seg.from) : null;
    var b = seg ? dayNumber(seg.to) : null;
    if (a === null || b === null) return 'incomplete';
    return a > b ? 'reversed' : 'ok';
  }

  function cleanDate(s) {
    return typeof s === 'string' && DATE_RE.test(s) ? s : '';
  }

  /** 最小未被占用的色位（忽略 c<0 的项）；用满返回 MAX_SEGMENTS。 */
  function freeColorSlot(segs) {
    var used = {};
    segs.forEach(function (g) { if (g.c >= 0) used[g.c] = true; });
    for (var k = 0; k < MAX_SEGMENTS; k++) if (!used[k]) return k;
    return MAX_SEGMENTS - 1;
  }

  /** 新高亮段默认区间：止日取总时段止日（无则末日）并钳到数据范围；起日=止日前30天，且不早于总时段起日和数据首日。 */
  function defaultSegment(range, firstDate, lastDate) {
    var to = (range && range.to) || lastDate || '';
    if (lastDate && to > lastDate) to = lastDate;
    if (firstDate && to < firstDate) to = firstDate;
    var dn = dayNumber(to);
    var from = dn === null ? '' : isoOfDay(dn - 30);
    if (range && range.from && range.from > from) from = range.from;
    if (firstDate && from < firstDate) from = firstDate;
    return { from: from, to: to };
  }

  /** 以 date（精确命中，否则取不晚于它的最后一个交易日；早于首日取首日）为中心，前后各 n 个交易日的起止；无效输入返回 null。 */
  function tradingWindow(dates, date, n) {
    if (!Array.isArray(dates) || !dates.length || typeof date !== 'string' || !DATE_RE.test(date)) return null;
    var i = 0;
    for (var k = 0; k < dates.length; k++) {
      if (dates[k] <= date) i = k; else break;
    }
    return { from: dates[Math.max(0, i - n)], to: dates[Math.min(dates.length - 1, i + n)] };
  }

  /**
   * 闭区间 [from, to] 内的分位统计：末个非空分位及日期、区间最小/最大；段无效或区间内无数据返回 null。dates 升序。
   * 给 starts/ends（按周/按月，与 dates 对齐的期内第一个交易日、最后一个有观测的日子）时，该期
   * [starts[i], ends[i]] 与区间有交集即计入（同 overlapPoints），此时 endDate 为与区间相交的最后一期的日期（可晚于 to）。
   */
  function segmentStat(dates, pcts, from, to, starts, ends) {
    if (!Array.isArray(dates) || !Array.isArray(pcts)) return null;
    if (segmentStatus({ from: from, to: to }) !== 'ok') return null;
    var end = null, endDate = null, min = Infinity, max = -Infinity;
    for (var i = 0; i < dates.length; i++) {
      if ((ends ? ends[i] : dates[i]) < from) continue;
      if ((starts ? starts[i] : dates[i]) > to) break;
      var v = pcts[i];
      if (typeof v !== 'number' || !isFinite(v)) continue;
      end = v; endDate = dates[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return end === null ? null : { end: end, endDate: endDate, min: min, max: max };
  }

  /**
   * 统一分位段列格子文字：段末分位保留 1 位小数，括号内为段内最低–最高，向外取整（最低向下、最高向上），
   * 保证段末值落在括号范围内；段内只有一个值（最低=最高）不加括号；stat 为 null 显示「—」。
   */
  function segmentCellText(stat) {
    if (!stat) return '—';
    var text = stat.end.toFixed(1) + '%';
    var lo = Math.floor(stat.min), hi = Math.ceil(stat.max);
    // 取整后相等（只在最低=最高且为整数时出现）或段内最低=最高（如段内只有一个值）都不加括号
    if (lo === hi || stat.min === stat.max) return text;
    return text + ' (' + lo + '–' + hi + ')';
  }

  /** 把两个时间戳（顺序不限）换成升序 times 中的首末下标；范围内没有点返回 null。 */
  function indexRange(times, a, b) {
    if (!Array.isArray(times) || !times.length) return null;
    var lo = Math.min(a, b), hi = Math.max(a, b), from = -1, to = -1;
    for (var i = 0; i < times.length; i++) {
      if (from < 0 && times[i] >= lo) from = i;
      if (times[i] <= hi) to = i;
    }
    return from < 0 || to < 0 || from > to ? null : { from: from, to: to };
  }

  /** 校验本地存储里读出的视图状态，非法部分回落默认值。 */
  function normalizeView(raw) {
    var o = raw && typeof raw === 'object' ? raw : {};
    var span = o.span;
    if (span !== 'custom' && SPANS.indexOf(span) < 0) span = 1096;
    var c = o.custom && typeof o.custom === 'object' ? o.custom : {};
    var segs = [];
    if (Array.isArray(o.segments)) {
      for (var i = 0; i < o.segments.length && segs.length < MAX_SEGMENTS; i++) {
        var s = o.segments[i];
        if (s && typeof s === 'object') segs.push({ from: cleanDate(s.from), to: cleanDate(s.to), c: s.c });
      }
    }
    // 色位 c：0..MAX-1 的整数且不重复；否则按顺序补最小空闲色位
    var used = {};
    segs.forEach(function (g) {
      if (typeof g.c === 'number' && g.c % 1 === 0 && g.c >= 0 && g.c < MAX_SEGMENTS && !used[g.c]) used[g.c] = true;
      else g.c = -1;
    });
    segs.forEach(function (g) {
      if (g.c < 0) { g.c = freeColorSlot(segs); used[g.c] = true; }
    });
    // freq：显示频率，'day' 按天、'week' 按周、'month' 按月，其他回落按天
    var freq = o.freq === 'week' || o.freq === 'month' ? o.freq : 'day';
    return { span: span, custom: { from: cleanDate(c.from), to: cleanDate(c.to) }, segments: segs, freq: freq };
  }

  return {
    build: build,
    deriveRatio: deriveRatio,
    MAX_SEGMENTS: MAX_SEGMENTS,
    SPANS: SPANS,
    presetRange: presetRange,
    defaultSegment: defaultSegment,
    freeColorSlot: freeColorSlot,
    clipPoints: clipPoints,
    overlapPoints: overlapPoints,
    segmentStatus: segmentStatus,
    normalizeView: normalizeView,
    tradingWindow: tradingWindow,
    segmentStat: segmentStat,
    segmentCellText: segmentCellText,
    indexRange: indexRange
  };
});
