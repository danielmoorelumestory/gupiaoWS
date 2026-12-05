# 指数全景接入 BusinessWeb：集成报告（待二审）

2026-11-16，Claude worker（task_8d59ab20aeb9 / ctx_c2261fcc21e7）。

- 仓库：`/Users/train/work/gupiaoWS/BusinessWeb`，分支 `feat/index-panorama`，基于最新的 `origin/main`（bcbb2258）新建。
- 原来的检出分支是 `sync/upstream`，切走时工作区干净。
- 本次**没有提交、推送，也没有触发部署**。
- 未跟踪的 `openspec/changes/rewrite-tools-in-react/` 保持原样，没有加入任何改动。
- 源目录只读过一次，只写了本报告。

## 1. 结论

- 指数全景以同仓库自包含模块的方式接入主站：
  - 源目录 `tools/index-panorama/`；
  - 发布目录 `public/index-panorama/`，只放 10 个页面运行文件；
  - 主站入口：投资首页「第五步 · 工具与参考」→「指数全景」，排在 DCF 之后；同组切换条也有这一项。
- 路由：
  - 首页 `/index-panorama/#/panorama`；
  - 详情 `/index-panorama/#/index/<代码>`，例如 `#/index/000300.SH`；
  - `/index-panorama` 会 308 跳转到 `/index-panorama/`。
- 原有功能全部保留：侧栏分类与搜索、收藏、横向比较、CSV 导入导出、十字参考线、15 只指数的原站 EPS，以及全部数据说明。
- 刷新与发布：
  - 刷新用协作 worker 的 `refresh_runner.py`；
  - 新增 `.github/workflows/index-panorama.yml`，周一至周五 `30 12 * * 1-5`（北京 20:30），另有 `workflow_dispatch`。
- 部署触发沿用现有的 Cloudflare Pages Git 集成，不需要新增任何 secret（证据见第 5 节）。真实的 CI 运行和线上部署要在推送后确认，目前**不能声称已部署成功**。

## 2. 修改文件

**修改（7 个）**

| 文件 | 改动 |
|---|---|
| `src/data/notesLinks.ts` | 新增 `INDEX_PANORAMA_PATH`、`isStaticToolPath` |
| `src/components/SmartLink.tsx` | `/index-panorama/` 用普通 `<a>` 整页加载，不走 SPA 路由 |
| `src/data/siteMap.ts` | 工具组新增「指数全景」 |
| `src/data/siteMap.test.ts` | 同步更新断言 |
| `src/components/SectionChrome.test.tsx` | 同步更新断言 |
| `package.json` | 新增 5 个 `index-panorama:*` 脚本 |
| `README.md` | 增加一行介绍 |

**新增**

| 路径 | 内容 |
|---|---|
| `tools/index-panorama/` | 共 305 个入库文件，约 30 MB（含 13.7 MB 数据包，见下） |
| `public/index-panorama/` | 页面运行文件 |
| `scripts/index-panorama-sync.mjs` | 发布、取回、核对脚本 |
| `scripts/index-panorama-sync.test.mjs` | 上面脚本的测试 |
| `.github/workflows/index-panorama.yml` | 定时刷新 workflow |
| `docs/index-panorama.md` | 使用与维护说明 |

**源目录 `tools/index-panorama/` 的构成**

- 包含：前端源码、`fetch_data.py`、`providers/`、`refresh_runner.py`、`tests/`、`requirements*.txt`、`data/store`、`data/providers`（含 accum 与 EPS raw），以及 `reports/` 口径文档、审计脚本、baseline 和 `remote-refresh-readiness.md`。
- 不包含：`.venv`、`__pycache__`、`tasks/`（任务回执）、截图、evidence、浏览器审计 json、`TEAM.md`/`ROUND2.md`、备份与锁。
- 不入库、交给 `actions/cache` 的大 raw：`domestic_raw` 中非 `accum_*` 的文件、`supplemental_raw/shiller`。
- 敏感信息检查：做过关键词扫描，未发现凭据或 token；EPS raw 只有脱敏后的序列。

**与源应用的差异：仅站点化文字（3 个文件）**

