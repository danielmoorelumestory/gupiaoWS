# 指数全景：相关 ETF 区块与 63 只指数发布整合

2026-11-16，Claude worker（task_d1d876e9f3ed / ctx_ead4cd169998），负责前端与发布整合。

目标仓库 `/Users/train/work/gupiaoWS/BusinessWeb`，基于 `7ef0e0fc`。**未提交、未推送**，由 manager 审查后统一提交部署。

数据来自数据负责人（ctx_8a957ed1818b，63 只，`reports/new-index-expansion.md`）。ETF 目录来自 ETF 研究员（ctx_9b22b94b2272，`etf-catalog.js` / `data/etf_catalog.json`，`reports/etf-mapping.md`）。本 worker 没有改动数据包内容和产品目录。

## 1. 结论

| 项 | 结果 |
|---|---|
| 发布 | `node scripts/index-panorama-sync.mjs publish`：**63 只指数**，asOf 2026-11-16；ETF 目录 63 只指数，**56 只有直接跟踪 ETF** |
| 核对 | `check`：发布目录与源目录一致，数据包与 ETF 目录都有效 |
| 公开目录 | 只有 13 个白名单文件；研究报告、raw、`etf_catalog.json`、`etf_catalog.py` 都不在公开目录 |
| 包体积 | `data-bundle.js` 22,222,729 B（21.2 MiB），`etf-catalog.js` 204,137 B；都低于 Cloudflare Pages 单文件 25 MiB（26,214,400 B）上限，`data-bundle.js` 还剩约 3.8 MiB 余量 |
| 测试 | 前端 `node --test tests/*.cjs` **70/70**；`node --test scripts/index-panorama-sync.test.mjs` **12/12**；`vitest src/data/siteMap.test.ts` **20/20** |
| 浏览器验收 | 用发布目录 `public/index-panorama` 本地托管，桌面 1440×900 与 390×844（移动端模拟）都看过，截图见 `reports/etf-ui/` |

## 2. 实际入口

- 详情页：`/index-panorama/#/index/<代码>`，如 `#/index/000994.SH`。「相关 ETF」区块排在「这只指数的其他侧面」（温度计、回撤、小卡、盈利、成交）之后，「来源与覆盖」之前，不压主图首屏。
- 首页榜单：有直接 ETF 的指数在代码后显示「ETF n」小按钮。点击后进入详情，滚动到 ETF 区块并把焦点放上去。点击行的其他位置照旧进入详情顶部。
- 侧栏搜索：输入 ETF 代码或名称（≥2 个字符）就能找到对应指数。例如 `515880` 命中「全指通信设备」，不会命中 000994。

## 3. 改动

### 新文件 `tools/index-panorama/etf-view.js`（`window.PanoEtf`）

只读 `window.PANO_ETFS`，本身不带任何产品目录。

- **分组**：
  - 「直接跟踪本指数」只收 `relationship=tracks`，且 `benchmarkCode` 与本指数代码（或条目的 `benchmarkAliases`）是同一指数的产品。
  - 其余归入「相关主题（跟踪其他指数）」。每张卡都写明「实际跟踪：**名称** 代码」。
  - 标了 tracks、但实际跟踪别的指数的条目，降为相关主题，并注明“不是本指数”。
- **同一指数判定 `sameIndex`**：主体相同，并且后缀相容（任一方无后缀、后缀相同，或同为 SH/SZ/CSI）。
  - `000994.SH` = `000994.CSI` = `000994`。
  - `000001.SH` ≠ `000001.HK`。
  - `000300.SH` ≠ `399300`，深市镜像码只能通过 `benchmarkAliases` 显式声明。
  - 发布脚本里的判定与此一致。
