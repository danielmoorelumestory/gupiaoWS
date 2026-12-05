# 位置象限 局部缩放 + 点击加时间段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 四张位置象限图可局部缩放（Ctrl 滚轮/双指/框选/还原），点击任一点把其前后 15 个交易日加为时间段。

**Architecture:** 只改 `position.js`/`position.css`，新增纯函数 `tradingWindow` 到 `position-math.js`（UMD，node:test 覆盖）。缩放用 ECharts 内置 `dataZoom`（inside，x/y 各一，`filterMode: 'none'`）与 `takeGlobalCursor` 框选；每张图的缩放窗口记在 render 闭包里，每次 `setOption(notMerge)` 重绘时带回，保证重绘不弹回全貌。点击用图表实例的 `click` 事件，复用现有时间段的增加/保存/重绘流程。

**Tech Stack:** ES5 JS、ECharts（assets/echarts.min.js）、node:test、headless Chrome（CDP）做浏览器核对。

**Spec:** `docs/superpowers/specs/2026-12-05-position-quadrant-zoom-click-design.md`

**代码位置：** 在 `/Users/train/orca/workspaces/gupiaoWS/batfish/output/指数全景/` 开发并逐任务提交（与 BusinessWeb `tools/index-panorama/` 的 position*.js/css、tests 逐字节一致）；Task 3 再同步到 BusinessWeb `$B=/Users/train/work/gupiaoWS/BusinessWeb/.worktrees/panorama-merge` 的 tools/public/dist。

## Global Constraints

- 缩放：电脑 Ctrl+滚轮（触控板捏合即 ctrl+wheel）以光标为中心缩放；「框选」开启后拖框放大，框选一次后自动退出框选模式；放大后可拖动平移；手机双指缩放。
- 手机（`matchMedia('(pointer: coarse)')`）：未放大时单指上下滑动必须能滚动页面。
- 每张图标题行右侧两个 HTML 按钮：「框选」（`aria-pressed` 切换）、「还原」（未缩放时 `disabled`）。
- 放大后刻度自动加密：象限图轴去掉固定 `interval: 20`，改 `splitNumber: 5`，标签整数显示 `N%`、非整数保留 1 位；全貌时仍是 0/20/…/100%。50% 参考虚线保留。分位走势图的轴不变。
- 缩放在增删时间段、改日期、切总时段后保持；换指数/刷新回到全貌；不保存。
- 点击：任一散点（浅灰/过去位置、彩色时间段、最新位置）。窗口 = 本指数 `data.dates` 中该日往前第 15 个、往后第 15 个交易日，不足取到头。
- 满 6 段：不加，提示「最多 6 个时间段，请先删除一个」；起止完全相同的段已存在：不加，提示「该时间段已存在」；成功：提示「已加入时间段N：YYYY-MM-DD 至 YYYY-MM-DD」。提示放在时间段面板「+ 添加时间段」下方，`aria-live="polite"`。
- 悬停提示末行：「点击：加入前后15个交易日为时间段」。
- 不改：分位计算、统一分位表、分位走势图、已有时间段规则（颜色色位、保存键 `pano.position.view.v1`、状态文案）。

## Review Focus

1. 放大状态下点一个点加时间段 → 重绘后仍是同一放大窗口。（Task 2 浏览器核对）
2. 手机宽度、未放大时在图上单指竖向滑动 → 页面滚动，图不吞手势。（Task 1 浏览器核对：`pointer: coarse` 模拟 + touch 事件）
3. 点数据首尾附近的点 → 窗口截到首/末日，不报错。（Task 2 `tradingWindow` 测试）
4. 框选一次后 → 自动退出框选，「框选」按钮 `aria-pressed=false`，点击加段恢复可用。（Task 1 浏览器核对）
5. 某图因总时段无点被隐藏后再显示 → 不因残留缩放窗口报错；切总时段后放大窗口内可能没点，「还原」可用。（Task 1 浏览器核对）

---

### Task 1: 局部缩放（position.js / position.css）

**Files:**
- Modify: `output/指数全景/position.js`（`percentAxis`、`chartCards`、`drawQuadrants`、click 处理）
- Modify: `output/指数全景/position.css`

