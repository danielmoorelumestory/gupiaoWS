# 位置全景 时间段公共化与联动 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 时间段成为位置全景的公共参数（顶部卡片），在分位走势画同色竖条、可拖选加段，在统一分位每段加一列「段末 3 年分位（段内最低–最高）」。

**Architecture:** 两个纯函数（段内统计、时间选区转下标）加到 UMD 模块 `position-math.js`，node:test 覆盖；`position.js` 的 `render` 闭包里：时间段面板移到顶部卡片，表格抽成 `drawTable()`，加段统一走 `tryAddSegment()`，所有段变化后统一调 `redrawSegmentViews()`（象限+走势+表格）；走势图用 markArea 画竖条，用 ECharts brush（lineX，隐藏 toolbox + `takeGlobalCursor`）拖选加段。

**Tech Stack:** ES5 JS、ECharts 5.6.1（`assets/echarts.min.js`）、node:test、headless Chrome（CDP）浏览器核对。

**Spec:** `docs/superpowers/specs/2026-12-06-position-segment-links-design.md`

**代码位置：** 仓库 `/Users/train/orca/workspaces/gupiaoWS/batfish`，目录 `output/指数全景/`（下称 `$P`），逐任务提交。测试：`cd $P && node --test tests/*.cjs`。浏览器核对：在 `$P` 下 `python3 -m http.server <44xx> --bind 127.0.0.1`，headless Chrome `--remote-debugging-port=<93xx> --user-data-dir=<scratch>/prof`，可复用 CDP 小客户端 `/private/tmp/claude-501/s/098474023396/scratchpad/r4/cdp.mjs`（`openPos({url, port, width, mobile, touch})` 会清空 `pano.position.view.v1` 并点开「位置全景」页签）；脚本与截图放 scratchpad；结束时只关自己启动的进程，不碰 4399 端口。

## Global Constraints

- 版面顺序：时间段 → 位置象限 → 分位走势 → 统一分位。时间段卡片：`<section class="pd-card pp-section">`，标题 `时间段`，说明 `可在位置象限点击任一点、在分位走势拖选一段来添加`，其下为现有时间段行（`[data-pp-segs]`，结构与属性不变）和提示 `<p class="pp-seg-hint" data-pp-seg-hint aria-live="polite">`。位置象限卡片只留：标题与说明、总时段按钮与自定义行、象限点点提示 `<p class="pp-seg-hint" data-pp-quad-hint aria-live="polite">`、图例、四张图。
- 状态文字：`请填写起止日期`、`起日晚于止日` 不变；原 `当前总时段内无数据` 改为 `不在位置象限的总时段内`。
- 有效段 = `M.segmentStatus(seg) === 'ok'`。走势竖条与表格段列只看有效段，不受总时段限制。
- 加段提示文案：`最多 6 个时间段，请先删除一个`、`该时间段已存在`、`已加入时间段N：<from> 至 <to>`（N = `c + 1`）；拖选选区内没有交易日：`选区内没有交易日`。提示显示在操作处：手动添加→`[data-pp-seg-hint]`，象限点点→`[data-pp-quad-hint]`，走势拖选→`[data-pp-trend-hint]`。任何加/删段重建面板时清空这三处提示，再写本次操作的提示。
- 象限点点与走势拖选加段后做滚动补偿（加段前记被操作图的 `getBoundingClientRect().top`，重绘后 `scrollBy` 差值）。
- 统一分位段列：每个有效段一列，按 `view.segments` 顺序。表头 `<th scope="col" class="pp-seg-col">` 内：`swatch(c)` + `时间段N` + `<small class="pp-seg-dates">from~to</small>`（完整日期）。格子 `class="pp-seg-col"`：`s = M.segmentStat(data.dates, data.metrics[key].p3, from, to)`；`s` 为 null → `—`；`s.min === s.max` → `pct(s.end)`；否则 `pct(s.end) + ' (' + Math.round(s.min) + '–' + Math.round(s.max) + ')'`（en dash `–`）。有段列时表格说明末尾追加 `时间段列为段末的3年分位，括号内为段内最低–最高。`。段列 `white-space: nowrap`，手机（≤760px）上表格可横向滑动，段列不被压缩。
- 走势竖条：每个有效段一块 markArea，颜色 `segColors[c]`、`opacity: 0.12`，顶部标签 `时间段N`（`position: 'insideTop'`，`color: '#475569'`，`fontSize: 11`）；挂在专用系列 `{ name: '时间段', type: 'line', data: [], silent: true, yAxisIndex: 0 }` 上；后加的段后画。竖条不进悬停提示，`trendElement.hidden` 判断不计该系列。
- 拖选加段：分位走势标题行加按钮 `<button type="button" data-pp-trend-brush aria-pressed="false">拖选加时间段</button>`。按下进入拖选（brushType `lineX`，brushMode `single`），此时 inside dataZoom 不平移不缩放；`brushEnd` 后：清除选区、退出拖选（按钮 `aria-pressed="false"`）、按选区加段。选区转日期：`times = data.dates.map(d => +echarts.time.parse(d))`（与 ECharts 时间轴同一解析，避免时区差一天），`M.indexRange(times, a, b)` → 起止下标 → `data.dates[from]`、`data.dates[to]`。brush 不得使系列变暗（`outOfBrush: { colorAlpha: 1 }`）。走势重绘后若仍在拖选模式，重新应用。
- 不改：分位计算 `build`、象限绘制与点点规则、时间段保存键 `pano.position.view.v1` 与格式、最多 6 段、手动添加的默认日期。

