# 指数全景：十字光标在左右边界吸附首末观测

2026-11-16，Claude worker（task_95546a7afd14 / ctx_daba69ff1862）。

BusinessWeb 提交 `7ef0e0fc`，基于 `bd542232`，**未推送**。数据包未改，`openspec/changes/rewrite-tools-in-react/` 未动。

## 1. 复现（修复前，本地源目录，上证 000001.SH 主图 PE）

本地用 http.server 托管 `tools/index-panorama`，在 Chrome 中对图表画布派发 mousemove。

主图绘图区 x=52、宽 993。在纵向中线上取以下横坐标：

| 鼠标位置 | 提示 |
|---|---|
| 左轴边距（x−10） | **无提示** |
| 左边线正好 1 个像素（x） | 2016-11-16 16.03 |
| 边线内 1px | 2016-11-21 16.10（10 年约 3.7 天/像素，已经不是首日） |
| 边线内 1px（右） | 2026-11-13 14.48 |
| 右边线正好 1 个像素 | 2026-11-16 14.39 |
| 右轴边距（+8） | **无提示** |

原因：
- ECharts 的坐标轴提示只在 grid 内触发。
- 首末观测恰好落在 grid 左右边线上，必须停在那 1 个像素才能看到；再往外进入轴边距（左 52px，右 18 或 52px），提示就消失。
- 只开 `axisPointer.snap` 不能解决轴边距不触发的问题。
- X 轴范围本身没有问题：时间轴 extent 正好等于首末数据日期，没有未来空白段。

## 2. 实现（最小改动）

**新增 `tools/index-panorama/chart-edge.js`**（`PanoChartEdge`，约 45 行，UMD 写法，浏览器和 node 测试都能加载）
- 监听 zr `mousemove`：鼠标纵向在 grid 上下范围内、横向在左右轴边距里时，把 x 钳到 grid 边线，然后 `dispatchAction({type:'showTip', x, y})`。
- 取哪个点仍由 ECharts 自己决定：它在当前 dataZoom 过滤后的可见数据里找离边线最近的**真实观测**。
- 因此：
  - 缩放后吸附的是可见区间的端点，不会跳到全历史首尾；
  - 不会选到没有数据的日期；
  - 提示里的日期和值都来自该观测本身。
- 以下区域不处理，行为与原来完全一样：grid 内部、上下边距（轴名、X 轴标签、dataZoom 滑块）。
- 监听 zr `globalout`：鼠标离开图表时 `hideTip`。

**`detail.js`**
- `mountChart` 统一 attach，覆盖主图（PE/价格/PB 等）、回撤、估值与盈利（PE/EPS 双轴）、成交热度（成交额/点位双轴）。
- `baseOption` 的 tooltip axisPointer 显式写明 `snap: true`。
- `tooltipFmt` 对同一系列只列一次。原因是 lttb 抽样后末点在数据里出现两次，原来在右边线上会显示两行「收盘点位」；修复前在边线像素上也能复现。

**`home.js`**
- 首页叠加图（类目轴）attach，并显式 `snap: true`。

**其他**
- `index.html` 引入 `chart-edge.js`。
- `scripts/index-panorama-sync.mjs` 的 `PUBLIC_FILES` 加入 `chart-edge.js`（公开文件 10 → 11 个），已发布到 `public/index-panorama`。
- `docs/index-panorama.md` 补充说明。

**保持不变**
- 十字横纵线、tooltip `confine`、数值格式、来源说明、数据都没有改。
- grid 留白没改：X 轴首末刻度标签没有被裁切；边线处 axisPointer 的日期标签由 ECharts 限制在容器内，截图中完整可见。

**稀疏或不同源的线**
- ECharts 的 axis 提示只列出离指针最近、且日期相同的系列。
- 例如上证在缩放窗口左边线：PE 首个可见日是 2017-05-02，EPS 是 05-03，提示只显示 PE 2017-05-02，不会给 EPS 编造同日值。
- 下面的测试 3 专门覆盖“EPS 末点早于 PE”的情况。

## 3. 浏览器证据

### 3.1 修复后的本地源目录：Chrome DevTools 派发 mousemove

桌面宽度 1063/693/511px。

| 图 | 左边距 | 右边距 | 绘图区中部 / 滑块区 |
|---|---|---|---|
| 主图 PE | 2016-11-16 16.03 | 2026-11-16 14.39 | 中部正常；滑块区不显示 |
| 回撤 | 2016-11-16 0.00% | 2026-11-16 −15.09% | 同上 |
| PE+EPS 双轴 | 2016-11-16 PE 16.03 | 2026-11-16 PE 14.39、EPS 0.790 | 同上 |
| 成交额+点位双轴 | 2016-11-16 2,448.55 / 3,205.06 | 2026-11-16 7,062.14 / 3,602.57（已去重） | 同上 |
| 首页叠加（4 指数） | 2020-01-02 全部 100.00 | 2026-11-16 116.77 / 100.49 / 126.59 / 119.02 | 同上 |

