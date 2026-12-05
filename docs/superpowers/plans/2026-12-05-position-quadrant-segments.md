# 位置象限 多时间段高亮 + 自定义总时段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 位置象限四张图支持「自定义」总时段与最多 6 个彩色时间段高亮，选择存浏览器本地。

**Architecture:** 纯函数（区间计算、裁剪、段状态、存储状态校验）加到 UMD 模块 `position-math.js` 的 `PanoPositionMath`，用 node:test 覆盖；`position.js`（浏览器 IIFE）负责控件、localStorage 读写与 ECharts 绘制。发布走 `scripts/index-panorama-sync.mjs publish`，再把 `public/index-panorama` 的改动文件复制到 `dist/index-panorama` 供 4399 预览。

**Tech Stack:** 原生 JS（ES5 风格，与现有文件一致）、ECharts（已打包在 assets）、node:test。

**Spec:** `docs/superpowers/specs/2026-12-05-position-quadrant-segments-design.md`

**代码根目录：** `B=/Users/train/work/gupiaoWS/BusinessWeb/.worktrees/panorama-merge`，源码在 `$B/tools/index-panorama/`。

## Global Constraints

- 总时段按钮：近1个月/近3个月/近半年/近1年/近3年/近5年/全部 之后加「自定义」。
- 时间段最多 6 个；所有指数共用；刷新、换指数保留；总时段选择（含自定义日期）也保留。
- 总时段决定显示范围，时间段只在总时段内高亮。
- 段在当前总时段内无点：该行标注「当前总时段内无数据」；起日晚于止日：提示且不画该段。
- 新加时间段默认填总时段最后 30 天。
- 不改：分位计算 `build`、统一分位表、分位走势图。
- localStorage 键：`pano.position.view.v1`；存储不可用时只在本次页面有效，不报错。

## Review Focus

1. 别的指数存下的时间段落在本指数数据之外 → 该段显示「当前总时段内无数据」，其他段正常。（Task 1 `clipPoints` 测试 + Task 2 浏览器核对）
2. localStorage 里是旧格式/损坏 JSON/被禁用 → 回落默认（近3年、无时间段），页面不报错。（Task 1 `normalizeView` 测试）
3. 删除时间段后图上残留旧颜色系列 → 重绘必须整体替换 series（`notMerge: true`）。（Task 2 浏览器核对）
4. 自定义总时段只填了一端 → 另一端视为不限。（Task 1 `clipPoints` 测试）
5. 在日期框里修改时整块重建导致失焦 → 改日期只更新状态文字和图，不重建行。（Task 2 浏览器核对）

---

### Task 1: 纯函数与测试（position-math.js）

**Files:**
- Modify: `$B/tools/index-panorama/position-math.js`（导出对象，约 258 行）
- Create: `$B/tools/index-panorama/tests/position_view.test.cjs`

**Interfaces（新增导出，全部挂在 `PanoPositionMath` 上）:**
- `MAX_SEGMENTS = 6`
- `SPANS = [30, 91, 183, 365, 1096, 1826, 0]`（天，0=全部）
- `presetRange(lastDate: string, spanDays: number) -> {from: string|null, to: string|null}`：0 → 两端 null；否则 `to=lastDate`，`from=lastDate 往前 spanDays 天`（UTC 日历日，与现有 `Date.parse(lastDate) - spanDays*86400000` 同口径）。
- `clipPoints(points: Array, from: string|null, to: string|null) -> Array`：按 `point[2]`（ISO 日期）闭区间筛选；`null`/`''` 为不限。
- `segmentStatus(seg: {from: string, to: string}) -> 'ok'|'incomplete'|'reversed'`。
- `normalizeView(raw: any) -> {span: number|'custom', custom: {from: string, to: string}, segments: Array<{from: string, to: string}>}`：span 不在 `SPANS` 且不是 `'custom'` → 1096；日期非 `YYYY-MM-DD` 置 `''`；segments 非数组 → `[]`，非对象项丢弃，截到 6 个；custom 缺失 → `{from:'',to:''}`。

- [ ] **Step 1: 写失败测试** `tests/position_view.test.cjs`（`require('../position-math.js')`）：
  - `presetRange('2026-12-04', 30)` → `{from:'2026-11-04', to:'2026-12-04'}`；`presetRange('2024-03-01', 1)` → from `'2024-02-29'`；`presetRange('2026-12-04', 0)` → `{from:null,to:null}`。
  - `clipPoints` 用点日期 `['2024-01-01','2024-06-01','2025-01-01']`：`('2024-06-01','2025-01-01')` 留后两个（闭区间）；`(null,'2024-06-01')` 留前两个；`('', '')` 全留；`('2030-01-01', null)` → `[]`。
  - `segmentStatus`：`{from:'2024-01-01',to:'2024-02-01'}`→ok；`{from:'2024-02-01',to:'2024-01-01'}`→reversed；`{from:'',to:'2024-01-01'}`→incomplete；同日→ok。
  - `normalizeView`：`null`、`'x'`、`{span: 7}` → `{span:1096, custom:{from:'',to:''}, segments:[]}`；`{span:'custom', custom:{from:'2023-01-01',to:'bad'}}` → custom `{from:'2023-01-01',to:''}`；8 个合法段 → 只留前 6；`segments:[null, 3, {from:'2024-01-01',to:'2024-02-01'}]` → 只留 1 个；`{span:0}` → span 0。