## Review Focus

1. ECharts 把 `YYYY-MM-DD` 按本地时间解析：拖选从某日的点拖到另一日的点，加出的段起止必须正好是这两天，不能差一天。（Task 3 浏览器核对：用 `convertToPixel` 取两个已知日期的像素位置拖选，断言起止）
2. 拖选模式与走势图自带的 inside 缩放/平移冲突：拖动应只画选区，不平移；加段后选区矩形消失、模式退出，之后拖动/Ctrl 滚轮恢复原样。（Task 3 浏览器核对）
3. 段在本指数数据范围外或段内无该指标观测：表格段列显示 `—`，竖条不报错，其他段正常。（Task 1 `segmentStat` 测试 + Task 2 浏览器核对）
4. 在提示框显示时加/删段导致走势重绘：不得出现 ECharts `getDataParams` 报错（`drawTrend` 已先 `hideTip`，新增竖条系列后仍要成立）。（Task 3 浏览器核对，控制台无报错）
5. 页面已滚到下方时在象限点点或走势拖选加段：顶部面板变高，被操作的图位置不跳。（Task 2、Task 3 浏览器核对 `getBoundingClientRect().top` 前后差 ≤ 2px）

---

### Task 1: 纯函数 segmentStat 与 indexRange

**Files:**
- Modify: `output/指数全景/position-math.js`（导出对象，靠近 `tradingWindow`）
- Test: `output/指数全景/tests/position_view.test.cjs`、`output/指数全景/tests/position_math.test.cjs:52`（导出键列表）

**Interfaces:**
- Produces（挂在 `PanoPositionMath` 上）：
  - `segmentStat(dates: string[], pcts: (number|null)[], from: string, to: string) -> {end: number, endDate: string, min: number, max: number} | null`：段无效（`segmentStatus({from,to}) !== 'ok'`）或闭区间 `[from, to]` 内没有非 null 的 pct → null；`end`/`endDate` 为区间内最后一个非 null 的 pct 及其日期。`dates` 升序。
  - `indexRange(times: number[], a: number, b: number) -> {from: number, to: number} | null`：`lo = min(a,b)`、`hi = max(a,b)`；`from` = 第一个 `times[i] >= lo` 的下标，`to` = 最后一个 `times[i] <= hi` 的下标；没有或 `from > to` → null。`times` 升序。

- [ ] **Step 1: 写失败测试**（`tests/position_view.test.cjs` 末尾追加）

```js
test('segmentStat', () => {
  const dates = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-08'];
  const pcts = [10, null, 30.5, 20, 50];
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-03', '2024-01-05'), { end: 20, endDate: '2024-01-05', min: 20, max: 30.5 });
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-01', '2024-12-31'), { end: 50, endDate: '2024-01-08', min: 10, max: 50 });
  assert.deepEqual(M.segmentStat(dates, pcts, '2024-01-02', '2024-01-03'), { end: 10, endDate: '2024-01-02', min: 10, max: 10 });
  assert.equal(M.segmentStat(dates, pcts, '2024-01-03', '2024-01-03'), null);
  assert.equal(M.segmentStat(dates, pcts, '2024-01-06', '2024-01-07'), null);
  assert.equal(M.segmentStat(dates, pcts, '2024-01-05', '2024-01-03'), null);
  assert.equal(M.segmentStat(dates, pcts, '', '2024-01-05'), null);
  assert.equal(M.segmentStat([], [], '2024-01-01', '2024-12-31'), null);
});

test('indexRange', () => {
  const t = [100, 200, 300, 400];
  assert.deepEqual(M.indexRange(t, 150, 350), { from: 1, to: 2 });
  assert.deepEqual(M.indexRange(t, 100, 400), { from: 0, to: 3 });
  assert.deepEqual(M.indexRange(t, 350, 150), { from: 1, to: 2 });
  assert.deepEqual(M.indexRange(t, 200, 200), { from: 1, to: 1 });
  assert.equal(M.indexRange(t, 210, 290), null);
  assert.equal(M.indexRange(t, 0, 50), null);
  assert.equal(M.indexRange(t, 450, 500), null);
  assert.equal(M.indexRange([], 0, 10), null);
});
```