- **只展示已核实条目**：缺代码、名称、交易所、实际跟踪指数、https 官方来源或核验日期的条目不进列表，区块底部只说明“n 条未展示”。
- **每条列出**：基金代码、名称、交易所（上交所/深交所）、实际跟踪指数、官方来源链接、核验日期，并提供「复制代码」（Clipboard API，失败时回退 execCommand，结果写入 aria-live）。
- **外链**：`target="_blank" rel="noopener noreferrer external" referrerpolicy="no-referrer"`，只接受 https。外链不经过 hash 路由；app.js 只拦截 `a.side-link` / `.side-home`，不会把外链当 SPA 路由。
- **没有直接产品时**明说：“暂无已核实的直接跟踪 ETF：没有找到跟踪「X」（代码）的产品。”有相关主题时补一句“走势与本指数不同”。目录未加载时显示“ETF 目录未加载”。这几种情况都不显示成加载失败。
- **不排序、不推荐**：不展示收益和规模，不接买卖。产品多于 5 只时只显示前 4 只，其余折叠在“展开其余 n 只（按目录顺序，非排名）”里。
- 区块底部显示目录 notes，以及“目录核验日期；份额、费率、规模等以基金公司与交易所最新公告为准”。

### 其他前端

- `detail.js`：在 `draw()` 中插入 ETF 区块（PanoEtf 未加载时整块省略），点击委托给 `PanoEtf.handleClick`。十字线吸附与 tooltip 代码未改。
- `home.js`：榜单名称格加 `etfTag`，数量由 `PanoEtf.directCount` 动态计算，相关主题不计入；新增 `open-etf` 动作和 `onSelectEtf` 回调。
- `app.js`：
  - `onSelectEtf` 设置一次性标记，路由完成、焦点复位之后再滚动并聚焦 `#pd-etf`；
  - 搜索匹配 ETF；
  - CSV 导入接受数据包里已有的分类（之前只认写死的六类）；
  - 侧栏分类说明改为「行业指数：中证全指一级行业及细分行业」和「行业与主题：红利、消费、科技、医药、周期等主题」。
- `detail.css` / `styles.css`：ETF 卡片网格用 `minmax(min(100%,300px),1fr)`，长名称用 `overflow-wrap:anywhere`，≤560px 时收紧内边距；另加榜单小按钮样式。
- `index.html`：在 `data-bundle.js` 之后加载 `etf-catalog.js`，在 `chart-edge.js` 之后加载 `etf-view.js`。

### 发布脚本 `scripts/index-panorama-sync.mjs`

- `PUBLIC_FILES` 加入 `etf-view.js` 和 `etf-catalog.js`（共 13 个文件）。
- 新增 `validateEtfCatalog`：
  - schemaVersion 必须为 1，verifiedAt 为 ISO 日期；
  - indices 的键必须在数据包中；
  - 每条产品都有必填字段，sourceUrl 为 https，verifiedAt 为 ISO 日期；
  - relationship 只能是 tracks 或 related_theme；
  - **tracks 必须跟踪本指数或其 benchmarkAliases**；
  - 同一指数下 code+exchange 不重复；
  - benchmarkAliases 必须是非空字符串数组。
- `publish` 在复制前校验 ETF 目录，任何错误都整次拒绝发布；`check` 也做同样的校验。发布成功时输出 ETF 汇总。`MIN_INDICES=36` 的下限保护没有改。
- 新增 `directEtfCounts` 和 `sameIndex`，都有测试。

### 文案与文档

- `src/data/siteMap.ts`：入口描述去掉「36 只」，改为“宽基与行业主题指数……详情附已核实的相关 ETF”。
- `docs/index-panorama.md`：
  - 数量改为“以数据包为准”；
  - 目录表改为 13 个文件，加入 `etf-catalog.js`；
  - 新增「ETF 目录」一节（schema、tracks/related_theme、benchmarkAliases、发布校验规则、前端兜底）。
- 根 `README.md`：去掉「36 只」。
- `tools/index-panorama/README.md`：在 11-15 的覆盖快照前注明那是 36 只时期的历史记录（数据负责人也改了这个文件）。

## 4. 浏览器验收（真实 63 只数据 + 真实目录，发布目录本地托管）

| 页面 | 直接 | 相关 | 结果 |
|---|---|---|---|
| 000994.SH 全指通信 | **0** | 3（560300/560690/563010，实际跟踪 931235 中证电信主题） | 显示“暂无已核实的直接跟踪 ETF”；515880/515050 没被当作直接产品；首页无「ETF」按钮 |
| 399986.SZ 中证银行 | 12 | 0 | 显示 4 只，其余 8 只折叠；首页「ETF 12」 |
| 930713.CSI 人工智能（新增） | 6 | 0 | 显示 4 只，其余 2 只折叠 |
| H30184.CSI 全指半导体（新增） | 1 | 0 | H 开头的代码正常 |
| 399809.SZ 保险主题（新增，无 ETF） | 0 | 0 | 实话空态，并显示目录 notes |
| IXIC.US 纳斯达克综指 | 0 | 3（纳指 ETF 跟踪 NDX） | 相关主题单独列出 |
| 000300.SH 沪深300 | 25 | 0 | 深市产品通过别名 399300 算作直接 |
| DJI.US 道琼斯 | 1 | 0 | 513400 通过别名 DJIA 算作直接 |

