/* 指数详情的滚动分位视图，复用详情页的图表生命周期。 */
(function (root) {
  'use strict';

  var spans = [[30, '近1个月'], [91, '近3个月'], [183, '近半年'], [365, '近1年'],
    [1096, '近3年'], [1826, '近5年'], [0, '全部'], ['custom', '自定义']];
  var M = root.PanoPositionMath;
  var STORE_KEY = 'pano.position.view.v1';
  // 时间段颜色与形状按列表位置固定配对（色 + 形双编码）
  var segColors = ['#257de0', '#ec4647', '#00b894', '#6a4ce2', '#008a17', '#ee7fac'];
  var segSymbols = ['circle', 'rect', 'triangle', 'diamond', 'pin', 'arrow'];
  var segSizes = [9, 8, 10, 10, 14, 12];
  var segShapes = [
    '<circle cx="7" cy="7" r="5"/>', '<rect x="2" y="2" width="10" height="10"/>',
    '<polygon points="7,1.5 13,12 1,12"/>', '<polygon points="7,1 13,7 7,13 1,7"/>',
    '<path d="M7 13 L3 6 A4.6 4.6 0 1 1 11 6 Z"/>', '<polygon points="7,1 13,12 7,9.5 1,12"/>'
  ];
  var GRAY_POINT = '#c4ccd4', GRAY_LINE = '#dde2e8';

  function loadView() {
    var raw = null;
    try { raw = JSON.parse(root.localStorage.getItem(STORE_KEY)); } catch (e) { raw = null; }
    return M.normalizeView(raw);
  }

  function addDays(iso, days) {
    var t = Date.parse(iso);
    return isNaN(t) ? '' : new Date(t + days * 86400000).toISOString().slice(0, 10);
  }

  function swatch(i) {
    return '<svg class="pp-seg-swatch" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" fill="' + segColors[i] + '">' + segShapes[i] + '</svg>';
  }
  var windows = [[3, '近3年分位'], [5, '近5年分位']];
  var fields = [
    ['price', '收盘点位', '#2567a8'], ['pe', '市盈率', '#996016'], ['eps', '每股盈利', '#7350a1'],
    ['amt', '成交额', '#237c74'], ['mcap', '市值', '#64748b'], ['turn', '换手率', '#a04a7a'],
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

  function percentAxis(name) {
    return {
      type: 'value', name: name, min: 0, max: 100, interval: 20,
      nameLocation: 'middle', nameGap: 27,
      axisLabel: { formatter: '{value}%', hideOverlap: true },
      splitLine: { lineStyle: { color: '#e8eef4' } }
    };
  }

  function render(container, data, options) {
    var selected = new Set(['price', 'pe']);
    var windowYears = 3;
    var view = loadView();
    var firstDate = data.dates[0] || '', lastDate = data.dates[data.dates.length - 1];
    var segCounts = [];
    function save() {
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
    function segStatusText(i) {
      var status = M.segmentStatus(view.segments[i]);
      if (status === 'reversed') return '起日晚于止日';
      if (status === 'incomplete') return '请填写起止日期';
      return segCounts[i] === 0 ? '当前总时段内无数据' : '';
    }
    function dateInput(attr, value) {
      return '<input type="date" ' + attr + ' value="' + escape(value || '') + '" min="' + escape(firstDate) + '" max="' + escape(lastDate || '') + '">';
    }
    function segPanelHtml() {
      var rows = view.segments.map(function (seg, i) {
        return '<div class="pp-seg" data-pp-seg-row="' + i + '">' + swatch(i) + '<span class="pp-seg-name">时间段' + (i + 1) + '</span>' +
          '<label>起 ' + dateInput('data-pp-seg-from data-seg="' + i + '" aria-label="时间段' + (i + 1) + '起日"', seg.from) + '</label>' +
          '<label>止 ' + dateInput('data-pp-seg-to data-seg="' + i + '" aria-label="时间段' + (i + 1) + '止日"', seg.to) + '</label>' +
          '<span class="pp-seg-status" data-pp-seg-status="' + i + '" aria-live="polite">' + escape(segStatusText(i)) + '</span>' +
          '<button type="button" class="pp-seg-del" data-pp-seg-del="' + i + '" aria-label="删除时间段' + (i + 1) + '">删除</button></div>';
      }).join('');
      return rows + '<button type="button" class="pp-seg-add" data-pp-seg-add' + (view.segments.length >= M.MAX_SEGMENTS ? ' disabled' : '') + '>+ 添加时间段</button>';
    }
    var fieldList = fields.map(function (field) {
      return field[0] === 'mcap' ? [field[0], options.marketCapLabel, field[2]] : field;
    });
    var names = Object.fromEntries(fieldList.map(function (field) { return field.slice(0, 2); }));
    var chartCards = data.quadrants.map(function (q, i) {
      var title = names[q.xKey] + ' × ' + names[q.yKey];
      return '<article class="pp-pair"><h4>' + escape(title) + '</h4><div class="pp-pair-plot" data-pair="' + i +
        '" role="img" aria-label="' + escape(title + '滚动分位轨迹') + '"></div><p class="pp-pair-read" data-read="' + i + '" aria-live="polite"></p></article>';
    }).join('');
    var tableRows = fieldList.map(function (field) {
      var key = field[0], item = data.metrics[key], i = item.latestIndex;
      var p3 = item.p3[i], p5 = item.p5[i];
      var source = key === 'profitExp' ? '本地计算' : (options.sources[key] || {}).label;
      var observed = escape(data.dates[i] || '—') + (i >= 0 && source ? '<small class="pp-source">' + escape(source) + '</small>' : '');
      var markers = (p3 == null ? '' : '<i class="pp-mark-3" style="left:' + p3 + '%"></i>') +
        (p5 == null ? '' : '<i class="pp-mark-5" style="left:' + p5 + '%"></i>');
      return '<tr><th scope="row">' + escape(field[1]) + '</th><td>' + escape(options.formatValue(item.values[i], key)) +
        '<span class="pp-mobile-observation">' + observed + '</span></td><td>' + observed +
        '</td><td><span class="pp-scale" aria-hidden="true">' + markers +
        '</span></td><td>' + pct(p3) + '</td><td>' + pct(p5) + '</td></tr>';
    }).join('');

    container.innerHTML = '<section class="pd-card pp-section"><div class="pp-head"><div><h3>统一分位</h3>' +
      '<p>截至 ' + escape(lastDate || '—') + ' · 最近10年内的实际观测</p></div></div>' +
      '<div class="pp-table-wrap" tabindex="0" role="region" aria-label="分位一览"><table class="pp-table"><thead><tr>' +
      '<th scope="col">指标</th><th scope="col">最新值</th><th scope="col">观测日期</th><th scope="col">0–100%</th>' +
      '<th scope="col"><span class="pp-key pp-key-3"></span>3年分位</th><th scope="col"><span class="pp-key pp-key-5"></span>5年分位</th>' +
      '</tr></thead><tbody>' + tableRows + '</tbody></table></div>' +
      '<p class="pp-note">分位按窗口内小于等于当前值的实际观测占比计算。至少需20个观测且首末相隔45天。价格/PE使用同日收盘点位除以非零 PE。</p></section>' +
      '<section class="pd-card pp-section"><div class="pp-head"><h3>分位走势</h3><div class="pd-ranges pp-controls" role="group" aria-label="滚动分位窗口">' +
      buttons(windows, 'pp-window', function (year) { return year === windowYears; }) + '</div></div>' +
      '<div class="pd-ranges pp-controls" role="group" aria-label="分位走势指标">' + buttons(fieldList, 'pp-series', function (key) { return selected.has(key); }) + '</div>' +
      '<div class="pp-trend-plot" data-trend role="img" aria-label="所选指标的滚动分位走势"></div><p class="pp-note" data-trend-note aria-live="polite"></p></section>' +
      '<section class="pd-card pp-section"><div class="pp-head"><div><h3>位置象限</h3><p>横纵轴均为3年滚动分位 · 仅配对有同日观测的数据</p></div>' +
      '<div class="pd-ranges pp-controls" role="group" aria-label="轨迹时间段">' + buttons(spans, 'pp-span', function (days) { return days === view.span; }) +
      '</div></div><div class="pp-custom" data-pp-custom-row' + (view.span === 'custom' ? '' : ' hidden') + '>' +
      '<label>起 ' + dateInput('data-pp-custom="from" aria-label="自定义总时段起日"', view.custom.from) + '</label>' +
      '<label>止 ' + dateInput('data-pp-custom="to" aria-label="自定义总时段止日"', view.custom.to) + '</label>' +
      '<span class="pp-seg-status" data-pp-custom-note aria-live="polite"></span></div>' +
      '<div class="pp-segs" data-pp-segs role="group" aria-label="高亮时间段">' + segPanelHtml() + '</div>' +
      '<div class="pp-note pp-pair-key" data-pp-key><span><i class="pp-key pp-key-past"></i><span data-pp-past-text>过去位置</span></span>' +
      '<span><i class="pp-key pp-key-5"></i>所选时段最后一次同日观测</span></div><div class="pp-pairs">' + chartCards + '</div></section>';

    var trendElement = container.querySelector('[data-trend]');
    var trendChart;
    function drawTrend() {
      var lines = fieldList.filter(function (field) { return selected.has(field[0]); }).map(function (field) {
        var values = data.metrics[field[0]]['p' + windowYears];
        var points = values.flatMap(function (value, i) { return value == null ? [] : [[data.dates[i], value]]; });
        return { name: field[1], type: 'line', data: points, showSymbol: points.length < 40, symbolSize: 4,
          lineStyle: { color: field[2] }, itemStyle: { color: field[2] } };
      });
      var missing = lines.filter(function (line) { return !line.data.length; }).map(function (line) { return line.name; });
      container.querySelector('[data-trend-note]').textContent = !lines.length ? '请选择要显示的指标。' :
        missing.length ? '当前窗口样本不足：' + missing.join('、') + '。' : '曲线连接已观测分位，悬停可查看日期和分位。';
      trendElement.hidden = lines.length === missing.length;
      if (trendElement.hidden) return;
      var graph = {
        animation: false, grid: { left: 48, right: 20, top: 26, bottom: 44 },
        xAxis: { type: 'time', axisLabel: { hideOverlap: true } }, yAxis: percentAxis(''),
        tooltip: { trigger: 'axis', confine: true, valueFormatter: function (value) { return pct(value); } },
        dataZoom: [{ type: 'inside', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false }, { type: 'slider', height: 14, bottom: 2 }],
        series: lines
      };
      if (trendChart) {
        trendChart.setOption(graph, { replaceMerge: ['series'] });
        trendChart.resize();
      } else {
        trendChart = options.mountChart(trendElement, graph);
      }
    }

    var pairCharts = [];
    function refreshStatuses() {
      view.segments.forEach(function (seg, i) {
        var el = container.querySelector('[data-pp-seg-status="' + i + '"]');
        if (el) el.textContent = segStatusText(i);
      });
    }
    function drawQuadrants() {
      var range = currentRange();
      var okSegs = [];
      view.segments.forEach(function (seg, i) { if (M.segmentStatus(seg) === 'ok') okSegs.push(i); });
      var tinted = okSegs.length > 0;
      segCounts = view.segments.map(function () { return 0; });
      container.querySelector('[data-pp-custom-note]').textContent =
        view.span === 'custom' && M.segmentStatus(view.custom) === 'reversed' ? '起日晚于止日，未绘制' : '';
      container.querySelector('[data-pp-past-text]').textContent = tinted ? '其他日期' : '过去位置';
      container.querySelector('[data-pp-key]').classList.toggle('has-seg', tinted);
      data.quadrants.forEach(function (q, i) {
        var plot = container.querySelector('[data-pair="' + i + '"]');
        var readout = container.querySelector('[data-read="' + i + '"]');
        var points = M.segmentStatus(range) === 'reversed' ? [] : M.clipPoints(q.points, range.from, range.to);
        var segPoints = okSegs.map(function (k) {
          var inSeg = M.clipPoints(points, view.segments[k].from, view.segments[k].to);
          segCounts[k] += inSeg.length;
          return inSeg;
        });
        var current = points[points.length - 1];
        readout.textContent = current ? current[2] + ' · ' + names[q.xKey] + ' ' + pct(current[0]) + ' · ' + names[q.yKey] + ' ' + pct(current[1]) :
          '这段时间内没有两项指标均满足分位条件的同日观测。';
        plot.hidden = !current;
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
          var name = '时间段' + (k + 1);
          series.push({ name: name + '线', type: 'line', data: segPoints[n], encode: { x: 0, y: 1 }, showSymbol: false, silent: true, z: 3,
            lineStyle: { color: segColors[k], width: 1.2, opacity: .85 } });
          series.push({ name: name, type: 'scatter', data: segPoints[n], encode: { x: 0, y: 1 }, z: 4,
            symbol: segSymbols[k], symbolSize: segSizes[k], itemStyle: { color: segColors[k], borderColor: '#fff', borderWidth: .8 } });
        });
        series.push({ name: '最新位置', type: 'scatter', data: [current], encode: { x: 0, y: 1 }, symbolSize: 11,
          itemStyle: { color: '#996016', borderColor: '#fff', borderWidth: 1.5 }, z: 6 });
        var graph = {
          animation: false, grid: { left: 70, right: 29, top: 16, bottom: 63 },
          xAxis: percentAxis(names[q.xKey] + '分位'), yAxis: percentAxis(names[q.yKey] + '分位'),
          tooltip: { trigger: 'item', confine: true, formatter: function (p) {
            var value = p.value;
            return '<b>' + escape(p.seriesName) + '</b><br>' + escape(value[2]) + '<br>' +
              escape(names[q.xKey] + ' ' + options.formatValue(value[3], q.xKey) + ' · 分位 ' + pct(value[0])) +
              '<br>' + escape(names[q.yKey] + ' ' + options.formatValue(value[4], q.yKey) + ' · 分位 ' + pct(value[1]));
          } },
          series: series
        };
        if (pairCharts[i]) {
          pairCharts[i].setOption(graph, { notMerge: true });
          pairCharts[i].resize();
        } else {
          pairCharts[i] = options.mountChart(plot, graph);
        }
      });
      refreshStatuses();
    }

    function rebuildSegs() {
      container.querySelector('[data-pp-segs]').innerHTML = segPanelHtml();
    }
    container.addEventListener('click', function (event) {
      var target = event.target.closest('button[data-pp-window],button[data-pp-series],button[data-pp-span],button[data-pp-seg-add],button[data-pp-seg-del]');
      if (!target || target.disabled) return;
      if (target.hasAttribute('data-pp-seg-add')) {
        if (view.segments.length >= M.MAX_SEGMENTS) return;
        var to = currentRange().to || lastDate || '';
        var from = to ? clampDate(addDays(to, -30)) : '';
        view.segments.push({ from: from, to: to });
        save(); rebuildSegs(); drawQuadrants();
        return;
      }
      if (target.dataset.ppSegDel != null) {
        view.segments.splice(Number(target.dataset.ppSegDel), 1);
        save(); rebuildSegs(); drawQuadrants();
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
      var value = clampDate(input.value);
      if (input.value !== value) input.value = value;
      if (input.dataset.ppCustom) {
        view.custom[input.dataset.ppCustom] = value;
      } else if (input.dataset.seg != null) {
        view.segments[Number(input.dataset.seg)][input.hasAttribute('data-pp-seg-from') ? 'from' : 'to'] = value;
      } else {
        return;
      }
      save();
      drawQuadrants();
    });
    drawTrend();
    drawQuadrants();
  }

  root.PanoPosition = { render: render };
})(window);
