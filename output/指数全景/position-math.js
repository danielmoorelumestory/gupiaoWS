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
 *   这类指数另附按周结果 weekly（页面「按周」显示）：只取 PE 实测日，日频字段只留这些日子的值，
 *   分位按取样后的序列计算，不估算。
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

  var METRIC_KEYS = ['price', 'pe', 'eps', 'amt', 'mcap', 'turn', 'profitExp'];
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

  // 已排序数组中 v 的位置（v 必在其中）
  function indexOfSorted(arr, v) {
    var lo = 0, hi = arr.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /**
   * 滚动历史分位。days 为升序天数，values 与之对齐（null = 无观测）。
   * 返回与 values 对齐的数组，无观测或样本不足处为 null。
   */
  function rollingPercentile(days, values, years) {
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

    // 坐标压缩：整列只排序一次
    var sorted = obsVal.slice().sort(function (a, b) { return a - b; });
    var uniq = [];
    for (i = 0; i < m; i++) {
      if (i === 0 || sorted[i] !== sorted[i - 1]) uniq.push(sorted[i]);
    }
    var size = uniq.length;
    var rank = new Int32Array(m);
    for (i = 0; i < m; i++) rank[i] = indexOfSorted(uniq, obsVal[i]) + 1;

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
        out[obsPos[j]] = Math.round(countUpTo(rank[j]) * 1000 / count) / 10;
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

  /**
   * 按周取样（位置全景「按周」显示）：保留 PE 实测日与非日频字段的观测日。
   * 日频字段（来源声明 frequency 为 daily）只留 PE 实测日的值，非日频字段（周频、单期等）原样保留；
   * 价格/PE 由 build 用取样后的同日收盘与 PE 重新派生。返回只含 d 与各字段数组的新 series，不带来源声明。
   */
  function weeklySample(series) {
    var d = Array.isArray(series.d) ? series.d : [];
    var pe = fieldArray(series, 'pe');
    var keys = METRIC_KEYS.filter(function (k) { return k !== 'profitExp'; });
    var daily = {}, src = {}, out = { d: [] };
    keys.forEach(function (k) {
      daily[k] = k !== 'pe' && declaredFrequency(series, k) === 'daily';
      src[k] = fieldArray(series, k);
      out[k] = [];
    });
    for (var i = 0; i < d.length; i++) {
      var real = num(pe[i]) !== null, keep = real, row = {};
      keys.forEach(function (k) {
        var v = num(src[k][i]);
        if (daily[k] && !real) v = null;
        else if (k !== 'pe' && !daily[k] && v !== null) keep = true;
        row[k] = v;
      });
      if (!keep) continue;
      out.d.push(d[i]);
      keys.forEach(function (k) { out[k].push(row[k]); });
    }
    return out;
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
   * 周频 PE 另附 weekly：按周取样（weeklySample）后同样计算的结果，结构相同、不估算、不再嵌套，
   * 与按天使用同一锚点（未给锚点时取按天的末日），展示区间一致。
   */
  function build(series, anchor) {
    var weeklyPe = declaredFrequency(series, 'pe') === 'weekly';
    var out = buildCore(series, anchor, weeklyPe);
    if (weeklyPe && out.dates.length) {
      out.weekly = buildCore(weeklySample(series), anchor || out.dates[out.dates.length - 1], false);
    }
    return out;
  }

  function buildCore(series, anchor, estimatePe) {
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
    var sel = [], days = [], dates = [], off = -1;
    for (var k = 0; k < rows.length; k++) {
      var r = rows[k];
      if (r.day >= calcStartDay && r.day <= endDay) {
        if (off < 0 && r.day >= startDay) off = sel.length;
        sel.push(r.idx);
        days.push(r.day);
        if (r.day >= startDay) dates.push(d[r.idx]);
      }
    }
    if (!dates.length) return emptyResult();

    var ratio = deriveRatio(series);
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
      if (key === 'pe' && estimatePe) {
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
      WINDOWS.forEach(function (years) {
        metrics[key]['p' + years] = rollingPercentile(days, all, years).slice(off);
      });
    });

    var quadrants = PAIRS.map(function (pair) {
      var x = metrics[pair[0]], y = metrics[pair[1]];
      var points = [];
      for (var t = 0; t < dates.length; t++) {
        if (x.p3[t] !== null && y.p3[t] !== null) {
          points.push([x.p3[t], y.p3[t], dates[t], x.values[t], y.values[t]]);
        }
      }
      return { xKey: pair[0], yKey: pair[1], points: points };
    });

    return { dates: dates, metrics: metrics, quadrants: quadrants };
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

  /** 按 point[2]（ISO 日期）闭区间筛选；from/to 为 null 或空串表示不限。 */
  function clipPoints(points, from, to) {
    return points.filter(function (p) {
      return (!from || p[2] >= from) && (!to || p[2] <= to);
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

  /** 闭区间 [from, to] 内的分位统计：末个非空分位及日期、区间最小/最大；段无效或区间内无数据返回 null。dates 升序。 */
  function segmentStat(dates, pcts, from, to) {
    if (!Array.isArray(dates) || !Array.isArray(pcts)) return null;
    if (segmentStatus({ from: from, to: to }) !== 'ok') return null;
    var end = null, endDate = null, min = Infinity, max = -Infinity;
    for (var i = 0; i < dates.length; i++) {
      if (dates[i] < from) continue;
      if (dates[i] > to) break;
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
    // freq：周频 PE 指数的显示频率，'day' 按天（含估算）或 'week' 按周；其他指数忽略
    return { span: span, custom: { from: cleanDate(c.from), to: cleanDate(c.to) }, segments: segs, freq: o.freq === 'week' ? 'week' : 'day' };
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
    segmentStatus: segmentStatus,
    normalizeView: normalizeView,
    tradingWindow: tradingWindow,
    segmentStat: segmentStat,
    segmentCellText: segmentCellText,
    indexRange: indexRange
  };
});