- **首页**：
  - 顶栏和侧栏都是「63 只」；
  - 分类计数 4+4+5+28+16+6=63；
  - 「ETF n」按钮 56 个，n 合计 340，与脚本 `directEtfCounts` 一致（另有 7 条相关主题，合计 347 条）；
  - 「行业与主题」筛选下有 26 个按钮。
  - 点击「ETF 2」进入详情后，焦点落在 `#pd-etf`（预检时验证过）。
- **复制**：点击「复制代码」后状态显示“已复制 xxxxxx”。
- **外链**：000994 的 3 个链接都是 `https://www.sse.com.cn/...`，`_blank`，`noopener noreferrer external`。目录中的 347 条来源只有 www.sse.com.cn（216 条）和 fund.szse.cn（131 条）两个域名。
- **390 窄屏**：000994、银行、人工智能、保险主题、沪深300 的详情页和首页，`scrollWidth` 都是 390，ETF 区块内没有元素超出视口。ETF 区块高度：000994 为 780px，有折叠的为 672px，空态为 211px。
- **十字线吸附不回归**（桌面主图 PE，近 10 年）：
  - 930713.CSI：左轴边距显示 2016-11-16 51.09，右轴边距显示 2026-11-16 31.58，都等于序列首末点；
  - 000994.SH：左边显示 2016-11-16 46.99，右边显示 2026-11-16 24.58；
  - chart_edge 单测通过。
- **新增指数 H30269.CSI 红利低波**：CSV 导出 5072 行，表头正确；收藏后出现在「★ 我的收藏」，取消收藏后恢复。
- **控制台**：只有本地 http.server 缺 `/favicon.ico` 的 404，与本次改动无关（线上站点根目录有 favicon）。

截图（`output/指数全景/reports/etf-ui/`）：
- `01-home-desktop.png`
- `02-000994-desktop-firstscreen.png`（首屏仍是主图，没有被 ETF 区块挤掉）
- `03-000994-desktop-etf.png`
- `04-bank-399986-desktop-etf.png`
- `05-new-ai-930713-desktop-etf.png`
- `06-noetf-399809-desktop-etf.png`
- `07-home-rank-etf-tags-desktop.png`
- `08-000994-390-etf.png`
- `09-bank-390-firstscreen.png`
- `10-bank-390-etf.png`
- `11-new-ai-390-etf.png`
- `12-noetf-399809-390-etf.png`

此前用合成目录做过布局预检，那批截图没有放进来，也不作为验收依据。

## 5. 给 manager 的提交提示

- 本 worker 的文件：
  - `tools/index-panorama/{etf-view.js, detail.js, detail.css, home.js, app.js, styles.css, index.html}`
  - `tools/index-panorama/tests/{etf_view.test.cjs, app.test.cjs}`
  - `scripts/index-panorama-sync.{mjs, test.mjs}`
  - `docs/index-panorama.md`、`src/data/siteMap.ts`、`README.md`
  - `tools/index-panorama/README.md`（与数据负责人共改）
  - 以及发布产物 `public/index-panorama/*`（含新增的 `etf-view.js`、`etf-catalog.js`）
- `openspec/changes/rewrite-tools-in-react/` 是之前就有的未跟踪目录，没有动。
- 定时工作流：`etf-catalog.js` 需要在源目录提交（它没有被 `.gitignore` 忽略），否则 CI 的 `publish` 会因为“源目录缺少 etf-catalog.js”失败。ETF 目录是一次性的核验快照，不会随每日刷新自动更新。
- 风险：`data-bundle.js` 还剩约 3.8 MiB 就到 Cloudflare 25 MiB 上限。以后继续加指数或拉长历史，需要先考虑拆包或压缩。
