# BusinessWeb 指数全景：远端 CI 与线上验收

2026-11-16，Claude worker（task_24a6c3ae2ce2 / ctx_8ea10c91b85e）。

本次只做观察和核对：没有改代码，没有推送，也没有停本机任务。gh 用的是当前账号的只读权限，没有用到 owner token。

## 1. 结论

- **CI 通过，但只是部分成功。**
  - 运行：GitHub Actions run 43836962908（手动触发，head 为 `cc85bef6`，环境 ubuntu-24.04）；
  - job 结论 success，runner **退出码 10，部分成功**；
  - 原因：supplemental 有 2 个接口沿用了旧 raw，见第 2 节。
  - **绿色 CI 不代表每个来源都在线成功。**
- **新数据已提交并部署。**
  - bot 提交：`0c3106fc96c45c26d062cead8cd6293cd86ef1f6`，作者 github-actions[bot]，信息「data(index-panorama): 刷新指数全景数据 2026-11-16」，改动 77 个文件；
  - 该提交的 Cloudflare Pages 检查为 **completed / success**，完成于 2026-11-16T09:16:47Z。
  - 这再次证明：GITHUB_TOKEN 推送会触发 Cloudflare Git 构建。
- **线上与新提交一致。**
  - `https://businessweb-c0u.pages.dev/index-panorama/data-bundle.js` 返回 200，13,706,526 字节；
  - 线上文件与 `0c3106fc` 中 `public/index-panorama/data-bundle.js` 的 SHA-256 完全相同：`b85416b5…82ed1`；
  - 线上 `generatedAt` 为 2026-11-16T09:14:48Z，`asOf` 为 2026-11-16。
  - 地址检查：`/index-panorama` 308 跳到 `/index-panorama/`，后者 200；`/index-panorama/fetch_data.py` 落到主站 SPA 的 HTML，源码不对外提供。

## 2. 各来源结果（取自 artifact `index-panorama-refresh-43836962908/last-refresh.{md,json}`）

| 步骤 | 状态 | 说明 |
|---|---|---|
| 行情/中证 fetch_data | 成功（14 秒） | 腾讯行情在线刷新；中证只刷新已有 store 的指数，丢弃新出现的 `indicator_932000_CSI.csv`，选源不变 |
| provider domestic | 成功（204 秒，冷缓存） | 0 个请求错误；修订 1 个旧值：SPX.US 的 PB 在 2026-11-13 由 5.2883 改为 5.2884，属上游修订，已列出 |
| provider supplemental | **部分成功（fallback）** | 2 个请求错误，均沿用上一份有效 raw：恒生官网 HSTECH 月度 `historical_pe/.../hstech.xlsx` 和 `historical_dy/.../hstech.xlsx`，都被重定向到错误页 |
| 原站 EPS | **在线成功**（77.5 秒） | GitHub 美国 IP 用 Playwright Chromium 抓取成功；capturedAt 2026-11-16T09:13:41Z，原站面板日 20261116，修订 0 个旧值 |
| 数据包门禁 | 成功 | 结构、观测、末日、选源、EPS 一一对应全部通过，manager_audit 通过 |
| 发布 | 成功 | 原子替换 186 个文件，`publish` 再次校验通过，观测有变化，因此提交 |

关于 HSTECH 的 fallback：
- HSTECH 的 PE、PB、ROE 实际选用的是 domestic（蛋卷周频），最新到 2026-11-13；
- 失败的两份恒生 xlsx 是 supplemental 的候选来源，本次沿用旧 raw，没有造成数据倒退。

CI 日志的「Test pipeline」步骤里出现了「磁盘满（模拟）」「PANO_IX 未就绪」等字样。它们来自单元测试的故障注入用例，不是真实失败。

## 3. 数据核对

**上一版 `ee75f98b` 与新版 `0c3106fc` 的数据包对比**

- 指数数量：36 → 36。
- 选源变化：0。逐指数比较了 price、pe、pb、dy、mcap、amt、eps、roe、volume 的来源与 provider，**原有 PE 来源没有切换**。例如沪深300 的 PE 仍是「中证指数官网 peg（PE TTM），provider = domestic」。
- 价格：A 股、港股最新到 2026-11-16。美股是 2026-11-13，即北京 17:09 时已发布的最近收盘，没有补造当天数据。
- PE：多数 A 股指数由 2026-11-11 推进到 2026-11-13，例如沪深300 13.14 → 13.07，上证 14.64 → 14.48。PE 是中证日频，本来比行情晚。
- EPS（原站，计算口径未核实，周采样）：
  - 15 只指数最新日期为 2026-11-16；
  - 创业板指 1.78、沪深300 1.08、上证 0.79，与上一版数值相同，只是日期推进；
  - 原站采样网格平移按 runner 的同源整份替换处理，门禁通过，修订 0 个旧值；
  - 线上数据包同样是创业板 EPS 2026-11-16 = 1.78，共 15 只有 EPS。

## 4. 未覆盖与后续

- 首次定时触发（周一至周五 UTC 12:30）还没发生，cron 是否按时运行要等下一次观察。
- 本次是手动运行。runner 不是退出 0，原因就是 HSTECH 两份恒生 xlsx 一直取不到，以后很可能每天都是 10。如果希望恢复成 0，需要单独评估这两个来源：换 URL，或者接受它们缺失。本次没有改。
- 本机 Orca 定时任务按要求没有停，等你确认后再停，避免两边同时写同一份数据。
- 本次没有在浏览器里逐页复核自动刷新后的页面，只核对了线上数据包与提交逐字节一致，以及关键数值。