- `index.html`：标题改为「指数全景 · BusinessWeb」，副标题由「本地离线 · 收盘数据」改为「收盘数据 · 静态数据包」，新增「返回主站」按钮；
- `home.js`：同样改了「本地离线」标签；
- `app.js`：改了 `document.title`。
- 另新增 `tools/index-panorama/package.json`（`type: commonjs`）。原因是根目录 `type: module` 会让 `node --test tests/*.cjs` 加载 app.js 失败，加上后 55/55 通过。
- 数据、计算、选源都没有改。数据包与源目录 07:06:29Z 生成的版本逐字节一致：asOf 2026-11-13，PE 仍是本地已核实口径。

**数据包只提交一份**

- 只提交 `public/index-panorama/data-bundle.js`，源目录的副本被 `.gitignore` 忽略。
- 刷新或测试前，`index-panorama-sync.mjs restore` 会把它取回源目录。
- `check`（也在 `test:scripts` 里）核对两边前端逐字节一致、数据包结构有效。

## 3. 构建与检查结果（都在本机实际运行）

| 检查 | 结果 |
|---|---|
| `npm test -- --run` | 141 个文件，1003 个测试全部通过 |
| `npm run test:scripts` | 122 通过，0 失败（含本次新增 7 个） |
| `npm run typecheck` | 通过 |
| `npm run test:functions` | passed |
| `npm run build`（`VITE_NOTES_PATH=/note/`） | 成功，`dist/index-panorama/` 与 public 一致，prerender 2115 页。构建生成的 `public/changelog.json` 改动已还原 |
| 源模块测试（venv：xlrd 2.0.1） | Python 119 OK（1 skip），JS 55/55 |
| `npm run index-panorama:check` | 一致，数据包有效 |
| `manager_audit.py` | 通过 |

`npm run build:cloudflare`（notes-site 的 npm ci 与构建）没有跑。本次没有改动 notes 部分。

注意：用系统自带的 `python3` 跑 `index-panorama:test` 时，因为没有 xlrd，会有 1 个 error。这是环境问题，docs 里已写明要先安装 requirements-ci.txt。

**HTTP 检查**（`wrangler pages dev dist`，模拟 Cloudflare 的静态与重定向行为）

| 地址 | 结果 |
|---|---|
| `/` | 200 |
| `/index-panorama` | 308 → `/index-panorama/` |
| `/index-panorama/` | 200 text/html |
| `/index-panorama/data-bundle.js` | 200，13.7 MB，gzip 后传输约 2.7 MB |
| `/index-panorama/fetch_data.py`、`refresh_runner.py` | 不存在，落到 SPA 页面，源码不会对外提供 |

**Chrome 预览**（本地 wrangler）

- 投资首页能看到「指数全景」卡片，点击后整页进入首页。
- 沪深300 详情页的 PE 图悬停时出现十字参考线和 tooltip。
- 页面文字完整显示 EPS 说明：「李神奇数据网…计算口径未核实…周频（每5个交易日取1点）…两条线来源不同…不能互相换算」。
- 控制台无错误。
- 390px 宽：无横向滚动，「返回主站」按钮放得下。

## 4. 刷新：用法与 CI 演练

本机用法见 `docs/index-panorama.md`：

```
npm run index-panorama:restore → refresh_runner.py --mode online [--skip-eps] → npm run index-panorama:publish → check
```

**workflow 流程**

1. 取回数据包 → 跑测试 → runner。
2. runner 退出 0 或 10 才执行 `publish`。`publish` 会再次校验，拒绝指数减少、字段末日回退、整列消失；之后运行 `check` 和 `manager_audit`。
3. 实际观测与上一版相同（休市或来源未更新）时不提交。
4. 失败时 `git checkout` 加 `clean`，丢弃全部改动，线上保留旧版。
5. 只 `git add` runner 的白名单（排除被忽略的源目录数据包）和 public 目录；推送冲突时 rebase 重试 3 次。
6. 退出码 10 算警告（成功）；20、3 或发布失败算 job 失败。
7. 报告写进 Step Summary，并上传 artifact，保留 30 天。
8. 其他设置：`permissions: contents: write`，`concurrency: index-panorama`（不取消正在跑的），超时 45 分钟。
9. Actions 里不需要 Orca、Claude 或 MCP。