- [ ] **Step 2: 运行** `cd $B/tools/index-panorama && node --test tests/position_view.test.cjs`，预期 FAIL（`presetRange is not a function`）。
- [ ] **Step 3: 实现** 上述四个函数与两个常量，加到 return 对象；复用文件里已有的 `DATE_RE`。
- [ ] **Step 4: 运行** `node --test tests/position_view.test.cjs tests/position_math.test.cjs`，预期全部 PASS。

### Task 2: 控件、持久化与绘制（position.js / position.css）

**Files:**
- Modify: `$B/tools/index-panorama/position.js`（`spans`、`render` 中「位置象限」section、`drawQuadrants`、click 处理）
- Modify: `$B/tools/index-panorama/position.css`

**Interfaces:**
- Consumes: Task 1 的 `PanoPositionMath.presetRange/clipPoints/segmentStatus/normalizeView/MAX_SEGMENTS`。
- Produces: 页面行为，无新导出。

- [ ] **Step 1: 状态与存储**：`render` 开头 `view = normalizeView(读 localStorage 'pano.position.view.v1')`，替代局部 `spanDays`；每次改动后 `save()`（try/catch）。
- [ ] **Step 2: 总时段控件**：`spans` 末尾加 `['custom','自定义']`；按钮组下方一行 `<input type="date" data-pp-custom="from|to">`，`min/max` 为本指数 `data.dates` 首末，仅 `view.span==='custom'` 时显示。首次切到自定义且 custom 为空时，用切换前的 `presetRange` 结果填入（全部则 from=首日，to=末日）。custom 起日晚于止日：该行显示提示，四图按无点处理。
- [ ] **Step 3: 时间段面板**：位于图例上方。每行：色块、起止日期框（`data-pp-seg-from/to`、`data-seg` 为下标）、状态文字、删除按钮；末尾「+ 添加时间段」，满 6 个时禁用。添加/删除时重建面板；改日期（`change` 事件）只更新该行状态文字并重绘。新段默认 `to=当前范围 to||末日`，`from=to 往前 30 天`。
- [ ] **Step 4: 颜色**：6 色分类色板，与最新位置 `#996016`、浅灰底点、蓝色 `#2567a8` 都区分开；按 dataviz skill 的方法挑选与校验。
- [ ] **Step 5: 绘制**：`range = custom ? view.custom : presetRange(lastDate, view.span)`，`points = clipPoints(q.points, range.from, range.to)`。有至少一个 `ok` 段时底层点与轨迹改浅灰；没有段时保持现有蓝色渐变。每个 `ok` 段加一条同色细线 + 同色散点（大于底层点，`z` 低于最新位置），series 名为「时间段N」；tooltip 首行加所属系列名。`setOption(graph, { notMerge: true })`。每行状态：段为 ok 且四张图在总时段内都没有该段的点 → 「当前总时段内无数据」；reversed →「起日晚于止日」；incomplete →「请填写起止日期」。
- [ ] **Step 6: 图例**：保留「过去位置」「所选时段最后一次同日观测」，有时间段时「过去位置」文案改为「其他日期」且色点为浅灰。
- [ ] **Step 7: 运行全部前端测试** `cd $B/tools/index-panorama && node --test tests/*.cjs`，预期全部 PASS。

### Task 3: 发布、预览核对、同步副本

**Files:**
- Modify: `$B/tools/index-panorama/README.md`（位置全景一节补一段说明）
- 发布产物：`$B/public/index-panorama/position*.{js,css}`、`$B/dist/index-panorama/` 同名文件
- 同步：`/Users/train/orca/workspaces/gupiaoWS/batfish/output/指数全景/` 的 `position.js`、`position-math.js`、`position.css`、`tests/position_view.test.cjs`

- [ ] **Step 1:** `cd $B && node scripts/index-panorama-sync.mjs publish`，再把 `public/index-panorama/{position.js,position-math.js,position.css}` 复制到 `dist/index-panorama/`；`node scripts/index-panorama-sync.mjs check` 预期通过。
- [ ] **Step 2: 浏览器核对** `http://127.0.0.1:4399/index-panorama/#/index/399006.SZ` 位置全景：切自定义并改日期；加 2 段、改日期时不失焦；删一段后图上无残留颜色；加满 6 段按钮禁用；刷新后状态仍在；换到另一指数状态仍在；手动写坏 localStorage 后刷新不报错；控制台无错误；窄屏（≤760px）布局可用。
- [ ] **Step 3:** 复制到 batfish 副本，`cd output/指数全景 && node --test tests/position_view.test.cjs tests/position_math.test.cjs` 通过。
- [ ] **Step 4:** 交给用户在 4399 预览。用户确认后才提交推送（BusinessWeb 该工作区还有大量未提交的其他改动，提交范围届时与用户确认）。