并把 `tests/position_math.test.cjs:52` 的期望键列表加入 `'indexRange'`、`'segmentStat'`（保持字母序）。

- [ ] **Step 2: 运行** `cd output/指数全景 && node --test tests/position_view.test.cjs tests/position_math.test.cjs`，预期 FAIL（`M.segmentStat is not a function`、导出键不符）。
- [ ] **Step 3: 实现** 两个函数并加到 return 对象；`segmentStat` 复用已有 `segmentStatus`。
- [ ] **Step 4: 运行** `node --test tests/*.cjs`，预期全部 PASS。
- [ ] **Step 5: 提交** `git add output/指数全景/position-math.js output/指数全景/tests/position_view.test.cjs output/指数全景/tests/position_math.test.cjs && git commit -m "feat: 位置全景纯函数 segmentStat、indexRange"`

### Task 2: 时间段卡片置顶、统一分位段列、统一重绘入口

**Files:**
- Modify: `output/指数全景/position.js`（`render` 内：`segStatusText`、HTML 拼装、`addSegmentAt`、`rebuildSegs`、click/change 处理、表格）
- Modify: `output/指数全景/position.css`

**Interfaces:**
- Consumes: Task 1 的 `M.segmentStat`。
- Produces（Task 3 依赖，均在 `render` 闭包内）：
  - `tryAddSegment(from: string, to: string) -> {status: 'full'|'dup'|'added', c?: number}`：满 6 段→`full`；已有起止完全相同→`dup`；否则 push `{from, to, c: M.freeColorSlot(...)}`、`save()`、`rebuildSegs()`、`redrawSegmentViews()`，返回 `{status: 'added', c}`。
  - `addHintText(result, from, to) -> string`：按 Global Constraints 的三条文案。
  - `redrawSegmentViews()`：`drawQuadrants(); drawTrend(); drawTable();`（Task 3 的竖条在 `drawTrend` 内实现）。
  - `rebuildSegs()`：重建 `[data-pp-segs]`，清空 `[data-pp-seg-hint]`、`[data-pp-quad-hint]`、`[data-pp-trend-hint]`（不存在的跳过）。
  - `drawTable()`：把整个表格（含段列与说明）渲染进 `[data-pp-table]`。

- [ ] **Step 1:** 顶部时间段卡片与象限卡片按 Global Constraints 拆分；状态文字改为 `不在位置象限的总时段内`。
- [ ] **Step 2:** 抽出 `tryAddSegment`/`addHintText`/`redrawSegmentViews`；`addSegmentAt`（象限点点）改用它们，提示写到 `[data-pp-quad-hint]`，保留滚动补偿与 `showTipAt`；手动「+ 添加时间段」、删除、日期 change 改为调用 `redrawSegmentViews()`（日期 change 仍不重建面板，保持输入框焦点）。
- [ ] **Step 3:** 表格改为 `drawTable()` 渲染进 `<div data-pp-table>`（原 `.pp-table-wrap` 及说明在其内），加段列与说明句；`position.css` 补 `.pp-seg-col`（nowrap、右对齐）、`.pp-seg-dates`（块级小字、`var(--pd-mut)`）及 ≤760px 下段列不被压缩。
- [ ] **Step 4: 浏览器核对**（http.server 服务 `output/指数全景`，沪深300 `#/index/000300.SH`）：
  - 四张卡片顺序为 时间段/位置象限/分位走势/统一分位；
  - 手动加 2 段 → 表格多 2 列，表头色形与日期正确，格子格式符合约定（用 `PanoPositionMath.segmentStat` 在页面里独立算一个格子比对）；
  - 改段日期 → 表格列即时更新、输入框不失焦；删段 → 列消失；
  - 一段设在 2000-01-01~2000-02-01 → 状态为 `不在位置象限的总时段内`，表格该列全为 `—`，控制台无报错；
  - 滚到四张象限图处点一个点 → `[data-pp-quad-hint]` 显示「已加入…」，被点图 top 前后差 ≤ 2px；
  - 刷新后段与段列仍在；420 宽触摸模拟下 6 段时表格可横向滑动、段列文字不折行；1280 与 420 截图查看。