**演练**（在 scratchpad 的隔离副本里进行，副本只含会入库的文件，相当于干净检出加冷缓存；BusinessWeb 工作区数据未改）

- 离线 `--skip-eps`：runner 退出 10 → publish → check → audit → 白名单 `git add`，全链路通过。
- 演练中发现：源目录测试依赖数据包，必须先 restore，已调整 workflow 顺序。
- 在线 `--skip-eps`，冷缓存：
  - 耗时 6 分 22 秒，退出 10；
  - 行情最新到 2026-11-16；domestic 修订 1 个旧值，已列入报告；
  - supplemental 有 2 个请求错误（HSTECH 月度 xlsx 404），沿用旧 raw；
  - 门禁和 audit 通过，`publish` 判定 `unchanged=false`。
- 这份在线数据**没有**带回 BusinessWeb。如需同时更新数据，请在推送后手动运行 workflow。

## 5. 部署触发与条件

- 现有部署链：Cloudflare Pages 的 Git 集成，生产分支 `main`，构建命令 `npm run build:cloudflare`。
- 已用 gh API 核对：今天 `github-actions[bot]` 用 GITHUB_TOKEN 推送的 `bcbb2258`，以及 `aeacbe76`、`1873f5f6`，都有「Cloudflare Pages: success」检查。GITHUB_TOKEN 只是不触发其他 workflow，Cloudflare 的 GitHub App webhook 照常构建。
- 因此不需要 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` 或 Deploy Hook。
- 当前 gh 账号读不了仓库 secrets 列表（HTTP 403），这点没有核对，但本方案不依赖任何 secret。
- **推送 `main` 后要确认三件事**：
  1. 该提交的 Cloudflare Pages 检查是 success；
  2. `https://businessweb-c0u.pages.dev/index-panorama/` 返回 200，`/index-panorama/data-bundle.js` 的 `asOf` 正确；
  3. Actions 里手动运行一次 workflow（可先勾选 skip_eps），看耗时、退出码和是否产生提交。
- Cloudflare 单文件上限 25 MiB，数据包 13.7 MB，在范围内。

## 6. 限制与风险（如实记录）

- **原站 EPS**：
  - 在 CI 里由 Playwright 匿名打开 lishenqi.vip 读取，GitHub 美国 IP 能否访问、原站会不会改版，都没有在 CI 上验证；
  - 失败时沿用旧 raw，结果记为部分成功；
  - 计算口径未核实、周采样（step=5）等说明全部保留；
  - EPS 每日采样网格会平移，runner 用同源整份替换并加门禁，没有改成并集；
  - 第三方数据在公开站点再发布是否获得授权，没有核实，请用户判断。
- **仓库体积**：每次有新数据的提交都会改写 13.7 MB 的数据包。git 打包时会做增量压缩，但仓库会持续增长，需要定期观察；目前通过「观测不变不提交」来减少提交次数。
- **数据范围**：定时任务只用来源实际发布的数据，不补造当天观测；美股只取已经发布的最近收盘。
- **源码维护**：前端源码现在以 BusinessWeb 的 `tools/index-panorama` 为准。以后改 `output/指数全景` 不会自动同步，需要重新复制，并保留上面 3 处站点化文字。
- **旧本机定时任务**：`tasks/scheduled-refresh.md` 是旧的本机 Orca 任务，直接跑在线全量会切换选源。远端改用 runner 后，请决定是否停用本机那份，避免两边同时写同一份数据。
- **未完成项**：没有本地跑 `build:cloudflare` 全流程；没有真实运行 GitHub Actions；没有线上部署。

## 7. 二审后的提交建议

在 `feat/index-panorama` 上，只 `git add` 第 2 节列出的路径，不加 `openspec/changes/rewrite-tools-in-react/`，提交后合入或推送到 `main`。随后按第 5 节确认部署和首次运行。
