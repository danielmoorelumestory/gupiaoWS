/* 指数详情的滚动分位视图，复用详情页的图表生命周期。 */
(function (root) {
  'use strict';

  var spans = [[30, '近1个月'], [91, '近3个月'], [183, '近半年'], [365, '近1年'],
    [1096, '近3年'], [1826, '近5年'], [0, '全部']];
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
    var spanDays = 1096;
    var fieldList = fields.map(function (field) {
      return field[0] === 'mcap' ? [field[0], options.marketCapLabel, field[2]] : field;
    });
    var names = Object.fromEntries(fieldList.map(function (field) { return field.slice(0, 2); }));
    var lastDate = data.dates[data.dates.length - 1];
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
      '<div class="pd-ranges pp-controls" role="group" aria-label="轨迹时间段">' + buttons(spans, 'pp-span', function (days) { return days === spanDays; }) +
      '</div></div><div class="pp-note pp-pair-key"><span><i class="pp-key pp-key-3"></i>过去位置</span>' +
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
    function drawQuadrants() {
      var cutoff = spanDays && Date.parse(lastDate) - spanDays * 86400000;
      data.quadrants.forEach(function (q, i) {
        var plot = container.querySelector('[data-pair="' + i + '"]');
        var readout = container.querySelector('[data-read="' + i + '"]');
        var points = cutoff ? q.points.filter(function (point) { return Date.parse(point[2]) >= cutoff; }) : q.points;
        var current = points[points.length - 1];
        readout.textContent = current ? current[2] + ' · ' + names[q.xKey] + ' ' + pct(current[0]) + ' · ' + names[q.yKey] + ' ' + pct(current[1]) :
          '这段时间内没有两项指标均满足分位条件的同日观测。';
        plot.hidden = !current;
        if (!current) return;
        var graph = {
          animation: false, grid: { left: 70, right: 29, top: 16, bottom: 63 },
          xAxis: percentAxis(names[q.xKey] + '分位'), yAxis: percentAxis(names[q.yKey] + '分位'),
          tooltip: { trigger: 'item', confine: true, formatter: function (p) {
            var value = p.value;
            return escape(value[2]) + '<br>' + escape(names[q.xKey] + ' ' + options.formatValue(value[3], q.xKey) + ' · 分位 ' + pct(value[0])) +
              '<br>' + escape(names[q.yKey] + ' ' + options.formatValue(value[4], q.yKey) + ' · 分位 ' + pct(value[1]));
          } },
          series: [
            { name: '历史轨迹', type: 'line', data: points, encode: { x: 0, y: 1 }, showSymbol: false, silent: true,
              lineStyle: { color: '#6889a8', opacity: .48, width: 1 },
              markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#9fb2c4', type: 'dashed' },
                data: [{ xAxis: 50 }, { yAxis: 50 }] } },
            { name: '过去位置', type: 'scatter', data: points.slice(0, -1).map(function (point, index) {
              return { value: point, itemStyle: { opacity: .17 + .55 * index / Math.max(1, points.length - 2) } };
            }), encode: { x: 0, y: 1 }, symbolSize: 5, itemStyle: { color: '#2567a8' } },
            { name: '最新位置', type: 'scatter', data: [current], encode: { x: 0, y: 1 }, symbolSize: 11,
              itemStyle: { color: '#996016', borderColor: '#fff', borderWidth: 1.5 }, z: 5 }
          ]
        };
        if (pairCharts[i]) {
          pairCharts[i].setOption(graph);
          pairCharts[i].resize();
        } else {
          pairCharts[i] = options.mountChart(plot, graph);
        }
      });
    }

    container.addEventListener('click', function (event) {
      var target = event.target.closest('button[data-pp-window],button[data-pp-series],button[data-pp-span]');
      if (!target) return;
      var key = target.dataset.ppSeries;
      if (key) {
        if (selected.has(key)) selected.delete(key); else selected.add(key);
        target.setAttribute('aria-pressed', String(selected.has(key)));
        drawTrend();
        return;
      }
      var prior = target.parentNode.querySelector('[aria-pressed="true"]');
      prior.setAttribute('aria-pressed', 'false');
      target.setAttribute('aria-pressed', 'true');
      if (target.dataset.ppWindow) {
        windowYears = Number(target.dataset.ppWindow);
        drawTrend();
      } else {
        spanDays = Number(target.dataset.ppSpan);
        drawQuadrants();
      }
    });
    drawTrend();
    drawQuadrants();
  }

  root.PanoPosition = { render: render };
})(window);