**Interfaces:**
- Consumes: 现有 `options.mountChart(el, option) -> chart|undefined`（detail.js 里 `echarts.init` + `setOption`，并 `PanoChartEdge.attach`）。
- Produces（Task 2 依赖）：render 闭包内 `zoomState[i] = {x:[startValue,endValue], y:[startValue,endValue]} | null`；函数 `zoomOption(i) -> Array`（返回该图带回窗口的 dataZoom 配置）；图表首次挂载后只绑定一次事件的位置（Task 2 在同处加 `click`）。

- [ ] **Step 1:** `percentAxis(name, quadrant)`：`quadrant` 为真时用 `splitNumber: 5`、formatter 函数（整数 `N%`，否则 1 位小数），否则保持原样（走势图调用不传）。
- [ ] **Step 2:** 卡片标题行改为标题 + 按钮组：`<button data-pp-zoom-box="i" aria-pressed="false">框选</button><button data-pp-zoom-reset="i" disabled>还原</button>`；CSS 让标题与按钮同行、按钮与现有 `.pp-seg button` 风格一致，窄屏不换行错乱。
- [ ] **Step 3:** 每张图 option 加 `dataZoom`：x、y 各一个 `type: 'inside'`，`filterMode: 'none'`，`zoomOnMouseWheel`：coarse 指针为 `true`、否则 `'ctrl'`；`moveOnMouseWheel: false`；`moveOnMouseMove`：仅在该图已缩放时为 `true`（未缩放时 `false`，保证手机滚动页面）；带回 `zoomState[i]` 的 `startValue/endValue`。另加隐藏 toolbox 的 `dataZoom` 功能以支持框选（`toolbox.show` 若为 false 时框选不生效，就用 `itemSize: 0` 等方式隐藏图标，以 Chrome 实测为准）。
- [ ] **Step 4:** 图表首次挂载后绑定一次 `datazoom`：从 `chart.getOption().dataZoom` 读 x/y 的 `startValue/endValue` 写入 `zoomState[i]`（回到 0–100 视为 `null`）；更新「还原」disabled 与 `moveOnMouseMove`；若处于框选模式则 `dispatchAction({type:'takeGlobalCursor', key:'dataZoomSelect', dataZoomSelectActive:false})` 并把「框选」`aria-pressed` 置 false。
- [ ] **Step 5:** 按钮：「框选」切换 `takeGlobalCursor` 的 `dataZoomSelectActive`；「还原」`dispatchAction({type:'dataZoom', start:0, end:100})`（x、y 都还原），`zoomState[i]=null`。
- [ ] **Step 6:** 浏览器核对（http.server 4411 服务 `output/指数全景`，headless Chrome CDP，脚本放 scratchpad）：Ctrl+滚轮放大后刻度出现非 20 的间隔；框选一次后自动退出框选且图已放大；放大后加一个时间段（点「+ 添加时间段」）窗口不变；切总时段窗口不变；还原回 0–100；`pointer: coarse` 模拟（`Emulation.setEmitTouchEventsForMouse` + `Emulation.setTouchEmulationEnabled`）下未放大时 `Input.dispatchTouchEvent` 竖向滑动后 `window.scrollY` 变化；某图隐藏再显示无异常；控制台无错误；1280 与 420 宽各截一图并查看。
- [ ] **Step 7:** `node --test tests/*.cjs` 全过；提交 `feat: 位置象限支持局部缩放（Ctrl 滚轮/双指/框选/还原）`。

### Task 2: 点击点加时间段（position-math.js / position.js）

**Files:**
- Modify: `output/指数全景/position-math.js`（导出 `tradingWindow`）
- Modify: `output/指数全景/tests/position_view.test.cjs`、`tests/position_math.test.cjs`（导出清单断言）
- Modify: `output/指数全景/position.js`、`position.css`