**缩放后**
- 主图 30–60%：可见首末为 2019-11-18 12.63 和 2022-11-16 11.59，左右边距的提示与之完全一致。
- 首页叠加 40–70%：可见首末为 2022-09-28 和 2024-10-25，左右边距一致。

**交互不受影响**
- 滑块拖动：30–60 → 19.93–49.93。之后右边距吸附到新窗口末点 2021-11-12。
- 绘图区内拖拽平移：19.93–49.93 → 16.91–46.91。
- 离开图表：约 100ms 后提示隐藏，十字线消失。

**窄屏**（DevTools 模拟 390×844、mobile、touch，图宽 340）
- 主图、回撤、PE+EPS、成交四张图，左右边距都吸附到 2016-11-16 / 2026-11-16。
- 缩放 50–75% 后吸附到 2021-11-16 / 2024-05-17；EPS 在这两个日期确实有观测。
- tooltip 都在容器内。

### 3.2 真实鼠标：Claude in Chrome 的 hover 与滚轮

视口 1645px。

- **主图**（源目录）：真实滚轮缩放到 4.14–95.05% 后：
  - 右边距 → 2026-05-19 16.11，左边距 → 2017-04-17 16.19，都等于可见区间首末；
  - 移出图表后 tooltip 为 opacity 0 / hidden。
- **`public/` 发布副本**：
  - 首页叠加：右边距和左边距吸附正常。
  - 估值与盈利双轴：右边距在未缩放和真实滚轮缩放（4.5–95.5%）后都吸附正常；缩放后左边距 → 2017-05-02 PE 15.73（只有 PE，没有编造 EPS）。

截图在 `reports/chart-edge-snap/`：

| 文件 | 内容 |
|---|---|
| `overlay-right-margin.png` | 首页叠加，右边距 → 2026-11-16 |
| `overlay-left-margin.png` | 首页叠加，左边距 → 2020-01-02，全部 100 |
| `earn-dual-axis-right-margin.png` | 双轴右边距 → 2026-11-16，PE 14.39 / EPS 0.790，右轴 y 标签正常 |
| `earn-dual-axis-zoomed-right-margin.png` | 滚轮缩放后右边距 → 2026-06-03（窗口末点） |

## 4. 测试

**新增 `tools/index-panorama/tests/chart_edge.test.cjs`**（4 项）
- 用真实 `assets/echarts.min.js`，在 jsdom 中以 SVG 渲染，向 zr 根节点派发 mousemove，从 tooltip formatter 收到的参数断言选中的观测。
  1. `edgePoint` 的区域判定：边距内处理；grid 内、滑块所在下边距、上边距不处理。
  2. 时间轴：左右边距对应首末观测；`dataZoom` 40–60% 后对应可见区间端点，且断言不等于全历史首尾；滑块区不触发。
  3. PE 加稀疏 EPS（EPS 末点早 20 天）：右边距只出现 PE，所有值都与原始观测的日期和值一致。
  4. 类目轴（首页叠加）：首末和缩放后的窗口端点。
- **反证**：把 `attach` 临时改成空函数，第 2–4 项失败（3 fail），说明测试检测的是行为，不是照抄实现。

**运行结果**
- `node --test tests/*.cjs`：59/59 通过。
- `node --test scripts/index-panorama-sync.test.mjs`：7/7 通过。
- `npm run index-panorama:publish`：观测与上一版相同，只有元数据变化。
- `npm run index-panorama:check`：一致。
- 没有跑 Python 网络刷新。

**注意**：CI 的测试步骤没有安装 npm 依赖，jsdom 不可用时第 2–4 项自动 skip；本机根目录 `node_modules` 有 jsdom，已实际运行通过。

## 5. 剩余说明

- 光标在右边线时，ECharts 的 tooltip 浮框可能盖住底部 axisPointer 日期标签的一部分。标签本身没有被裁切，浮框首行也显示同一日期；这是原有的布局行为，本次没改。
- 触屏：zr 把 touchmove 也当作 mousemove，同样会吸附；真机触屏没有测，只用 DevTools 模拟了 touch 视口。
- 本次没有推送，也没有部署；二审通过后推送 main，即可由 Cloudflare 构建。

## Codex 二审与上线

2026-11-16：独立运行4项真实ECharts端点/缩放/稀疏序列测试全部通过（未skip），发布check通过。7ef0e0fc已推main，Cloudflare Pages检查success。线上chart-edge.js、detail.js与提交文件逐字节一致；canonical /index-panorama/ HTML实际引入chart-edge.js。直接index.html请求有规范路径重定向，已沿重定向复核。数据包未改。
