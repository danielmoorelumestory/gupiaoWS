/* 指数详情的滚动分位视图，复用详情页的图表生命周期。 */
(function (root) {
  'use strict';

  var spans = [[30, '近1个月'], [91, '近3个月'], [183, '近半年'], [365, '近1年'],
    [1096, '近3年'], [1826, '近5年'], [0, '全部'], ['custom', '自定义']];
  var M = root.PanoPositionMath;
  var STORE_KEY = 'pano.position.view.v1';
  // 时间段颜色按列表位置固定；象限里段内的点不用形状区分，改为同色数字（按日期从 0 起编号）
  var segColors = ['#257de0', '#ec4647', '#00b894', '#6a4ce2', '#008a17', '#ee7fac'];
  var GRAY_POINT = '#c4ccd4', GRAY_LINE = '#dde2e8';

  // 存储不可用时的内存兜底：保存最近一次视图，切页签/换指数重新渲染仍可恢复（同 detail.js 的做法）
  var memView = null;
  var DATE_FMT = /^\d{4}-\d{2}-\d{2}$/;

  function loadView() {
    var raw = null;
    try { raw = JSON.parse(root.localStorage.getItem(STORE_KEY)); } catch (e) { raw = null; }
    if (raw == null && memView) raw = memView;
    return M.normalizeView(raw);
  }

  function swatch(i) {
    return '<svg class="pp-seg-swatch" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" fill="' + segColors[i] + '"><circle cx="7" cy="7" r="5"/></svg>';
  }
  var windows = [[3, '近3年分位'], [5, '近5年分位'], [10, '近10年分位']];
  var RAW_PRICE = 'priceRaw';
  var fields = [
    ['price', '收盘点位', '#2567a8'], ['pe', '市盈率', '#996016'], ['eps', '每股盈利', '#7350a1'],
    ['amt', '成交额', '#237c74'], ['volume', '成交量', '#5b7f1f'], ['mcap', '市值', '#64748b'], ['turn', '换手率', '#a04a7a'],
    ['profitExp', '价格/PE', '#bb4a38']
  ];

  function escape(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pct(value) { return value == null ? '—' : value.toFixed(1) + '%'; }

  function buttons(items, kind, isSelected) {
    return items.map(function (item) {
      return '<button type="button" data-' + kind + '="' + item[0] + '" aria-pressed="' + isSelected(item[0]) + '">' +
        escape(item[1]) + '</button>';
    }).join('');
  }

  // 象限图刻度标签。range 为该轴当前窗口 [起,止]（null 为全貌）：全貌照常显示 0% 与 100%；
  // 放大后隐藏首尾（窗口边缘值会紧贴整刻度）；窗口宽 ≥ 20 显示整数（刻度间隔 ≥ 5），
  // < 20 保留 1 位小数（minValueSpan 2 下刻度间隔 ≥ 0.5，同轴不会出现重复标签）
  function quadrantLabel(range) {
    var span = range ? range[1] - range[0] : 100;
    var zoomed = span < 100, digits = span < 20 ? 1 : 0;
    return { hideOverlap: true, showMinLabel: !zoomed, showMaxLabel: !zoomed,
      formatter: function (value) { return value.toFixed(digits) + '%'; } };
  }

  // 象限图（quadrant 为真）去掉固定间隔，放大后刻度自动加密；走势图保持 0/20/…/100%
  function percentAxis(name, quadrant, range) {
    var axis = {
      type: 'value', name: name, min: 0, max: 100,
      nameLocation: 'middle', nameGap: 27,
      axisLabel: { formatter: '{value}%', hideOverlap: true },
      splitLine: { lineStyle: { color: '#e8eef4' } }
    };
    if (quadrant) {
      axis.splitNumber = 5;
      axis.nameGap = 40;
      axis.axisLabel = quadrantLabel(range);
    } else {
      axis.interval = 20;
    }
    return axis;
  }

  function render(container, data, options) {
    var base = data;   // 按天结果；另有 base.weekly / base.monthly（按周/按月平均，结构相同，多 starts）
    var selected = new Set([RAW_PRICE, 'price', 'pe']);
    var windowYears = 3;
    var view = loadView();
    var firstDate = base.dates[0] || '', lastDate = base.dates[base.dates.length - 1];
    // 点选、拖选加段按交易日计数：base.dates 里有全空或只有 PE 的周末行，只取有收盘价的日子（没有收盘价的指数退回全部日期）
    var tradingDates = base.dates.filter(function (d, i) { return base.metrics.price.values[i] != null; });
    if (!tradingDates.length) tradingDates = base.dates;
    // 按天/按周/按月只换 data；日期输入范围、拖选与点选加段仍按交易日（tradingDates），各显示下段一致
    var aggregated = { week: base.weekly, month: base.monthly };
    var unitWord = { week: '周', month: '月' };
    var freq = 'day', peEst = null, estDates = {};
    // 按周/按月：点的日期 → 该期第一个交易日，供分位走势悬停表头显示期起止
    var periodStart = {};
    function indexStarts() {
      periodStart = {};
      if (data.starts) data.dates.forEach(function (d, i) { periodStart[d] = data.starts[i]; });
    }
    function applyFreq() {
      freq = aggregated[view.freq] ? view.freq : 'day';
      data = freq === 'day' ? base : aggregated[freq];
      indexStarts();
      // 周频 PE 按天显示时，两次实测之间按收盘价估算的日期（见 position-math 口径），悬停与说明里标出
      peEst = data.metrics.pe && data.metrics.pe.est;
      estDates = {};
      if (peEst) peEst.forEach(function (on, i) { if (on) estDates[data.dates[i]] = true; });
    }
    applyFreq();
    // 周频 PE 的指数按天显示时估算（见 position-math），按周/按月只用实测值
    var weeklyPe = !!(base.metrics.pe && base.metrics.pe.est);
    function freqNote() {
      if (freq === 'day') return weeklyPe ? '按天：市盈率每周一个实测值，其余交易日按收盘价估算，每个交易日一个点' : '按天：每个交易日一个点';
      var w = unitWord[freq];
      return '按' + w + '：每' + w + '一个点，各指标取该' + w + '实际观测的平均值（本' + w + '未结束按已有交易日），只有一个数据的直接用该值' +
        (weeklyPe ? '，市盈率只用实测值' : '') + '；分位按这些点计算';
    }
    function quadModeText() {
      return freq !== 'day' ? ' · 按' + unitWord[freq] + '平均' : peEst ? ' · 市盈率每周一个实测值，其余交易日按收盘价估算' : '';
    }
    // 悬停里的日期：按周/按月显示该期起止（期内第一个到最后一个交易日）
    function pointDateText(value) {
      if (freq === 'day' || value.length < 6) return value[2];
      return (value[5] === value[2] ? value[2] : value[5] + '～' + value[2]) + '（' + unitWord[freq] + '平均）';
    }
    function rawText(key, value, date) {
      return options.formatValue(value, key) + (key === 'pe' && estDates[date] ? '（按收盘价估算）' : '');
    }
    var segCounts = [];
    function save() {
      memView = JSON.parse(JSON.stringify(view));
      try { root.localStorage.setItem(STORE_KEY, JSON.stringify(view)); } catch (e) { /* 存储不可用时仅保留在内存 */ }
    }
    function clampDate(value) {
      if (!value) return '';
      if (firstDate && value < firstDate) return firstDate;
      if (lastDate && value > lastDate) return lastDate;
      return value;
    }
    function currentRange() {
      return view.span === 'custom' ? view.custom : M.presetRange(lastDate, view.span);
    }
    // 段的状态：{ text, note }。note 为真是提示性说明（说明灰），否则是需要改正的错误（红）
    function segStatus(i) {
      var seg = view.segments[i];
      var status = M.segmentStatus(seg);
      if (status === 'reversed') return { text: '起日晚于止日', note: false };
      if (status === 'incomplete') return { text: '请填写起止日期', note: false };
      if (segCounts[i] !== 0) return { text: '', note: false };
      // 象限里没有该段的点：与总时段按日期无交集是总时段没覆盖到，有交集则是象限本身此段无数据（如无估值的指数）
      var range = currentRange();
      var outside = M.segmentStatus(range) === 'reversed' ||
        (range.from && seg.to < range.from) || (range.to && seg.from > range.to);
      return { text: outside ? '不在位置象限的总时段内' : '位置象限此段无数据', note: true };
    }
    function statusClass(st) { return 'pp-seg-status' + (st.note ? ' is-note' : ''); }
    function dateInput(attr, value) {
      return '<input type="date" ' + attr + ' value="' + escape(value || '') + '" min="' + escape(firstDate) + '" max="' + escape(lastDate || '') + '">';
    }
    function segPanelHtml() {
      var rows = view.segments.map(function (seg, i) {
        var label = '时间段' + (seg.c + 1);
        var st = segStatus(i);
        return '<div class="pp-seg" data-pp-seg-row="' + i + '">' + swatch(seg.c) + '<span class="pp-seg-name">' + label + '</span>' +
          '<label>起 ' + dateInput('data-pp-seg-from data-seg="' + i + '" aria-label="' + label + '起日"', seg.from) + '</label>' +
          '<label>止 ' + dateInput('data-pp-seg-to data-seg="' + i + '" aria-label="' + label + '止日"', seg.to) + '</label>' +
          '<span class="' + statusClass(st) + '" data-pp-seg-status="' + i + '" aria-live="polite">' + escape(st.text) + '</span>' +
          '<button type="button" class="pp-seg-del" data-pp-seg-del="' + i + '" aria-label="删除' + label + '">删除</button></div>';
      }).join('');
      return rows + '<button type="button" class="pp-seg-add" data-pp-seg-add' + (view.segments.length >= M.MAX_SEGMENTS ? ' disabled' : '') + '>+ 添加时间段</button>';
    }
    var fieldList = fields.map(function (field) {
      return field[0] === 'mcap' ? [field[0], options.marketCapLabel, field[2]] : field;
    });
    var names = Object.fromEntries(fieldList.map(function (field) { return field.slice(0, 2); }));
    // 按周/按月时成交额、成交量、换手率为期内日均，收盘价为期内平均点位，名称随显示频率变
    var DAILY_MEAN = { amt: true, volume: true, turn: true };
    function label(key) {
      if (key === RAW_PRICE) return freq === 'day' ? '真实收盘价' : unitWord[freq] + '均收盘价';
      return freq !== 'day' && DAILY_MEAN[key] ? '日均' + names[key] : names[key];
    }
    function pairTitle(q) { return label(q.xKey) + ' × ' + label(q.yKey); }
    var lastPeriod = { week: '最后一周', month: '最后一个月' };
    function pairRuleText() { return freq === 'day' ? '仅配对有同日观测的数据' : '仅配对同一' + unitWord[freq] + '两项都有数据的'; }
    function lastPointText() { return freq === 'day' ? '总时段内最后一次同日观测' : '总时段内' + lastPeriod[freq]; }
    // 分位走势额外可叠加真实收盘价（实际点位，画在右轴，不是分位），放在第一个、默认显示
    var trendFields = [[RAW_PRICE, '真实收盘价', '#1f2937']].concat(fieldList);
    var LABELED = [RAW_PRICE, 'amt', 'volume', 'turn'];   // 名称随显示频率变的指标
    function updateLabels() {
      data.quadrants.forEach(function (q, i) {
        var title = pairTitle(q);
        container.querySelector('[data-pp-pair-title="' + i + '"]').textContent = title;
        container.querySelector('[data-pair="' + i + '"]').setAttribute('aria-label', title + '滚动分位轨迹');
        container.querySelector('[data-pp-zoom-box="' + i + '"]').setAttribute('aria-label', '框选放大：' + title);
        container.querySelector('[data-pp-zoom-reset="' + i + '"]').setAttribute('aria-label', '还原：' + title);
      });
      LABELED.forEach(function (key) {
        var btn = container.querySelector('button[data-pp-series="' + key + '"]');
        if (btn) btn.textContent = label(key);
      });
      container.querySelector('[data-pp-pair-rule]').textContent = pairRuleText();
      container.querySelector('[data-pp-last-text]').textContent = lastPointText();
    }
    var chartCards = data.quadrants.map(function (q, i) {
      var title = pairTitle(q);
      return '<article class="pp-pair"><div class="pp-pair-head"><h4 data-pp-pair-title="' + i + '">' + escape(title) + '</h4><div class="pp-zoom-tools">' +
        '<button type="button" data-pp-zoom-box="' + i + '" aria-pressed="false" aria-label="' + escape('框选放大：' + title) + '">框选</button>' +
        '<button type="button" data-pp-zoom-reset="' + i + '" aria-label="' + escape('还原：' + title) + '" disabled>还原</button></div></div><div class="pp-pair-plot" data-pair="' + i +
        '" role="img" aria-label="' + escape(title + '滚动分位轨迹') + '"></div><p class="pp-pair-read" data-read="' + i + '" aria-live="polite"></p></article>';
    }).join('');
    function tableHtml() {
      var okSegs = view.segments.filter(function (seg) { return M.segmentStatus(seg) === 'ok'; });
      var segHead = okSegs.map(function (seg) {
        return '<th scope="col" class="pp-seg-col">' + swatch(seg.c) + '时间段' + (seg.c + 1) +
          '<small class="pp-seg-dates">' + escape(seg.from) + '~' + escape(seg.to) + '</small></th>';
      }).join('');
      var rows = fieldList.map(function (field) {
        var key = field[0], item = data.metrics[key], i = item.latestIndex;
        var p3 = item.p3[i], p5 = item.p5[i], p10 = item.p10[i];
        var source = key === 'profitExp' ? '本地计算' : (options.sources[key] || {}).label;
        // 按周/按月：显示该指标在这一期自己的首末观测日与观测个数（稀疏指标可能早于期末）
        var sp = item.spans && item.spans[i];
        var when = sp ? (sp[2] === 1 ? sp[0] : sp[0] + '～' + sp[1] + ' · ' + sp[2] + '个值平均') : (data.dates[i] || '—');
        var observed = escape(when) + (i >= 0 && source ? '<small class="pp-source">' + escape(source) + '</small>' : '');
        var markers = (p3 == null ? '' : '<i class="pp-mark-3" style="left:' + p3 + '%"></i>') +
          (p5 == null ? '' : '<i class="pp-mark-5" style="left:' + p5 + '%"></i>') +
          (p10 == null ? '' : '<i class="pp-mark-10" style="left:' + p10 + '%"></i>');
        var segCells = okSegs.map(function (seg) {
          var st = M.segmentStat(data.dates, item.p3, seg.from, seg.to, data.starts, data.ends);
          return '<td class="pp-seg-col"' + (st ? ' title="' + escape((freq === 'day' ? '段末 ' : '与段相交的' + lastPeriod[freq] + ' ') + st.endDate) + '"' : '') + '>' +
            escape(M.segmentCellText(st)) + '</td>';
        }).join('');
        return '<tr><th scope="row">' + escape(label(key)) + '</th><td>' + escape(options.formatValue(item.values[i], key)) +
          '<span class="pp-mobile-observation">' + observed + '</span></td><td>' + observed +
          '</td><td><span class="pp-scale" aria-hidden="true">' + markers +
          '</span></td><td>' + pct(p3) + '</td><td>' + pct(p5) + '</td><td>' + pct(p10) + '</td>' + segCells + '</tr>';
      }).join('');
      // --pp-seg-n：段列数，手机上表格按它加宽，原有列保持无段时的宽度，段列向右滑出
      return '<div class="pp-table-wrap" tabindex="0" role="region" aria-label="分位一览"><table class="pp-table"' +
        (okSegs.length ? ' style="--pp-seg-n:' + okSegs.length + '"' : '') + '><thead><tr>' +
        '<th scope="col">指标</th><th scope="col">最新值</th><th scope="col">观测日期</th><th scope="col">0–100%</th>' +
        '<th scope="col"><span class="pp-key pp-key-3"></span>3年分位</th><th scope="col"><span class="pp-key pp-key-5"></span>5年分位</th>' +
        '<th scope="col"><span class="pp-key pp-key-10"></span>10年分位</th>' + segHead +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="pp-note">分位按窗口内小于等于当前值的实际观测占比计算。至少需20个观测且首末相隔45天，数据不足窗口长度时按已有观测计算。价格/PE使用同日收盘点位除以非零 PE' +
        (freq !== 'day' ? '，按' + unitWord[freq] + '取期内逐日比值的平均' : '') + '。' +
        (okSegs.length ? (freq === 'day' ? '时间段列为段末的3年分位' : '时间段列为与段相交的' + lastPeriod[freq] + '的3年分位') + '，括号内为段内最低–最高。' : '') +
        (peEst ? '市盈率只有周数据：两次实测之间的交易日按最近一次实测值随收盘价同比例估算，一并计入分位。' : '') +
        (freq !== 'day' ? '按' + unitWord[freq] + '显示：每' + unitWord[freq] + '一个点，取该' + unitWord[freq] + '实际观测的平均值（成交额、成交量、换手率为日均，不是合计）；观测日期为该指标在这一' + unitWord[freq] + '的首末观测日和观测个数；分位按这些点计算，时间段列计入与段有交集的' + unitWord[freq] + '。' : '') + '</p>';
    }

    // 版面顺序：时间段 → 位置象限 → 分位走势 → 统一分位
    var segSection = '<section class="pd-card pp-section"><div class="pp-head"><div><h3>时间段</h3>' +
      '<p>可在位置象限点击任一点、在分位走势拖选一段来添加</p></div></div>' +
      '<div class="pp-segs" data-pp-segs role="group" aria-label="高亮时间段">' + segPanelHtml() + '</div>' +
      '<p class="pp-seg-hint" data-pp-seg-hint aria-live="polite"></p></section>';
    var tableSection = '<section class="pd-card pp-section"><div class="pp-head"><div><h3>统一分位</h3>' +
      '<p>截至 ' + escape(lastDate || '—') + ' · 最近10年内的实际观测</p></div></div>' +
      '<div data-pp-table></div></section>';
    var trendSection = '<section class="pd-card pp-section"><div class="pp-head"><h3>分位走势</h3><div class="pp-trend-tools"><div class="pd-ranges pp-controls" role="group" aria-label="滚动分位窗口">' +
      buttons(windows, 'pp-window', function (year) { return year === windowYears; }) + '</div>' +
      '<div class="pp-zoom-tools"><button type="button" data-pp-trend-brush aria-pressed="false">拖选加时间段</button></div></div></div>' +
      '<div class="pd-ranges pp-controls" role="group" aria-label="分位走势指标">' +
      buttons(trendFields.map(function (f) { return [f[0], label(f[0])]; }), 'pp-series', function (key) { return selected.has(key); }) + '</div>' +
      '<div class="pp-trend-plot" data-trend role="img" aria-label="所选指标的滚动分位走势"></div><p class="pp-note" data-trend-note aria-live="polite"></p>' +
      '<p class="pp-seg-hint" data-pp-trend-hint aria-live="polite"></p></section>';
    // 有按周/按月结果（有数据的指数都有）才出显示频率开关；切换影响下面所有图表，故放在最上面
    var freqItems = [['day', '按天'], ['week', '按周'], ['month', '按月']].filter(function (f) { return f[0] === 'day' || aggregated[f[0]]; });
    var freqSection = freqItems.length > 1 ? '<section class="pd-card pp-section"><div class="pp-head"><div><h3>显示频率</h3>' +
      '<p data-pp-freq-note>' + escape(freqNote()) + '</p></div><div class="pd-ranges pp-controls" role="group" aria-label="显示频率">' +
      buttons(freqItems, 'pp-freq', function (f) { return f === freq; }) +
      '</div></div></section>' : '';
    container.innerHTML = freqSection + segSection +
      '<section class="pd-card pp-section"><div class="pp-head"><div><h3>位置象限</h3><p>横纵轴均为3年滚动分位 · <span data-pp-pair-rule>' + escape(pairRuleText()) + '</span>' +
      '<span data-pp-quad-mode>' + escape(quadModeText()) + '</span></p></div>' +
      '<div class="pd-ranges pp-controls" role="group" aria-label="总时段">' + buttons(spans, 'pp-span', function (days) { return days === view.span; }) +
      '</div></div><div class="pp-custom" data-pp-custom-row' + (view.span === 'custom' ? '' : ' hidden') + '><span class="pp-seg-name">总时段</span>' +
      '<label>起 ' + dateInput('data-pp-custom="from" aria-label="自定义总时段起日"', view.custom.from) + '</label>' +
      '<label>止 ' + dateInput('data-pp-custom="to" aria-label="自定义总时段止日"', view.custom.to) + '</label>' +
      '<span class="pp-seg-status" data-pp-custom-note aria-live="polite"></span></div>' +
      '<p class="pp-seg-hint" data-pp-quad-hint aria-live="polite"></p>' +
      '<div class="pp-note pp-pair-key" data-pp-key><span><i class="pp-key pp-key-past"></i><span data-pp-past-text>过去位置</span></span>' +
      '<span><i class="pp-key pp-key-5"></i><span data-pp-last-text>' + escape(lastPointText()) + '</span></span></div><div class="pp-pairs">' + chartCards + '</div></section>' +
      trendSection + tableSection;

    var trendElement = container.querySelector('[data-trend]');
    var trendChart;
    var trendBrushOn = false;   // 走势图是否处于「拖选加时间段」模式
    var tradingTimes = null;    // tradingDates（交易日，各显示频率共用）按时间轴同一解析得到的毫秒值，首次拖选时计算
    // 拖选模式下在坐标系里的一次手势：记起点与最后位置。松手后图表没给出选区（单击或移动太短，
    // ECharts 当作单击、不发 brushEnd）就提示怎么选；手机上竖向为主的手势当作想滚动页面，不加段
    var gesture = null;
    var NO_RANGE_HINT = '没有选出范围：请横向拖长一些（可拖出坐标系），或先放大再选';
    var VERTICAL_HINT = '竖向滑动不加时间段，请横向拖动';
    function isVertical(g) { return g.touch && Math.abs(g.y - g.y0) > Math.abs(g.x - g.x0); }
    trendElement.addEventListener('pointerdown', function (e) {
      if (!trendBrushOn || !trendChart || !e.isPrimary) return;
      var box = trendElement.getBoundingClientRect();
      if (!trendChart.containPixel({ gridIndex: 0 }, [e.clientX - box.left, e.clientY - box.top])) return;   // 滑块等不算
      var g = gesture = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', ranged: false };
      function move(ev) { if (ev.pointerId === e.pointerId) { g.x = ev.clientX; g.y = ev.clientY; } }
      function up(ev) {
        if (ev.pointerId !== e.pointerId) return;
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
        setTimeout(function () {   // 同一次松手里图表若给出选区，onTrendBrushEnd 已处理
          if (gesture !== g || g.ranged || !trendBrushOn) return;
          gesture = null;
          container.querySelector('[data-pp-trend-hint]').textContent = isVertical(g) ? VERTICAL_HINT : NO_RANGE_HINT;
        }, 50);
      }
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
    }, true);
    function drawTrend() {
      var hasRaw = selected.has(RAW_PRICE);
      var lines = trendFields.filter(function (field) { return selected.has(field[0]); }).map(function (field) {
        var raw = field[0] === RAW_PRICE;
        var values = raw ? data.metrics.price.values : data.metrics[field[0]]['p' + windowYears];
        var points = values.flatMap(function (value, i) { return value == null ? [] : [[data.dates[i], value]]; });
        var line = { name: raw ? label(field[0]) + '（右轴）' : label(field[0]), type: 'line', data: points, showSymbol: points.length < 40, symbolSize: 4,
          lineStyle: { color: field[2], width: raw ? 1.2 : 1 }, itemStyle: { color: field[2] } };
        if (raw) {
          line.yAxisIndex = 1;
          line.tooltip = { valueFormatter: function (value) { return options.formatValue(value, 'price'); } };
        }
        return line;
      });
      var missing = lines.filter(function (line) { return !line.data.length; }).map(function (line) { return line.name; });
      container.querySelector('[data-trend-note]').textContent = !lines.length ? '请选择要显示的指标。' :
        missing.length ? '当前窗口样本不足：' + missing.join('、') + '。' :
        '曲线连接已观测分位，悬停可查看日期和分位。' + (hasRaw ? label(RAW_PRICE) + '为实际点位，看右轴。' : '') +
        (peEst && selected.has('pe') ? '市盈率其余交易日按收盘价估算。' : '') + (freq !== 'day' ? '按' + unitWord[freq] + '显示，每' + unitWord[freq] + '一个点（期内平均）。' : '');
      trendElement.hidden = lines.length === missing.length;
      if (trendElement.hidden) return;
      var yAxes = [percentAxis('')];
      if (hasRaw) {
        yAxes.push({ type: 'value', position: 'right', scale: true, splitLine: { show: false },
          axisLabel: { hideOverlap: true, formatter: function (value) { return Math.round(value).toLocaleString('zh-CN'); } } });
      }
      // 每个有效段一块同色竖条，挂在无数据的专用系列上（不进坐标轴提示）；按列表顺序画，后加的在上层。
      // 竖条连同标签画在指标线之上（见下方顶层 markArea.z），标签加白底，按色槽错开一行，相邻段在全貌下不叠字
      var bands = view.segments.filter(function (seg) { return M.segmentStatus(seg) === 'ok'; }).map(function (seg) {
        return [{ name: '时间段' + (seg.c + 1), xAxis: seg.from, itemStyle: { color: segColors[seg.c], opacity: 0.12 },
          label: { offset: [0, seg.c * 13] } }, { xAxis: seg.to }];
      });
      var bandSeries = { name: '时间段', type: 'line', data: [], silent: true, yAxisIndex: 0,
        markArea: { silent: true, label: { position: 'insideTop', color: '#475569', fontSize: 11,
          backgroundColor: 'rgba(255,255,255,0.8)', padding: [1, 3] }, data: bands } };
      var graph = {
        animation: false, grid: { left: 48, right: hasRaw ? 60 : 20, top: 26, bottom: 44 },
        // 提示框表头取坐标轴指示器的标签：只显示日期（放大后 ECharts 默认会带上 00:00:00）
        xAxis: { type: 'time', axisLabel: { hideOverlap: true },
          axisPointer: { label: { formatter: function (p) {
            var d = root.echarts.time.format(p.value, '{yyyy}-{MM}-{dd}', false);
            return freq !== 'day' && periodStart[d] ? pointDateText([0, 0, d, 0, 0, periodStart[d]]) : d;
          } } } },
        yAxis: yAxes,
        tooltip: { trigger: 'axis', confine: true, valueFormatter: function (value) { return pct(value); } },
        dataZoom: [Object.assign({ type: 'inside', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false, preventDefaultMouseMove: false }, trendPanOption()),
          { type: 'slider', height: 14, bottom: 2 }],
        // 拖选加段：隐藏工具栏 + takeGlobalCursor 触发横向刷选（同象限「框选」，选区框同色）；选区外系列不变暗
        brush: { xAxisIndex: 0, outOfBrush: { colorAlpha: 1 },
          brushStyle: { color: 'rgba(37, 103, 168, 0.2)', borderColor: '#2567a8', borderWidth: 1 } },
        toolbox: { show: true, itemSize: 0, left: -9999, top: -9999, feature: { brush: { type: ['lineX'] } } },
        // markArea 的层级只认顶层组件的 z（系列级 z 无效，且只在图表初始化时读取）：放到指标线（z 3）之上
        markArea: { z: 4 },
        series: lines.concat(bandSeries)
      };
      if (trendChart) {
        // 提示框显示时移除系列会让 ECharts 坐标轴提示报错（getDataParams），先收起提示框
        trendChart.dispatchAction({ type: 'hideTip' });
        trendChart.setOption(graph, { replaceMerge: ['series', 'yAxis'] });
        trendChart.resize();
      } else {
        trendChart = options.mountChart(trendElement, graph);
        if (trendChart) trendChart.on('brushEnd', onTrendBrushEnd);   // 只在首次挂载时绑定一次
      }
      if (trendChart && trendBrushOn) applyTrendBrush();   // 重绘后仍在拖选模式：重新应用
    }
    // 拖选模式：刷选 lineX（单选区）。期间只关掉 inside 的拖动平移，
    // Ctrl 滚轮/触控板捏合仍缩放图表，不落到浏览器缩放整页；退出后恢复。
    // 平移从不拦截 touchmove 默认动作（preventDefaultMouseMove: false）：配合 CSS touch-action: pan-y，
    // 手机竖滑由浏览器滚动页面，横滑和双指仍交给图表
    function trendPanOption() {
      return { moveOnMouseMove: !trendBrushOn };
    }
    function applyTrendBrush() {
      trendChart.dispatchAction({ type: 'takeGlobalCursor', key: 'brush',
        brushOption: trendBrushOn ? { brushType: 'lineX', brushMode: 'single' } : { brushType: false } });
    }
    function setTrendBrush(on) {
      trendBrushOn = on;
      container.querySelector('[data-pp-trend-brush]').setAttribute('aria-pressed', String(on));
      if (on) container.querySelector('[data-pp-trend-hint]').textContent = '';   // 新一轮拖选，上次的提示作废
      if (!trendChart) return;
      trendChart.setOption({ dataZoom: [trendPanOption()] });
      applyTrendBrush();
    }
    function onTrendBrushEnd(params) {
      var area = params && params.areas && params.areas[0];
      var range = area && area.coordRange;
      var tip = container.querySelector('[data-pp-trend-hint]');
      var g = gesture;
      gesture = null;
      if (g) g.ranged = true;
      if (!range || range.length < 2) { tip.textContent = NO_RANGE_HINT; return; }
      trendChart.dispatchAction({ type: 'brush', areas: [] });
      // 手机上竖向为主的滑动（手指横向抖出的窄选区）不加段，保持拖选模式；
      // 选区宽窄不设下限：全貌下近一个月只有几个像素，拖出坐标系的部分按边缘算，照样加段
      if (g && isVertical(g)) { tip.textContent = VERTICAL_HINT; return; }
      setTrendBrush(false);
      // 与时间轴同一解析（YYYY-MM-DD 按本地零点），避免时区差一天
      if (!tradingTimes) tradingTimes = tradingDates.map(function (d) { return +root.echarts.time.parse(d); });
      var hit = M.indexRange(tradingTimes, range[0], range[1]);
      if (!hit) { tip.textContent = '选区内没有交易日'; return; }
      addSegmentKeepingPlace(tradingDates[hit.from], tradingDates[hit.to], trendElement, tip);
    }

    var pairCharts = [];
    var zoomState = [];   // zoomState[i] = {x:[起,止], y:[起,止]} | null，仅本次渲染内有效，不保存
    var boxActive = [];
    // 未放大时不拦截拖动（手机单指竖滑要能滚动页面）；最多放大到 2 个百分点宽
    function zoomOption(i) {
      var z = zoomState[i];
      var base = { type: 'inside', filterMode: 'none', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false,
        moveOnMouseMove: !!z, preventDefaultMouseMove: !!z, minValueSpan: 2 };
      var bx = { xAxisIndex: 0 }, by = { yAxisIndex: 0 };
      if (z) {
        bx.startValue = z.x[0]; bx.endValue = z.x[1];
        by.startValue = z.y[0]; by.endValue = z.y[1];
      }
      return [Object.assign({}, base, bx), Object.assign({}, base, by)];
    }
    function zoomButtons(i) {
      return [container.querySelector('[data-pp-zoom-box="' + i + '"]'), container.querySelector('[data-pp-zoom-reset="' + i + '"]')];
    }
    function setBox(i, on) {
      boxActive[i] = on;
      var btn = zoomButtons(i)[0];
      if (btn) btn.setAttribute('aria-pressed', String(on));
      if (pairCharts[i]) pairCharts[i].dispatchAction({ type: 'takeGlobalCursor', key: 'dataZoomSelect', dataZoomSelectActive: on });
    }
    function syncZoom(i) {
      var chart = pairCharts[i];
      var dz = (chart.getOption().dataZoom || []);
      var dx = dz[0], dy = dz[1];
      var full = !dx || !dy || (dx.start <= 0 && dx.end >= 100 && dy.start <= 0 && dy.end >= 100);
      zoomState[i] = full ? null : { x: [dx.startValue, dx.endValue], y: [dy.startValue, dy.endValue] };
      zoomButtons(i)[1].disabled = full;
      var z = zoomState[i];
      chart.setOption({
        dataZoom: [{ moveOnMouseMove: !full, preventDefaultMouseMove: !full }, { moveOnMouseMove: !full, preventDefaultMouseMove: !full }],
        xAxis: { axisLabel: quadrantLabel(z && z.x) }, yAxis: { axisLabel: quadrantLabel(z && z.y) }
      });
      if (boxActive[i]) setBox(i, false);
    }
    // 每张图首次挂载后只绑定一次事件（后续重绘走 setOption，不会重复绑定）
    function bindPairEvents(chart, i) {
      chart.on('datazoom', function () { syncZoom(i); });
      chart.on('click', function (p) {
        if (boxActive[i]) return;   // 框选模式下单击不加段
        if (p && p.componentType === 'series' && p.seriesType === 'scatter') addSegmentAt(p.value && p.value[2], i);
      });
      // 无 Ctrl 的滚轮/触控板滚动不交给图表，页面照常滚动；Ctrl 滚轮（含触控板捏合）才缩放
      chart.getDom().addEventListener('wheel', function (e) { if (!e.ctrlKey) e.stopPropagation(); }, true);
    }
    // 重绘清掉了提示框：在被点的日期上重新显示，优先新段那个系列
    function showTipAt(i, date, prefer) {
      var chart = pairCharts[i];
      if (!chart) return;
      var hit = null;
      (chart.getOption().series || []).forEach(function (s, si) {
        if (s.type !== 'scatter' || (hit && hit.prefer)) return;
        for (var k = 0; k < s.data.length; k++) {
          var d = s.data[k], v = d && d.value ? d.value : d;
          if (v && v[2] === date) { hit = { si: si, k: k, prefer: s.name === prefer }; return; }
        }
      });
      if (hit) chart.dispatchAction({ type: 'showTip', seriesIndex: hit.si, dataIndex: hit.k });
    }
    function tryAddSegment(from, to) {
      if (view.segments.length >= M.MAX_SEGMENTS) return { status: 'full' };
      var dup = view.segments.some(function (g) { return g.from === from && g.to === to; });
      if (dup) return { status: 'dup' };
      var c = M.freeColorSlot(view.segments);
      view.segments.push({ from: from, to: to, c: c });
      save(); rebuildSegs(); redrawSegmentViews();
      return { status: 'added', c: c };
    }
    function addHintText(result, from, to) {
      if (result.status === 'full') return '最多 6 个时间段，请先删除一个';
      if (result.status === 'dup') return '该时间段已存在';
      return '已加入时间段' + (result.c + 1) + '：' + from + ' 至 ' + to;
    }
    // 象限点点、走势拖选共用：记下被操作图的位置 → 加段 → 在操作处写提示 → 补偿滚动。
    // 顶部时间段面板多了一行会把下面的图整体下推：补回滚动，被操作的图留在原处，连续操作不会点偏
    function addSegmentKeepingPlace(from, to, anchor, hint) {
      var top = anchor.getBoundingClientRect().top;
      var result = tryAddSegment(from, to);
      hint.textContent = addHintText(result, from, to);
      if (result.status === 'added') {
        var shift = anchor.getBoundingClientRect().top - top;
        if (shift) root.scrollBy(0, shift);
      }
      return result;
    }
    function addSegmentAt(date, i) {
      var win = M.tradingWindow(tradingDates, date, 15);
      if (!win) return;
      var plot = container.querySelector('[data-pair="' + i + '"]');
      var result = addSegmentKeepingPlace(win.from, win.to, plot, container.querySelector('[data-pp-quad-hint]'));
      if (result.status === 'added') showTipAt(i, date, '时间段' + (result.c + 1));
    }
    function drawTable() {
      container.querySelector('[data-pp-table]').innerHTML = tableHtml();
    }
    function redrawSegmentViews() {
      drawQuadrants(); drawTrend(); drawTable();
    }
    function refreshStatuses() {
      view.segments.forEach(function (seg, i) {
        var el = container.querySelector('[data-pp-seg-status="' + i + '"]');
        if (!el) return;
        var st = segStatus(i);
        el.textContent = st.text;
        el.className = statusClass(st);
      });
    }
    // 时间段落在象限总时段内的部分（总时段两端为空表示不限）；没有交集返回 null
    function segInRange(seg, range) {
      var from = range.from && range.from > seg.from ? range.from : seg.from;
      var to = range.to && range.to < seg.to ? range.to : seg.to;
      return from <= to ? { from: from, to: to } : null;
    }
    // 象限点所在的时间段：同象限高亮，按周/按月的点该期与「段 ∩ 总时段」有交集即算
    function segsAt(value) {
      var hit = [], range = currentRange();
      view.segments.forEach(function (seg) {
        var w = M.segmentStatus(seg) === 'ok' && segInRange(seg, range);
        if (w && M.overlapPoints([value], w.from, w.to).length) hit.push('时间段' + (seg.c + 1));
      });
      return hit;
    }
    function drawQuadrants() {
      var range = currentRange();
      var reversed = M.segmentStatus(range) === 'reversed';
      var okSegs = [];
      view.segments.forEach(function (seg, i) { if (M.segmentStatus(seg) === 'ok') okSegs.push(i); });
      segCounts = view.segments.map(function () { return 0; });
      var perQuad = data.quadrants.map(function (q) {
        var points = reversed ? [] : M.clipPoints(q.points, range.from, range.to);
        var segPoints = okSegs.map(function (k) {
          var w = segInRange(view.segments[k], range);
          var inSeg = w ? M.overlapPoints(points, w.from, w.to) : [];
          segCounts[k] += inSeg.length;
          return inSeg;
        });
        return { points: points, segPoints: segPoints };
      });
      var tinted = segCounts.reduce(function (a, b) { return a + b; }, 0) > 0;
      container.querySelector('[data-pp-custom-note]').textContent =
        view.span === 'custom' && M.segmentStatus(view.custom) === 'reversed' ? '起日晚于止日，未绘制' : '';
      container.querySelector('[data-pp-past-text]').textContent = tinted ? '其他日期' : '过去位置';
      container.querySelector('[data-pp-key]').classList.toggle('has-seg', tinted);
      data.quadrants.forEach(function (q, i) {
        var plot = container.querySelector('[data-pair="' + i + '"]');
        var readout = container.querySelector('[data-read="' + i + '"]');
        var points = perQuad[i].points, segPoints = perQuad[i].segPoints;
        var current = points[points.length - 1];
        readout.textContent = current ? pointDateText(current) + ' · ' + label(q.xKey) + ' ' + pct(current[0]) + ' · ' + label(q.yKey) + ' ' + pct(current[1]) :
          reversed ? '总时段起日晚于止日，未绘制。' : '这段时间内没有两项指标均满足分位条件的' + (freq === 'day' ? '同日观测。' : '同期数据。');
        plot.hidden = !current;
        zoomButtons(i).forEach(function (btn) { btn.hidden = !current; });   // 图隐藏时不留无用的「框选」「还原」
        if (!current) return;
        var pastName = tinted ? '其他日期' : '过去位置';
        var series = [
          { name: '历史轨迹', type: 'line', data: points, encode: { x: 0, y: 1 }, showSymbol: false, silent: true, z: 1,
            lineStyle: { color: tinted ? GRAY_LINE : '#6889a8', opacity: tinted ? .9 : .48, width: 1 },
            markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#9fb2c4', type: 'dashed' },
              data: [{ xAxis: 50 }, { yAxis: 50 }] } },
          { name: pastName, type: 'scatter', z: 2, data: points.slice(0, -1).map(function (point, index) {
            return { value: point, itemStyle: { opacity: tinted ? .8 : .17 + .55 * index / Math.max(1, points.length - 2) } };
          }), encode: { x: 0, y: 1 }, symbolSize: 5, itemStyle: { color: tinted ? GRAY_POINT : '#2567a8' } }
        ];
        okSegs.forEach(function (k, n) {
          if (!segPoints[n].length) return;
          var c = view.segments[k].c;
          var name = '时间段' + (c + 1);
          series.push({ name: name + '线', type: 'line', data: segPoints[n], encode: { x: 0, y: 1 }, showSymbol: false, silent: true, z: 3,
            lineStyle: { color: segColors[c], width: 1.2, opacity: .85 } });
          // 点本身透明（只留悬停/点击热区），显示段内序号：最早的为 0，依次加 1
          series.push({ name: name, type: 'scatter', data: segPoints[n], encode: { x: 0, y: 1 }, z: 4,
            symbolSize: 12, itemStyle: { color: 'rgba(0,0,0,0)' },
            label: { show: true, position: 'inside', formatter: function (p) { return String(p.dataIndex); },
              color: segColors[c], fontSize: 11, fontWeight: 'bold', textBorderColor: '#fff', textBorderWidth: 2 } });
        });
        series.push({ name: '最新位置', type: 'scatter', data: [current], encode: { x: 0, y: 1 }, symbolSize: 11,
          itemStyle: { color: '#996016', borderColor: '#fff', borderWidth: 1.5 }, z: 6 });
        var z = zoomState[i];
        var yAxis = percentAxis(label(q.yKey) + '分位', true, z && z.y);
        yAxis.nameGap = 48;   // 放大后纵轴标签带 1 位小数（如 72.0%）更宽，轴名再让出一些才不压字
        var graph = {
          animation: false, grid: { left: 80, right: 29, top: 16, bottom: 63 },
          xAxis: percentAxis(label(q.xKey) + '分位', true, z && z.x), yAxis: yAxis,
          tooltip: { trigger: 'item', confine: true, formatter: function (p) {
            var value = p.value;
            var hit = segsAt(value);
            var seq = p.seriesType === 'scatter' && /^时间段\d+$/.test(p.seriesName) ? ' · 序号 ' + p.dataIndex : '';
            return '<b>' + escape(p.seriesName + seq) + '</b><br>' + escape(pointDateText(value)) +
              (hit.length ? '<br>所在时间段：' + escape(hit.join('、')) : '') + '<br>' +
              escape(label(q.xKey) + ' ' + rawText(q.xKey, value[3], value[2]) + ' · 分位 ' + pct(value[0])) +
              '<br>' + escape(label(q.yKey) + ' ' + rawText(q.yKey, value[4], value[2]) + ' · 分位 ' + pct(value[1])) +
              (view.segments.length >= M.MAX_SEGMENTS ? '<br>已满 6 个时间段，删除一个后可点击加入' : '<br>点击：加入前后15个交易日为时间段');
          } },
          dataZoom: zoomOption(i),
          toolbox: { show: true, itemSize: 0, left: -9999, top: -9999, feature: { dataZoom: { filterMode: 'none', xAxisIndex: 0, yAxisIndex: 0,
            brushStyle: { color: 'rgba(37, 103, 168, 0.2)', borderColor: '#2567a8', borderWidth: 1 } } } },
          series: series
        };
        if (pairCharts[i]) {
          pairCharts[i].setOption(graph, { notMerge: true });
          pairCharts[i].resize();
          setBox(i, !!boxActive[i]);   // notMerge 重建了 toolbox，重新应用框选模式
        } else {
          pairCharts[i] = options.mountChart(plot, graph);
          if (pairCharts[i]) bindPairEvents(pairCharts[i], i);
        }
      });
      refreshStatuses();
    }

    function rebuildSegs() {
      container.querySelector('[data-pp-segs]').innerHTML = segPanelHtml();
      clearHints();   // 段落已变，上一次的提示作废
    }
    function clearHints() {
      ['seg', 'quad', 'trend'].forEach(function (name) {
        var el = container.querySelector('[data-pp-' + name + '-hint]');
        if (el) el.textContent = '';
      });
    }
    container.addEventListener('click', function (event) {
      if (event.target.closest('button[data-pp-trend-brush]')) {
        setTrendBrush(!trendBrushOn);
        return;
      }
      var fb = event.target.closest('button[data-pp-freq]');
      if (fb) {
        if (fb.dataset.ppFreq === freq) return;
        view.freq = fb.dataset.ppFreq;
        save(); applyFreq();
        fb.parentNode.querySelectorAll('button[data-pp-freq]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === fb)); });
        container.querySelector('[data-pp-freq-note]').textContent = freqNote();
        container.querySelector('[data-pp-quad-mode]').textContent = quadModeText();
        updateLabels();
        clearHints();
        redrawSegmentViews();
        return;
      }
      var zb = event.target.closest('button[data-pp-zoom-box],button[data-pp-zoom-reset]');
      if (zb) {
        if (zb.disabled) return;
        var zi = Number(zb.hasAttribute('data-pp-zoom-box') ? zb.dataset.ppZoomBox : zb.dataset.ppZoomReset);
        if (!pairCharts[zi]) return;
        if (zb.hasAttribute('data-pp-zoom-box')) {
          setBox(zi, !boxActive[zi]);
        } else {
          pairCharts[zi].dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
          zoomState[zi] = null;
          zb.disabled = true;
        }
        return;
      }
      var target = event.target.closest('button[data-pp-window],button[data-pp-series],button[data-pp-span],button[data-pp-seg-add],button[data-pp-seg-del]');
      if (!target || target.disabled) return;
      if (target.hasAttribute('data-pp-seg-add')) {
        if (view.segments.length >= M.MAX_SEGMENTS) return;
        var def = M.defaultSegment(currentRange(), firstDate, lastDate);
        var slot = M.freeColorSlot(view.segments);
        view.segments.push({ from: def.from, to: def.to, c: slot });
        save(); rebuildSegs(); redrawSegmentViews();
        container.querySelector('[data-pp-seg-hint]').textContent = addHintText({ status: 'added', c: slot }, def.from, def.to);
        var fresh = container.querySelector('[data-pp-seg-from][data-seg="' + (view.segments.length - 1) + '"]');
        if (fresh) fresh.focus();
        return;
      }
      if (target.dataset.ppSegDel != null) {
        var at = Number(target.dataset.ppSegDel);
        view.segments.splice(at, 1);
        save(); rebuildSegs(); redrawSegmentViews();
        var nextBtn = container.querySelector('[data-pp-seg-del="' + at + '"]') || container.querySelector('[data-pp-seg-add]');
        if (nextBtn) nextBtn.focus();
        return;
      }
      var key = target.dataset.ppSeries;
      if (key) {
        if (selected.has(key)) selected.delete(key); else selected.add(key);
        target.setAttribute('aria-pressed', String(selected.has(key)));
        drawTrend();
        return;
      }
      var prior = target.parentNode.querySelector('[aria-pressed="true"]');
      if (prior) prior.setAttribute('aria-pressed', 'false');
      target.setAttribute('aria-pressed', 'true');
      if (target.dataset.ppWindow) {
        windowYears = Number(target.dataset.ppWindow);
        drawTrend();
      } else {
        var next = target.dataset.ppSpan === 'custom' ? 'custom' : Number(target.dataset.ppSpan);
        if (next === 'custom' && view.span !== 'custom' && !view.custom.from && !view.custom.to) {
          var seed = M.presetRange(lastDate, view.span);
          view.custom = { from: clampDate(seed.from || firstDate), to: clampDate(seed.to || lastDate || '') };
          container.querySelector('[data-pp-custom="from"]').value = view.custom.from;
          container.querySelector('[data-pp-custom="to"]').value = view.custom.to;
        }
        view.span = next;
        container.querySelector('[data-pp-custom-row]').hidden = next !== 'custom';
        save();
        drawQuadrants();
      }
    });
    container.addEventListener('change', function (event) {
      var input = event.target;
      if (!input.matches || !input.matches('input[type="date"]')) return;
      // 不改写输入框、不钳制：键盘逐位输入年份时会连续触发 change，中间态交给状态判断处理
      var value = DATE_FMT.test(input.value) ? input.value : '';
      if (input.dataset.ppCustom) {
        view.custom[input.dataset.ppCustom] = value;
      } else if (input.dataset.seg != null) {
        view.segments[Number(input.dataset.seg)][input.hasAttribute('data-pp-seg-from') ? 'from' : 'to'] = value;
      } else {
        return;
      }
      clearHints();
      save();
      redrawSegmentViews();
    });
    redrawSegmentViews();
  }

  root.PanoPosition = { render: render };
})(window);