**Interfaces:**
- Consumes: Task 1 的 `zoomState`/`zoomOption` 与挂载后一次性绑定事件的位置；现有 `M.freeColorSlot(segments)`、`save()`、`rebuildSegs()`、`drawQuadrants()`。
- Produces: `PanoPositionMath.tradingWindow(dates: string[], date: string, n: number) -> {from: string, to: string} | null`：`date` 精确命中取其下标，否则取不晚于它的最后一个下标（早于首日取 0）；`from = dates[max(0, i-n)]`，`to = dates[min(len-1, i+n)]`；`dates` 为空或 `date` 非 `YYYY-MM-DD` 返回 `null`。

- [ ] **Step 1: 写失败测试**（`tests/position_view.test.cjs`），dates 用 40 个连续工作日（测试内生成）：
  - 中间第 20 个 → from 为第 5 个、to 为第 35 个（n=15）。
  - 第 3 个 → from 为第 0 个；倒数第 2 个 → to 为最后一个。
  - date 不在 dates 中（周六）→ 取其前一个交易日为中心。
  - date 早于首日 → 中心为第 0 个；`[]` → null；`'bad'` → null。
  - 更新 `position_math.test.cjs` 导出清单含 `tradingWindow`。
- [ ] **Step 2:** `node --test tests/position_view.test.cjs` → FAIL（`tradingWindow is not a function`）。
- [ ] **Step 3:** 实现并导出 `tradingWindow`。
- [ ] **Step 4:** 测试 PASS。
- [ ] **Step 5:** position.js：在 Task 1 挂载后一次性绑定处加 `chart.on('click', ...)`，只响应 `componentType === 'series' && seriesType === 'scatter'`；按 Global Constraints 处理满 6、重复、成功三种提示（新增 `<p class="pp-seg-hint" data-pp-seg-hint aria-live="polite">`，放在 `data-pp-segs` 外、紧随其后，避免 `rebuildSegs` 清掉）；成功时 push `{from, to, c: M.freeColorSlot(view.segments)}`，`save(); rebuildSegs(); drawQuadrants();`，不移动焦点。tooltip formatter 末尾加「点击：加入前后15个交易日为时间段」。
- [ ] **Step 6:** 浏览器核对（同 Task 1 方式）：点一个灰点 → 新段起止为其前后第 15 个交易日（与 `data.dates` 对照）、四张图出现该色点；放大状态下点击加段 → 窗口不变；点同一点两次 → 「该时间段已存在」；加满 6 段再点 → 「最多 6 个时间段，请先删除一个」；点首日附近的点 → from 为首日；刷新后新段仍在；控制台无错误。
- [ ] **Step 7:** `node --test tests/*.cjs` 全过；提交 `feat: 位置象限点击任一点加入前后15个交易日为时间段`。

### Task 3: 同步到 BusinessWeb 并在 4399 核对

**Files:**
- Modify: `output/指数全景/README.md` 与 `$B/tools/index-panorama/README.md` 的「## 位置全景」段（各加一句：象限图可 Ctrl 滚轮/双指/框选放大并还原；点击任一点把其前后 15 个交易日加为时间段）
- 复制：`position.js`、`position-math.js`、`position.css` → `$B/{tools,public,dist}/index-panorama/`；`tests/position_view.test.cjs`、`tests/position_math.test.cjs` → `$B/tools/index-panorama/tests/`

- [ ] **Step 1:** 先确认 `$B/tools/index-panorama/` 的上述文件与 batfish 本计划起点版本（Task 1 前的 HEAD）逐字节一致，否则停下报告。
- [ ] **Step 2:** 复制并 `cmp`；`cd $B && node scripts/index-panorama-sync.mjs check` 通过；`cd $B/tools/index-panorama && node --test tests/*.cjs` 全过。不跑 publish/restore，不在 BusinessWeb 暂存或提交。
- [ ] **Step 3:** 4399（`http://127.0.0.1:4399/index-panorama/#/index/000300.SH` 位置全景）复核：Ctrl+滚轮放大、框选、还原、点击加段、放大中点击加段窗口不变；控制台无错误（favicon 404 除外）；截图查看。
- [ ] **Step 4:** 提交 batfish README：`docs: 指数全景 README 补充位置象限缩放与点击加时间段`。
- [ ] **Step 5:** 交给用户在 4399 预览；用户确认后在 BusinessWeb 只提交上述 position 文件、测试与 README，推 main（账号见记忆 businessweb-push-account）。