- [ ] **Step 5:** `node --test tests/*.cjs` 全过；提交 `feat: 时间段改为位置全景公共卡片，统一分位按时间段加列`。

### Task 3: 分位走势竖条与拖选加段

**Files:**
- Modify: `output/指数全景/position.js`（`drawTrend`、走势卡片 HTML、走势图事件绑定、click 处理）
- Modify: `output/指数全景/position.css`（按钮如需）
- Modify: `output/指数全景/README.md`（位置全景段）

**Interfaces:**
- Consumes: Task 1 `M.indexRange`；Task 2 `tryAddSegment`、`addHintText`、`redrawSegmentViews`、`rebuildSegs`、`[data-pp-trend-hint]` 由本任务加到走势卡片（放在 `[data-trend-note]` 之后）。
- Produces: 无新导出。

- [ ] **Step 1:** `drawTrend` 追加竖条系列（Global Constraints「走势竖条」），重绘仍用 `replaceMerge: ['series', 'yAxis']`。
- [ ] **Step 2:** 走势卡片标题行加「拖选加时间段」按钮；图表首次挂载后只绑定一次 `brushEnd`；按钮切换拖选模式（`takeGlobalCursor` key `brush`，`brushOption: {brushType: 'lineX', brushMode: 'single'}` / `{brushType: false}`），拖选期间 inside dataZoom `disabled: true`，退出后恢复。`brushEnd`：取 `areas[0].coordRange`，清选区（`dispatchAction({type: 'brush', areas: []})`）、退出模式，`indexRange` 无结果→提示 `选区内没有交易日`；否则 `tryAddSegment` 并写 `[data-pp-trend-hint]`、做滚动补偿（以走势图 top 为准）。
- [ ] **Step 3:** README（`output/指数全景/README.md` 位置全景段）改为说明：时间段在位置全景顶部，是公共参数；可在象限点点、在分位走势按「拖选加时间段」后横向拖选添加；分位走势以同色竖条标出各时间段；统一分位每段一列为段末 3 年分位（括号内为段内最低–最高）。
- [ ] **Step 4: 浏览器核对**（同 Task 2）：
  - 加 2 段 → 走势图出现 2 块同色竖条、顶部标签正确，悬停提示里没有「时间段」系列；
  - 按「拖选加时间段」，用 `chart.convertToPixel({xAxisIndex: 0}, '<日期>')` 取两个已知交易日的像素，按下-移动-松开 → 新段起止恰为这两天、`[data-pp-trend-hint]` 显示「已加入…」、按钮 `aria-pressed="false"`、选区矩形消失、走势图 top 前后差 ≤ 2px、系列未变暗；
  - 拖选模式下拖动不平移（dataZoom start/end 不变）；退出后 Ctrl 滚轮仍能缩放；
  - 选在两个交易日之间的空隙（周末）→ 提示 `选区内没有交易日`，不加段；已满 6 段 → 提示满；重复 → 提示已存在；
  - 鼠标停在走势图上时删段/加段 → 控制台无报错；
  - 420 宽触摸模拟：按钮后单指横拖可加段；未按按钮时竖滑仍滚动页面；
  - 截图查看。
- [ ] **Step 5:** `node --test tests/*.cjs` 全过；提交 `feat: 分位走势按时间段画竖条，可拖选加时间段`。

---

## 交付（控制者完成，不派子任务）

1. 确认 BusinessWeb（`/Users/train/work/gupiaoWS/BusinessWeb/.worktrees/panorama-merge`）`tools/index-panorama/` 的 position 三文件与两测试仍与本计划起点版本一致；复制 `position.js`、`position-math.js`、`position.css` 到 `tools/`、`public/`、`dist/` 的 `index-panorama/`，两测试到 `tools/index-panorama/tests/`；README 位置全景段同样措辞改到 `tools/index-panorama/README.md`（只改该段）。
2. `node scripts/index-panorama-sync.mjs check`、`cd tools/index-panorama && node --test tests/*.cjs`；4399 用禁用缓存的无头浏览器复核主要路径与全部指数无报错。
3. 交用户在 4399 预览（提醒强制刷新）；确认后只提交这些文件、推 main，推 batfish 分支。
