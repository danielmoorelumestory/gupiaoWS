/*
 * 指数全景 · 统计模块 PanoMath
 * 普通 script（window.PanoMath）与 CommonJS（module.exports）双用，无依赖。
 * 所有函数只读输入，不修改原 series。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PanoMath = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var FIELDS = ['price', 'chg', 'pe', 'pb', 'dy', 'mcap', 'amt', 'turn', 'eps', 'roe', 'bps', 'volume'];
  var SLICE_FIELDS = FIELDS.concat('profitExp');
  var RANGES = { '1': 1, '3': 3, '5': 5, '10': 10, 'all': null };
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  function isNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  // 'YYYY-MM-DD' -> {y,m,d}；非法日期返回 null（含 2月30 等）
  function parseDate(s) {
    if (typeof s !== 'string') return null;
    var m = DATE_RE.exec(s);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d };
  }

  function isLeap(y) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  }

  function daysInMonth(y, m) {
    return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function fmtDate(y, m, d) {
    var ys = String(y);
    while (ys.length < 4) ys = '0' + ys;
    return ys + '-' + pad2(m) + '-' + pad2(d);
  }

  // 日历年回退：2024-02-29 回退 1 年 = 2023-02-28（月末钳制）
  function minusYears(iso, years) {
    var p = parseDate(iso);
    if (!p) return null;
    var y = p.y - years;
    var d = Math.min(p.d, daysInMonth(y, p.m));
    return fmtDate(y, p.m, d);
  }

  // 自 1970-01-01 起的天数（UTC，无时区漂移）
  function dayNumber(iso) {
    var p = parseDate(iso);
    if (!p) return null;
    return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
  }

  // ISO 周序号：周一为一周起点。1970-01-05（周一）所在周 = 1。
  // 相邻 ISO 周的序号恰好相差 1，跨年（52/53 周）也成立。
  function isoWeekIndex(iso) {
    var n = dayNumber(iso);
    if (n === null) return null;
    return Math.floor((n + 3) / 7);
  }

  function lastDate(series) {
    var d = series && series.d;
    if (!d || !d.length) return null;
    var best = null;
    for (var i = 0; i < d.length; i++) {
      if (parseDate(d[i]) && (best === null || d[i] > best)) best = d[i];
    }
    return best;
  }

  /** 区间起始日（含）。range='all' 返回 null。非法 range 视为 'all'。 */
  function rangeStart(range, anchor) {
    var key = String(range == null ? 'all' : range);
    var years = Object.prototype.hasOwnProperty.call(RANGES, key) ? RANGES[key] : null;
    if (years === null || !anchor) return null;
    return minusYears(anchor, years);
  }

  /**
   * sliceSeries(series, range, anchor)
   * 区间为 [anchor 回退 N 个日历年, anchor]，两端含。
   * anchor 缺省为数据末日；anchor 之后的数据不纳入。返回新对象，序列字段与 d 对齐。
   */
  function sliceSeries(series, range, anchor) {
    var out = {};
    var k;
    if (!series || typeof series !== 'object') {
      out.d = [];
      for (k = 0; k < SLICE_FIELDS.length; k++) out[SLICE_FIELDS[k]] = [];
      return out;
    }
    for (k in series) {
      if (Object.prototype.hasOwnProperty.call(series, k) && k !== 'd' && SLICE_FIELDS.indexOf(k) < 0) {
        out[k] = series[k];
      }
    }
    var dates = Array.isArray(series.d) ? series.d : [];
    var end = (anchor && parseDate(anchor)) ? anchor : lastDate(series);
    var start = rangeStart(range, end);
    var idx = [];
    for (var i = 0; i < dates.length; i++) {
      var dt = dates[i];
      if (!parseDate(dt)) continue;
      if (end && dt > end) continue;
      if (start && dt < start) continue;
      idx.push(i);
    }
    out.d = idx.map(function (j) { return dates[j]; });
    for (k = 0; k < SLICE_FIELDS.length; k++) {
      var f = SLICE_FIELDS[k];
      var arr = Array.isArray(series[f]) ? series[f] : [];
      out[f] = idx.map(function (j) {
        var v = arr[j];
        return v === undefined ? null : v;
      });
    }
    out.rangeStart = start;
    out.rangeEnd = end;
    return out;
  }

  // 有效观测：有限数值；price 还要求 > 0
  function validValue(metric, v) {
    if (!isNum(v)) return false;
    if (metric === 'price' && v <= 0) return false;
    return true;
  }

  // 线性插值分位（与 numpy 默认 linear 一致），sorted 升序
  function quantileSorted(sorted, q) {
    var n = sorted.length;
    if (!n) return null;
    if (n === 1) return sorted[0];
    var pos = (n - 1) * q;
    var lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function emptyStats(metric) {
    return {
      metric: metric, latest: null, latestDate: null, count: 0, percentile: null,
      q20: null, q80: null, min: null, max: null, mean: null, minDate: null, maxDate: null,
      firstValue: null, firstDate: null, changePct: null,
      changeKind: metric === 'price' ? 'price' : 'metric'
    };
  }

  /**
   * stats(series, metric, range, anchor)
   * 仅统计区间内实际非空有限观测。percentile = (#样本 <= 最新值) / count * 100。
   * changePct：此指标首末相对变化（%）。仅 metric==='price' 时 changeKind='price'，可称区间涨跌。
   */
  function stats(series, metric, range, anchor) {
    var s = sliceSeries(series, range, anchor);
    var arr = s[metric];
    var res = emptyStats(metric);
    res.rangeStart = s.rangeStart || (s.d.length ? s.d[0] : null);
    res.rangeEnd = s.rangeEnd || null;
    if (!Array.isArray(arr)) return res;
    var vals = [], dates = [];
    for (var i = 0; i < s.d.length; i++) {
      if (validValue(metric, arr[i])) {
        vals.push(arr[i]);
        dates.push(s.d[i]);
      }
    }
    var n = vals.length;
    if (!n) return res;
    var latest = vals[n - 1];
    var le = 0, sum = 0, mn = vals[0], mx = vals[0], mnD = dates[0], mxD = dates[0];
    for (var j = 0; j < n; j++) {
      var v = vals[j];
      if (v <= latest) le++;
      sum += v;
      if (v < mn) { mn = v; mnD = dates[j]; }
      if (v > mx) { mx = v; mxD = dates[j]; }
    }
    var sorted = vals.slice().sort(function (a, b) { return a - b; });
    res.latest = latest;
    res.latestDate = dates[n - 1];
    res.count = n;
    res.percentile = le / n * 100;
    res.q20 = quantileSorted(sorted, 0.2);
    res.q80 = quantileSorted(sorted, 0.8);
    res.min = mn;
    res.max = mx;
    res.minDate = mnD;
    res.maxDate = mxD;
    res.mean = sum / n;
    res.firstValue = vals[0];
    res.firstDate = dates[0];
    res.changePct = (n >= 2 && vals[0] !== 0) ? (latest - vals[0]) / Math.abs(vals[0]) * 100 : null;
    return res;
  }

  /**
   * drawdown(series)
   * 以输入序列内的历史最高收盘（高水位）计算回撤 %。缺值位置保持 null，不补 0，也不更新峰值。
   * 无有效收盘时返回 null。
   */
  function drawdown(series) {
    if (!series || !Array.isArray(series.d)) return null;
    var d = series.d, p = Array.isArray(series.price) ? series.price : [];
    var peak = null, peakDate = null, values = [], maxDd = null, maxDdDate = null, maxDdPeakDate = null;
    for (var i = 0; i < d.length; i++) {
      var v = p[i];
      if (!validValue('price', v)) {
        values.push(null);
        continue;
      }
      if (peak === null || v > peak) { peak = v; peakDate = d[i]; }
      var dd = (v / peak - 1) * 100;
      if (dd === 0) dd = 0; // 去掉 -0
      values.push(dd);
      if (maxDd === null || dd < maxDd) { maxDd = dd; maxDdDate = d[i]; maxDdPeakDate = peakDate; }
    }
    if (peak === null) return null;
    return {
      dates: d.slice(), values: values, maxDrawdown: maxDd,
      maxDrawdownDate: maxDdDate, peakDateBeforeMaxDrawdown: maxDdPeakDate,
      current: lastValid(values), peak: peak, peakDate: peakDate
    };
  }

  function lastValid(arr) {
    for (var i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return arr[i];
    return null;
  }

  /** Pearson；样本 < 3 或任一侧方差为 0 返回 null */
  function pearson(xs, ys) {
    var n = xs.length;
    if (n < 3 || ys.length !== n) return null;
    var mx = 0, my = 0, i;
    for (i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    var sxy = 0, sxx = 0, syy = 0;
    for (i = 0; i < n; i++) {
      var dx = xs[i] - mx, dy = ys[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    var scaleX = Math.max(Math.abs(mx), 1), scaleY = Math.max(Math.abs(my), 1);
    if (sxx <= 1e-24 * n * scaleX * scaleX || syy <= 1e-24 * n * scaleY * scaleY) return null;
    var r = sxy / Math.sqrt(sxx * syy);
    if (r > 1) r = 1;
    if (r < -1) r = -1;
    return r;
  }

  /**
   * 共同日期轴上每个 ISO 周取最后一个观测，只在相邻 ISO 周之间计算周收益率。
   * 缺周（周序号跳跃）处不产生收益率，不当 0。
   * 返回 {weeks:[周末观测日期], returns:[[每条线的周收益率...]], returnDates:[收益对应的周末日期]}
   */
  function weeklyReturns(dates, priceRows) {
    var lastIdxOfWeek = [], weekIdx = [];
    for (var i = 0; i < dates.length; i++) {
      var w = isoWeekIndex(dates[i]);
      if (weekIdx.length && weekIdx[weekIdx.length - 1] === w) {
        lastIdxOfWeek[lastIdxOfWeek.length - 1] = i;
      } else {
        weekIdx.push(w);
        lastIdxOfWeek.push(i);
      }
    }
    var returns = priceRows.map(function () { return []; });
    var returnDates = [];
    for (var k = 1; k < weekIdx.length; k++) {
      if (weekIdx[k] - weekIdx[k - 1] !== 1) continue;
      var a = lastIdxOfWeek[k - 1], b = lastIdxOfWeek[k];
      returnDates.push(dates[b]);
      for (var r = 0; r < priceRows.length; r++) {
        returns[r].push(priceRows[r][b] / priceRows[r][a] - 1);
      }
    }
    return { weeks: lastIdxOfWeek.map(function (j) { return dates[j]; }), returns: returns, returnDates: returnDates };
  }

  /**
   * compare(seriesList, range, anchor)
   * anchor 缺省取各序列末日的最大值（统一窗口）；在窗口内取所有序列都有正收盘价的共同日期，
   * 以共同首日 = 100 归一。相关性用该共同日期轴的 ISO 周末观测周收益率。
   */
  function compare(seriesList, range, anchor) {
    var list = Array.isArray(seriesList) ? seriesList.filter(function (s) { return s && typeof s === 'object'; }) : [];
    var codes = list.map(function (s) { return s.code; });
    var names = list.map(function (s) { return s.name; });
    var end = anchor && parseDate(anchor) ? anchor : null;
    if (!end) {
      list.forEach(function (s) {
        var ld = lastDate(s);
        if (ld && (!end || ld > end)) end = ld;
      });
    }
    var maps = list.map(function (s) {
      var sl = sliceSeries(s, range, end);
      var m = Object.create(null);
      for (var i = 0; i < sl.d.length; i++) {
        if (validValue('price', sl.price[i])) m[sl.d[i]] = sl.price[i];
      }
      return m;
    });
    var common = [];
    if (maps.length) {
      Object.keys(maps[0]).forEach(function (dt) {
        for (var j = 1; j < maps.length; j++) if (!(dt in maps[j])) return;
        common.push(dt);
      });
      common.sort();
    }
    var rows = maps.map(function (m) { return common.map(function (dt) { return m[dt]; }); });
    var lines = list.map(function (s, i) {
      var base = rows[i][0];
      return {
        code: s.code, name: s.name,
        values: rows[i].map(function (v) { return v / base * 100; })
      };
    });
    var n = list.length;
    var wr = weeklyReturns(common, rows);
    var matrix = [], counts = [];
    for (var a = 0; a < n; a++) {
      matrix.push([]);
      counts.push([]);
      for (var b = 0; b < n; b++) {
        var xs = [], ys = [];
        for (var t = 0; t < wr.returnDates.length; t++) {
          var x = wr.returns[a][t], y = wr.returns[b][t];
          if (isNum(x) && isNum(y)) { xs.push(x); ys.push(y); }
        }
        counts[a].push(xs.length);
        matrix[a].push(pearson(xs, ys));
      }
    }
    return {
      dates: common,
      lines: lines,
      startDate: common.length ? common[0] : null,
      endDate: common.length ? common[common.length - 1] : null,
      rangeStart: rangeStart(range, end),
      anchor: end,
      corr: {
        codes: codes, names: names, matrix: matrix, counts: counts,
        weeks: wr.weeks.length, returnDates: wr.returnDates,
        method: '共同交易日轴 · ISO 周最后一个观测 · 相邻周收益率 Pearson；缺周跳过不补 0'
      }
    };
  }

  // ---------- 量能见底观察（自定义可回测规则，非视频原文） ----------
  var VB_AMT_UNIT = 1e-6; // 亿元；放量比较的量化单位（100 元）
  var VB_DEFAULTS = { lookback: 250, lowPct: 10, stableDays: 3, reboundWindow: 10, avgDays: 20, horizons: [5, 20, 60] };

  function vbOpt(v, def, min) {
    return (isNum(v) && Math.floor(v) === v && v >= min) ? v : def;
  }

  // 以触发日收盘为起点的路径 [c0, c1..ch]：区间涨跌与高水位最大回撤（%，回撤 ≤ 0）
  function vbForward(close, e, h) {
    if (e + h > close.length - 1) return null;
    var base = close[e], peak = base, mdd = 0;
    for (var j = e + 1; j <= e + h; j++) {
      if (close[j] > peak) peak = close[j];
      var dd = (close[j] / peak - 1) * 100;
      if (dd < mdd) mdd = dd;
    }
    var ret = (close[e + h] / base - 1) * 100;
    return { ret: ret === 0 ? 0 : ret, mdd: mdd === 0 ? 0 : mdd, endDate: null };
  }

  function vbSummary(close, dates, idxList, horizons) {
    var out = {};
    horizons.forEach(function (h) {
      var rets = [], mdds = [], pending = 0;
      idxList.forEach(function (e) {
        var f = vbForward(close, e, h);
        if (!f) { pending++; return; }
        rets.push(f.ret); mdds.push(f.mdd);
      });
      var n = rets.length;
      var sorted = rets.slice().sort(function (a, b) { return a - b; });
      var sum = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
      out[h] = {
        n: n, pending: pending,
        meanRet: n ? sum(rets) / n : null,
        medianRet: n ? quantileSorted(sorted, 0.5) : null,
        winRate: n ? rets.filter(function (r) { return r > 0; }).length / n * 100 : null,
        meanMdd: n ? sum(mdds) / n : null,
        worstMdd: n ? Math.min.apply(null, mdds) : null
      };
    });
    return out;
  }

  /**
   * volumeBottom(series, options)
   * 量能见底观察：缩量观察 → 价格企稳 → 放量反弹，逐个交易日顺序处理，每一步只用当日及以前的数据。
   *
   * 交易日：sliceSeries(series,'all',anchor) 中收盘 > 0 的行，按日期顺序编号 0..n-1；收盘缺失的行
   *   （休市或缺数，无法区分）不计入交易日。成交额 amt 有限且 > 0 才算有效，否则该交易日成交额缺失。
   * 缩量（第 t 日）：H = 第 t-L..t-1 个交易日（此前 L 个，不含当日）的成交额。要求 t ≥ L 且 H 与当日都有效，
   *   否则当日“不可判定”（历史不足 / 缺数），不算缩量。分位 p = #{h∈H : h < amt_t} / L × 100；
   *   缩量 ⟺ #{h < amt_t} < K，K = ceil(L × q)（默认 L=250、q=10% → K=25，即严格更低的日子至多 24 个，p < 10%）。
   *   并列值不算“更低”。threshold = H 升序第 K 个值，缩量 ⟺ amt_t ≤ threshold，二者等价。
   * 链（同一时刻最多一条）：空闲时出现缩量日 s → 新链起点（“缩量触发”）。
   *   企稳阶段：s+1..s+S（默认 S=3）每日收盘都 ≥ 收盘_s；某日收盘 < 收盘_s → 当日“企稳失败”，链结束；
   *     第 S 日仍满足 → 当日（s+S）记“价格企稳”，企稳只在确认当日记录，不倒填到缩量日。
   *   反弹阶段：窗口 = 企稳日 f 之后第 1..W 个交易日（f+1..f+W，含两端，不含 f，默认 W=10）。
   *     首个满足 收盘_r > 收盘_{r-1} 且 amt_r > 此前 A 日（r-A..r-1，默认 A=20，须全部有效）成交额均值 的 r
   *     （比较时成交额先按 1e-6 亿元量化为整数，判定 amt_r×A > 窗口和，严格大于，等于均值不触发）
   *     记“放量反弹”，链结束；成交额或均值窗口缺数的日子不能触发但照常占用窗口天数；到 f+W 仍未触发 → “窗口失效”。
   *   链活跃期间新出现的缩量日只记为缩量日（不开新链）；链在某日结束后，同一日若是缩量日即可开新链。
   *   数据末端链未走完 → status 为 stab-pending / rebound-pending（进行中），不当作失败也不当作成功。
   * 前瞻：事件 e 的 h 日后涨跌 = 收盘_{e+h}/收盘_e − 1；最大回撤 = 路径 收盘_e..收盘_{e+h} 的高水位回撤最小值；
   *   e+h 超出数据末端 → 该样本不计入（pending 计数），不用部分窗口。
   */
  function volumeBottom(series, options) {
    var o = options || {};
    var L = vbOpt(o.lookback, VB_DEFAULTS.lookback, 1);
    var q = (isNum(o.lowPct) && o.lowPct > 0 && o.lowPct < 100) ? o.lowPct : VB_DEFAULTS.lowPct;
    var S = vbOpt(o.stableDays, VB_DEFAULTS.stableDays, 1);
    var W = vbOpt(o.reboundWindow, VB_DEFAULTS.reboundWindow, 1);
    var A = vbOpt(o.avgDays, VB_DEFAULTS.avgDays, 1);
    var horizons = Array.isArray(o.horizons) && o.horizons.length
      ? o.horizons.filter(function (h) { return isNum(h) && h >= 1 && Math.floor(h) === h; })
      : VB_DEFAULTS.horizons.slice();
    var K = Math.ceil(L * q / 100 - 1e-9);
    var params = { lookback: L, lowPct: q, rankLimit: K, stableDays: S, reboundWindow: W, avgDays: A, horizons: horizons.slice() };
    var res = {
      status: 'ok', params: params, anchor: null, tradingDays: 0, skippedRows: 0,
      evaluable: 0, historyShort: 0, missing: 0,
      days: [], shrink: [], chains: [], stable: [], rebound: [], current: null, summary: null
    };
    var sl = sliceSeries(series, 'all', o.anchor);
    res.anchor = sl.rangeEnd;
    var dates = [], close = [], amt = [];
    for (var i = 0; i < sl.d.length; i++) {
      if (i > 0 && !(sl.d[i] > sl.d[i - 1])) { res.status = 'invalid'; res.reason = '日期未严格升序：' + sl.d[i - 1] + ' → ' + sl.d[i]; return res; }
      if (!validValue('price', sl.price[i])) { res.skippedRows++; continue; }
      dates.push(sl.d[i]);
      close.push(sl.price[i]);
      amt.push(isNum(sl.amt[i]) && sl.amt[i] > 0 ? sl.amt[i] : null);
    }
    var n = dates.length;
    res.tradingDays = n;
    if (!n) { res.status = 'empty'; return res; }
    // 前缀：缺失计数，供 O(1) 判断窗口完整
    var badPre = [0];
    for (i = 0; i < n; i++) badPre.push(badPre[i] + (amt[i] === null ? 1 : 0));
    function windowOk(from, to) { return from >= 0 && badPre[to + 1] - badPre[from] === 0; } // [from,to] 全部有效
    // 放量比较的稳定口径：成交额按 VB_AMT_UNIT（1e-6 亿元 = 100 元）量化为整数，比较 amt×A > Σ(此前 A 日)。
    // 整数加乘在 2^53 内精确，避免浮点求和/除法把“刚好等于均值”误判为高于均值；
    // 日线成交额来源精度为万元（1e-4 亿元），量化不丢失有效位。
    var amtQ = amt.map(function (v) { return v === null ? null : Math.round(v / VB_AMT_UNIT); });
    function sumQBefore(t) {
      if (!(t - A >= 0 && windowOk(t - A, t - 1))) return null;
      var sq = 0;
      for (var j = t - A; j < t; j++) sq += amtQ[j];
      return sq;
    }

    var chain = null, evalIdx = [], shrinkIdx = [], triggerIdx = [], stableIdx = [], reboundIdx = [];
    for (var t = 0; t < n; t++) {
      var day = { date: dates[t], close: close[t], amt: amt[t], state: null, pct: null, threshold: null, shrink: false };
      if (t < L) day.state = 'history';
      else if (amt[t] === null || !windowOk(t - L, t - 1)) day.state = 'missing';
      else {
        var below = 0, hist = [];
        for (var j = t - L; j < t; j++) { if (amt[j] < amt[t]) below++; hist.push(amt[j]); }
        hist.sort(function (a, b) { return a - b; });
        day.state = 'ok';
        day.pct = below / L * 100;
        day.threshold = hist[K - 1];
        day.shrink = below < K;
      }
      if (day.state === 'history') res.historyShort++;
      else if (day.state === 'missing') res.missing++;
      else { res.evaluable++; evalIdx.push(t); }

      // 1) 推进已有链（只用 t 及以前）
      if (chain) {
        if (chain.status === 'stab-pending') {
          if (close[t] < chain.shrinkClose) {
            chain.status = 'stab-failed'; chain.endDate = dates[t]; chain.endIdx = t; chain = null;
          } else {
            chain.stableCount++;
            if (chain.stableCount === S) {
              chain.status = 'rebound-pending'; chain.stableDate = dates[t]; chain.stableIdx = t;
              chain.windowEndIdx = t + W; chain.windowEndDate = t + W < n ? dates[t + W] : null;
              res.stable.push({ date: dates[t], idx: t, close: close[t], chainId: chain.id, shrinkDate: chain.shrinkDate });
              stableIdx.push(t);
            }
          }
        } else if (chain.status === 'rebound-pending') {
          var sq = sumQBefore(t);
          var av = sq === null ? null : sq * VB_AMT_UNIT / A; // 仅用于展示
          var up = close[t] > close[t - 1];
          if (amt[t] === null || sq === null) chain.missingDays++;
          if (up && amt[t] !== null && sq !== null && amtQ[t] * A > sq) {
            chain.status = 'rebound'; chain.endDate = dates[t]; chain.endIdx = t;
            res.rebound.push({
              date: dates[t], idx: t, close: close[t], prevClose: close[t - 1], amt: amt[t], avgAmt: av,
              chainId: chain.id, shrinkDate: chain.shrinkDate, stableDate: chain.stableDate, dayInWindow: t - chain.stableIdx
            });
            reboundIdx.push(t);
            chain = null;
          } else if (t === chain.windowEndIdx) {
            chain.status = 'expired'; chain.endDate = dates[t]; chain.endIdx = t; chain = null;
          }
        }
      }
      // 2) 记录缩量日；空闲时开新链
      if (day.shrink) {
        var trig = !chain;
        res.shrink.push({ date: dates[t], idx: t, close: close[t], amt: amt[t], pct: day.pct, threshold: day.threshold, trigger: trig });
        shrinkIdx.push(t);
        if (trig) {
          chain = {
            id: res.chains.length + 1, shrinkDate: dates[t], shrinkIdx: t, shrinkClose: close[t], shrinkAmt: amt[t],
            status: 'stab-pending', stableCount: 0, stableDate: null, stableIdx: null,
            windowEndIdx: null, windowEndDate: null, endDate: null, endIdx: null, missingDays: 0
          };
          res.chains.push(chain);
          triggerIdx.push(t);
        }
      }
      res.days.push(day);
    }
    // 每个事件自己的前瞻结果
    function attach(list) {
      list.forEach(function (ev) {
        ev.forward = {};
        horizons.forEach(function (h) {
          var f = vbForward(close, ev.idx, h);
          if (f) f.endDate = dates[ev.idx + h];
          ev.forward[h] = f;
        });
      });
    }
    attach(res.shrink); attach(res.stable); attach(res.rebound);
    res.current = {
      day: res.days[n - 1],
      chain: chain ? {
        id: chain.id, status: chain.status, shrinkDate: chain.shrinkDate, shrinkClose: chain.shrinkClose,
        stableCount: chain.stableCount, stableDate: chain.stableDate,
        windowEndDate: chain.windowEndDate,
        windowLeft: chain.status === 'rebound-pending' ? chain.windowEndIdx - (n - 1) : null
      } : null
    };
    res.summary = {
      baseline: vbSummary(close, dates, evalIdx, horizons),
      shrinkAll: vbSummary(close, dates, shrinkIdx, horizons),
      shrinkTrigger: vbSummary(close, dates, triggerIdx, horizons),
      stable: vbSummary(close, dates, stableIdx, horizons),
      rebound: vbSummary(close, dates, reboundIdx, horizons)
    };
    res.firstEvaluable = evalIdx.length ? dates[evalIdx[0]] : null;
    res.counts = { baseline: evalIdx.length, shrinkAll: shrinkIdx.length, shrinkTrigger: triggerIdx.length, stable: stableIdx.length, rebound: reboundIdx.length };
    return res;
  }

  // ---------- 成交额加权趋势（21 日，近似；按原视频推导，原软件权重与纵轴倍率未公开） ----------
  var AWT_K = 11; // 衰减 10/11，等效 EMA(21)：alpha = 2/(21+1) = 1/11

  /**
   * amtWeightedTrend(series, options)
   * 交易日：sliceSeries(series,'all',anchor) 中收盘 > 0 的行（与 volumeBottom 相同；收盘缺失行不算交易日，计 skippedRows）。
   * 有效成交额：有限数且 > 0（null/空/NaN/Infinity/≤0/非数字均为缺失）。
   * 递归：C[t] = amt[t] + (10/11) × C[t-1]；连续段首值（序列首日或缺失后首个有效日）C = 11 × amt[t]。
   * 等效日均 E[t] = C[t] / 11，即 alpha = 1/11 的 EMA(21)，首值 = 当日成交额。
   * 成交额缺失的交易日 C = E = null（断点，不插值、不当 0），之后重新有效时按首值规则重启。
   * 只用当日及以前的数据；区间切换只裁剪显示，必须传全历史（本函数内部按 anchor 截到锚点）。
   * 返回 {status, dates, amt, c, ema, segStart(该日所在连续段首日, 缺失日为 null), segments:[{start,end,count}], gaps:[日期], ...}
   */
  function amtWeightedTrend(series, options) {
    var o = options || {};
    var res = {
      status: 'ok', k: AWT_K, decay: (AWT_K - 1) / AWT_K, span: 2 * AWT_K - 1,
      anchor: null, skippedRows: 0, dates: [], amt: [], c: [], ema: [], segStart: [], segments: [], gaps: [], latest: null
    };
    var sl = sliceSeries(series, 'all', o.anchor);
    res.anchor = sl.rangeEnd;
    var prev = null, seg = null;
    for (var i = 0; i < sl.d.length; i++) {
      if (i > 0 && !(sl.d[i] > sl.d[i - 1])) { res.status = 'invalid'; res.reason = '日期未严格升序：' + sl.d[i - 1] + ' → ' + sl.d[i]; return res; }
      if (!validValue('price', sl.price[i])) { res.skippedRows++; continue; }
      var a = sl.amt[i], d = sl.d[i];
      var ok = isNum(a) && a > 0;
      res.dates.push(d);
      res.amt.push(ok ? a : null);
      if (!ok) {
        res.c.push(null); res.ema.push(null); res.segStart.push(null); res.gaps.push(d);
        prev = null; seg = null;
        continue;
      }
      // 先乘 10 再除 11：与“(10/11)×C”数学等价，舍入更少
      var c = prev === null ? AWT_K * a : a + (AWT_K - 1) * prev / AWT_K;
      if (seg === null) { seg = { start: d, end: d, count: 0 }; res.segments.push(seg); }
      seg.end = d; seg.count++;
      res.c.push(c); res.ema.push(c / AWT_K); res.segStart.push(seg.start);
      prev = c;
    }
    if (!res.dates.length) { res.status = 'empty'; return res; }
    for (var j = res.dates.length - 1; j >= 0; j--) {
      if (res.c[j] !== null) {
        res.latest = { date: res.dates[j], c: res.c[j], ema: res.ema[j], amt: res.amt[j], segStart: res.segStart[j],
          segCount: res.segments[res.segments.length - 1].count, isLastRow: j === res.dates.length - 1 };
        break;
      }
    }
    if (!res.latest) res.status = 'nodata';
    return res;
  }

  return {
    FIELDS: FIELDS.slice(),
    amtWeightedTrend: amtWeightedTrend,
    volumeBottom: volumeBottom,
    VOLUME_BOTTOM_DEFAULTS: JSON.parse(JSON.stringify(VB_DEFAULTS)),
    METRICS: ['price', 'pe', 'pb', 'dy', 'mcap', 'amt'],
    sliceSeries: sliceSeries,
    stats: stats,
    drawdown: drawdown,
    compare: compare,
    // 辅助函数（供详情页与测试复用）
    pearson: pearson,
    weeklyReturns: weeklyReturns,
    isoWeekIndex: isoWeekIndex,
    minusYears: minusYears,
    rangeStart: rangeStart,
    parseDate: parseDate,
    lastDate: lastDate,
    quantileSorted: quantileSorted
  };
});
