# 指数全景（本地独立应用）

一个纯本地的指数全景工具：HTML + 普通 JS + 本地 ECharts，数据打包在 `data-bundle.js`（`window.PANO_DATA`），打开时**不需要联网**。

## 预览

- **双击打开**：直接双击 `index.html`（file:// 方式）即可，数据来自同目录的 `data-bundle.js`（约 13 MB，首次加载需 1–2 秒）。
- **本地 HTTP**（开发/验收推荐）：
  ```sh
  cd output/指数全景
  python3 -m http.server 8765
  # 浏览器打开 http://127.0.0.1:8765/index.html#/panorama
  ```

## 刷新数据

```sh
cd output/指数全景
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt   # 仅首次；xlrd 只装在本目录
.venv/bin/python fetch_data.py                 # 全量：联网刷新腾讯点位/成交额 + 中证 PE/股息率，再读 provider 缓存
.venv/bin/python fetch_data.py --enrich-only   # 不重抓行情/中证：用现有 data/store + data/providers/*.json 重建（不联网）
.venv/bin/python fetch_data.py --offline       # 严格不联网：任何 HTTP 请求都会被拦截，只用本地 store/缓存
.venv/bin/python fetch_data.py --enrich-only --collect-providers   # 行情不重抓，但调用 provider 在线 collect（仅 provider 就绪后）
.venv/bin/python fetch_data.py --no-csi        # 中证不可达时跳过（保留 data/store 已有中证数据）
.venv/bin/python fetch_data.py --only 000300.SH,000688.SH   # 只更新部分指数
.venv/bin/python fetch_data.py --providers ""  # 不接入任何 provider（对照用）
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'   # 数据层测试（test_fetch + test_enrichment）
node --test tests/*.cjs                                          # 前端/数学测试
```

## 位置全景

打开任一指数，默认进入「位置全景」，自上而下依次是显示频率、时间段、位置象限、分位走势、统一分位。时间段在位置全景顶部，是各块共用的公共参数：最多 6 段，每段一种颜色（位置象限里段内的点显示同色数字，按日期从 0 起依次编号，悬停可见序号），可手动添加并填写起止日期，也可在位置象限点击任一点（把它前后 15 个交易日加为时间段），或在分位走势按「拖选加时间段」后在图上横向拖选一段添加（起止为选区内第一个和最后一个交易日，选区内没有交易日则不加；加一次后自动退出拖选，再点按钮也可退出；拖出坐标系的部分按边缘算；移动太短（约 6 像素内）图表当作单击、不出选区，会提示拖长一些或先放大；拖选时拖动不平移图表，仍可按住 Ctrl 滚轮缩放（全貌下先放大再选更准）；手机上按下按钮后单指横拖同样可用，竖向滑动不加段）。时间段与总时段选择保存在本浏览器，换指数、刷新都保留，所有指数共用。四组位置象限使用同日（按周/按月为同一期）的 3 年滚动分位，可选总时段（可「自定义」起止日期），悬停或触碰查看该日的两项原始值；段内日期的点在四张图里同时高亮，象限只显示总时段内的部分。市盈率只有周数据的指数（创业板指、深证成指、恒生科技），位置全景里两次实测之间的交易日按最近一次实测值随收盘价同比例估算（即假设其间盈利不变），一并参与象限、分位走势和统一分位的计算，悬停时标「按收盘价估算」；估算起点当天须有收盘价，两次实测相隔超过 16 天不估算，最新值仍为实测。位置全景顶部有「显示频率」开关，所有指数都有「按天」「按周」「按月」三档，默认「按天」（上述三只即按收盘价估算）。「按周」（周一至周日）、「按月」（自然月）每期一个点：各指标取期内实际观测的平均值，成交额、成交量、换手率即日均而不是合计（避免节假日多的周和月、未结束的当期被压低；本周、本月未结束时按已有交易日），每期只有一个数据的指标（如周频市盈率、周频每股盈利）直接用该值；价格/PE 取期内逐日价格/PE 的平均；不估算；算分位时相对差 1e-12 以内的值视为相同（只差浮点误差的相同均值并列）。点记在期内最后一个交易日（有收盘价的日子），象限和分位走势的悬停显示该期起止（期内第一个到最后一个交易日）；此时成交额、成交量、换手率显示为「日均成交额」「日均成交量」「日均换手率」，分位走势的收盘价为「周均收盘价」「月均收盘价」，统一分位的观测日期为该指标在这一期的首末观测日和观测个数。象限、分位走势和统一分位都按每期一个点计算滚动分位（按月时满 20 个有数据的月份才有 3 年分位）。象限总时段按点的日期裁剪，期内有止日之后数据的点（如周五收盘、周六另有市盈率实测，止日为周五）不显示；时间段高亮看该期（期内第一个交易日到最后一个有数据的日子）与「时间段 ∩ 总时段」有无交集，统一分位的段列计入与段有交集的期、显示其中最后一期。选择保存在本浏览器，所有指数共用；时间段的日期与点选、拖选加段仍按交易日（有收盘价的日子），各档显示下一致。分位走势可切换 3/5/10 年窗口和指标（含成交量，单位股，统一分位也列出），「真实收盘价」排在第一个并默认显示（实际点位，画在右轴，不是分位）；各时间段以同色半透明竖条标出，顶部标「时间段N」。统一分位逐项显示最新观测日期、来源及 3 年、5 年和 10 年滚动分位；每个时间段加一列，为段末（按周/按月为与段相交的最后一期）的 3 年分位，括号内为段内最低–最高（向外取整；段内最低=最高时不加括号）；段列多时表格可横向滑动，指标名固定在左侧。走势竖条和统一分位的段列只看时间段本身，不受象限总时段限制。象限图可按住 Ctrl 滚轮、双指或「框选」放大局部，放大后可拖动，缩放不保存，「还原」回到全貌。测试见 `tests/position_view.test.cjs`、`tests/position_math.test.cjs`。

- 图表与表格展示截至数据日最近 10 年；滚动分位窗口可回看展示起点之前的实际观测（最多再往前 10 年），展示区间内每天都按完整窗口计算，数据不足窗口长度时按已有观测计算。窗口内至少有 20 个观测，且首末相隔至少 45 天。样本不足显示空值。
- 「价格/PE」使用同日收盘点位除以非零 PE，单位是指数点；按周/按月为期内逐日比值的平均。每股盈利继续使用数据源单独提供的 EPS。
- 除「收盘点位」外，各指标页签的主图默认在右轴叠加收盘点位，只画该指标首末观测之间的日期，不参与分位计算。点图例里的「收盘点位（右轴）」可开关，选择在切换页签和指数时保持，浏览器允许时记在本地。悬停时，当日没有观测的线显示截至当日最近一次的值并注明其日期。测试见 `tests/price_overlay.test.cjs`。
- 腾讯证券日线的换手率按可核实口径接入。深证成指和创业板指的成交额和成交量使用国证指数官方日线，换手率暂缺。已有原站 EPS 缓存用于补充少数指数的每股盈利。
- 申万一级行业按消费、医药、科技、金融地产、制造与装备、周期与资源六组展示。收盘点位、成交额、换手率、PE、PB、股息率和流通市值来自申万宏源研究公开日线及分析日报，字段保留各自的实际覆盖。
- 首页的组合对比默认选择上证指数、沪深300和中证500，可按分组添加至 10 只。第 11 只替换最早加入的一只。

**原站 EPS（original_eps，2026-11-16 新增）**：`eps` 唯一来源为李神奇数据网（lishenqi.vip 指数全景，**计算口径未核实**），单位 元/每股，
原站 `all` 区间每 5 个交易日取 1 点（周频，非完整日频）。在正常打开的原站页面执行 `providers/original_eps_capture.js`（只读 `PANO_IX.series`）
得到脱敏 raw `data/providers/original_eps_raw/capture.json`，再 `.venv/bin/python providers/original_eps.py`（不联网）生成
`data/providers/original_eps.json`。只提供 eps，不替换本地 PE/PB/价格/ROE/股息率；详见 `reports/original-eps-integration.md`。

**无人值守刷新（远端/本机通用，不需要 Claude/Orca/MCP）**：`python refresh_runner.py --mode online [--bundle-out <前端 bundle 路径>]`。
它在 `data/refresh-work/<UTC>/app` 隔离 staging 里依次刷新行情/中证、domestic、supplemental，用 Playwright Chromium
抓原站 EPS，再 `--enrich-only` 统一生成，经门禁验证后才备份到 `data/refresh-backups/` 并逐文件原子替换生产数据。
退出码 0 成功、10 部分成功（已发布）、20 失败（未发布）、3 锁占用；报告写 `reports/refresh/last-refresh.{md,json}`。
依赖 `requirements-ci.txt` + `python -m playwright install chromium`；GitHub Actions 模板见 `ci/panorama-refresh.yml.example`，
就绪说明见 `reports/remote-refresh-readiness.md`。

provider 缓存由各自 owner 生成（`providers/domestic.py`、`providers/supplemental.py` 的 `collect(indices, as_of, offline)`，
输出 `data/providers/<name>.json`）。`fetch_data.py` 默认**只读**这两个文件、从不改写；文件缺失或损坏时该 provider 记为
`missing`/`invalid`，bundle 照常生成并在 `warnings`、`providers`、各指数 `availability` 中说明。

退出码：0 成功；2 没有任何指数可用（不覆盖旧 bundle），或参数冲突（如 `--offline --collect-providers`）；3 bundle 校验失败（不覆盖）。

每次成功生成还会写：
- `data/manifest.json`：模式（full/enrich-only/offline）、是否允许联网、各 provider 状态/拒收字段及原因、逐指数 availability；
- `reports/round2-coverage.json`：逐指数、逐字段**前后覆盖对比**。before 取 manager 基线 `reports/round2-baseline.json`（并附上一版 bundle 的覆盖），after 是本次 availability（来源、频率、样本数、首末日期、未补原因），`summary` 汇总每个字段补齐/丢失的指数。

## 量能见底观察（中证全指 000985.SH，2026-11-25 新增）

中证全指详情页的“成交热度”卡片里有一个“量能见底观察”子区，按“缩量观察 → 价格企稳 → 放量反弹”三步走。数据只用 bundle 里已有的日线收盘和 amt（亿元），由 `analytics.js` 的 `PanoMath.volumeBottom` 在前端按全部历史逐日计算。刷新数据后信号会自动更新，不新增外部依赖。

图上会标出所有信号日期，并给出 5/20/60 个交易日后的涨跌和最大回撤（按触发日收盘计）及样本数，与“只看缩量”和基准对照。前瞻不足的样本不计入。这是自定义可回测规则，视频原文未核实。精确定义、真实数据结果和限制见 `reports/volume-bottom.md`，测试见 `tests/volume_bottom.test.cjs`。

## 成交额加权趋势（所有 A 股指数，2026-11-25 新增并扩展）

所有 `market === 'A'` 的 A 股指数（当前 30 只，含创业板指、科创50、沪深300、中证全指）的详情页“成交热度”卡片里，都有一张独立折线副图“成交额加权趋势（21 日，近似）”，位于成交额主图之后。港股和美股不显示。

- **算式**：C[t] = amt[t] + 10/11 × C[t−1]，每个连续段首值 C = 11 × amt；等效日均 C/11 等于成交额 EMA(21)。
- **数据**：每只指数只用自己的 amt（人民币亿元），页面会写明“使用本指数（名称）自己的成交额”。
- **区间与缺数**：按全部历史递归计算，切换区间不会重置；成交额缺失时图上断开，恢复后按首值重启。
- **口径**：“近似”只指对原软件的复现，原软件的权重和纵轴倍率未公开。
- **市场判定**：以 bundle 里的 `market` 字段为准（由 `fetch_data.py` 写入，CSV 合并时继承），不按代码后缀推断。
- **量能见底观察**：仍只在中证全指显示。

实现在 `PanoMath.amtWeightedTrend`，详见 `reports/amt-weighted-trend.md`，测试见 `tests/amt_trend.test.cjs`。

## Provider 合并规则

- **校验**（不修补来源错误，整列拒收并写原因）：ISO `YYYY-MM-DD`、严格升序去重、`d`/`v` 等长、值为有限数（null 是缺失，不当 0）、`status`、来源 `label`/`url`/`method`、频率（daily/weekly/monthly/quarterly/annual/single/irregular）。
- **单位**按契约核对，不做换算：pe/pb 倍；dy/turn/roe `%`（1=1%）；mcap/amt 亿元；volume 股；eps/bps 保留来源原定义，但单位不得是“点”（指数盈利点位不能冒充每股字段）。price/chg 不接受 provider 覆盖。
- **整列选源**：同一字段只选一个来源，绝不逐日拼接。amt/volume 已有腾讯/中证数据时整列保留；其余字段在候选（现有中证、domestic、supplemental）中：仍在更新（最新观测距今 ≤400 天）优先 → 样本数多 → 最新日期近 → 固定次序。落选候选和原因写在 `availability.<字段>.candidates`。
- **日期**：日期轴 = 价格/中证日 ∪ 选中列的真实观测日。provider 报告日（月末可能是周末）**不按价格交易日历过滤**；只裁掉基日/`--since` 之前和今天之后的观测（`rawCount` 记录原始数）。价格日历清理仍只作用于价格。
- **componentNum**：只接受带 ISO 日期和来源 label/url 的正整数披露，多个来源取日期最新者，`sources.componentNum` 标明来源。
- 非日频列会在指数 `warnings` 中注明频率与样本数；单期观测注明“不能生成历史分位”。

行为要点：
- 请求有超时（腾讯 20s、中证 30s），失败最多重试 2 次，同一主机连续失败 4 次后本轮快速跳过；价格 3 并发（`--workers` 可调），中证 2 并发且请求间隔 0.3s。
- 任一来源失败时**保留** `data/store/*.csv` 中已有数据，只在 `warnings` 中说明，不清空。
- 所有 CSV 与 bundle 都**按日期去重、升序**，用临时文件 + `os.replace` **原子写入**。
- 首次运行时从只读缓存 `../布鲁斯的金融宝藏/replica/data/` 读取历史（**不修改**该目录），并从腾讯回补到 `--since`（默认 2005-01-01）；此后每次只回补最近 30 天。
- `data/manifest.json` 记录本次生成时间、参数、各指数覆盖、警告和被剔除的中证伪行数；`data/last_run.log` 是最近一次运行的日志（已加入 .gitignore）。

## 数据来源与口径

| 字段 | 来源 | 单位 | 说明 |
|---|---|---|---|
| price | 有缓存的指数标为“本地历史缓存 + 腾讯证券”，缓存原上游未标注、未验证；其余为腾讯证券日 K 收盘（`proxy.finance.qq.com/.../newfqkline/get`，旧 `web.ifzq.gtimg.cn` 端点作回退）；早期历史取本仓库只读缓存 | 点 | 指数不复权。缓存覆盖的日期（至 2026-11-10）保留缓存原值（3 位小数），之后用腾讯补新 |
| chg | 由同一 price 序列相邻两个观测计算 | % | 首个观测为 null |
| amt | 腾讯 newfqkline 第 9 列（万元 ÷ 1e4）；无腾讯时用中证 `tradingValue` | 亿元 | 每只指数只用一个来源，不逐日混拼；沪深300 2026-11-11 = 4421.28 亿，与中证官网一致 |
| volume | 腾讯（手 × 100）；缓存期为缓存原值 | 股 | 早期深市占位值（≤100 手）置 null；港股/美股口径不明，置 null |
| pe | 中证官网 `index-perf` 的 `peg`（官网滚动市盈率） | 倍 | 只用这一个口径。`indicator.xls` 的 PE1/PE2 只存进 `data/store/indicator_*.csv`，**不**和 peg 长历史拼接 |
| dy | 中证 `indicator.xls` 的“股息率2（计算用股本）D/P2” | % | 官方文件只有近期若干交易日，每次运行累积；样本很少，分位没有长期意义 |
| componentNum | 中证 `consNumber` 最新值 | 只 | componentDate 是该值的实际日期 |
| turn | 腾讯证券或申万宏源研究 | % | 腾讯只对口径核实的 A 股指数启用日线换手率。申万一级行业使用官方分析日报 |
| pb / mcap / eps / roe / bps（及港美 pe/dy/amt/volume） | 国内及跨境 provider 缓存，或申万官方日报 | 见上 | 按“Provider 合并规则”整列接入。EPS 的原站缓存见上文 |

**日期独立**：中证数据通常比腾讯晚约 2 个交易日。每只指数的 `coverage.<字段>.last` 是该字段的实际最新日期，前端应显示字段自己的日期，不能当作同一天。

**中证起始日伪行**：中证 `index-perf` 会把首条真实数据复制到请求的 `startDate` 那一天，比如科创50 用 20160101 请求也会返回 2016-01-01 的行。清理方法：
1. 窗口首尾重叠 1 天，每个窗口丢弃日期 ≤ startDate 的行（这一天已被上一窗口覆盖，或者早于基日）；
2. 丢弃早于该指数真实基日/可得首日（`floor`，科创50 为 2019-12-31）的行；
3. 按上证指数可靠交易日历过滤，日历末日之后只保留工作日。

只读缓存里由中证导出的文件（`csindex_000985.csv`、`x_sh0009xx.csv`）也带这种伪行（2005-01-01、2010-01-01 元旦），同样按日历剔除。

不使用的来源：乐咕乐股（403/401，不绕过）；参考站 lishenqi.vip 的数据接口（要求登录，不调用）；任何收费或需要凭据的接口。

## CSV 补充

缺失字段（PB、ROE 等）可以在页面上“导入 CSV”临时补充，只在本次会话有效。表头：

```
code,name,category,date,price,chg,pe,pb,dy,mcap,amt,turn,eps,roe,bps,volume
```

其中 code/name/date 必填，至少要有一个有效数字；空单元格表示缺失（不会当作 0）。单位与上表相同（百分数 1 表示 1%，金额用亿元）。页面可以下载空模板。

合并规则（前端 app.js 实现）：
- **pe / pb 整列替换**：只要 CSV 为某个代码提供了任一非空 pe（或 pb），该指数的这一列就整列换成 CSV 的观测，原来源（如中证 peg）该列其余日期全部清空，来源改标“用户导入CSV，未经核验”。这是为了避免跨口径估值拼接。CSV 没给 pe/pb 时原列不受影响。
- 其他字段（price/chg/dy/mcap/amt/turn/eps/roe/bps/volume）按日期合并：导入的非空值覆盖同日值，空单元格保留原值，新日期追加。

## 历史覆盖记录（2026-11-15 第三轮：domestic 107 项 + supplemental 41 项）

最近一次生产重建：`.venv/bin/python fetch_data.py --enrich-only`（默认两个 provider，退出码 0，不联网），共 36 只（中证2000 的价格单独取自中证 index-perf，已清理伪行）。两个 provider 都没有字段被拒收，前后对比里没有任何字段丢数据；原有 price/chg/amt/volume 按日期逐值保留。

| 字段 | 有数据/36 | 仍缺 |
|---|---|---|
| price | 36 | — |
| chg | 36 | — |
| pe | 35 | IXIC.US |
| pb | 24 | 000906.SH、000985.SH、932000.CSI、000986.SH、000987.SH、000988.SH、000990.SH、000992.SH、000994.SH、000995.SH、IXIC.US、DJI.US |
| dy | 34 | 399303.SZ、IXIC.US |
| mcap | 30 | HSI.HK、HSTECH.HK、HSCEI.HK、SPX.US、IXIC.US、DJI.US |
| amt | 33 | SPX.US、IXIC.US、DJI.US |
| turn | 0 | 全部 36 只 |
| eps | 15 | 21 只（原站名册无 16 只；港美 5 只原站 eps 全空），见 `reports/original-eps-coverage.json` |
| roe | 22 | 000001.SH、000906.SH、000985.SH、399303.SZ、932000.CSI、000986.SH、000987.SH、000988.SH、000990.SH、000992.SH、000994.SH、000995.SH、IXIC.US、DJI.US |
| bps | 0 | 全部 36 只 |
| volume | 29 | 932000.CSI、HSI.HK、HSTECH.HK、HSCEI.HK、SPX.US、IXIC.US、DJI.US |
| componentNum | 34 | SPX.US、DJI.US |

口径要点：
- **PE/PB/股息率**：A 股 PE 主要是中证官网日频（2011-06 起）；深市 399001/399006 是蛋卷周频（2016-11 起）；PB 主要是蛋卷周频（蛋卷自有口径）；股息率是中证 indicator.xls 的近期 20 日。港股 HSI/HSCEI 的 PE/股息率来自恒生官网日报，**只有 30 个日度观测**；美股 SPX/DJI 是 WSJ **单期**。
- **市值**：A 股 30 只只有**单期**。27 只中证指数是**自由流通市值**（`sources.mcap.marketCapBasis=free_float`，不是总市值），3 只国证指数是总市值。港美没有市值。
- **港股成交额**：恒生官方港元成交额 × 同日 ECB 参考汇率换算为**人民币亿元（派生）**，30 个观测，原币保存在 provider extras。美股没有指数成交额。
- **成分股数**：34/36（SPX、DJI 缺），每只都带披露日期和来源。
- **ROE**（第三轮新增）：22 只，来自蛋卷基金周频（自有口径，接口给小数，乘 100 后为 %）。港美的 HSI/HSTECH/HSCEI/SPX 另外新增了蛋卷 PB 周频；HSTECH 的 PE 为蛋卷周频，股息率为单期。
- **仍为空**：turn/eps/bps 36 只全空（没有官方公开字段，不由 PE/PB/点位合成）；roe 缺 14 只；PB 缺 12 只；volume 缺中证2000 和港美 6 只；IXIC 没有任何估值。缺失原因见 bundle 各指数的 `availability.<字段>.reason`，逐指数明细见 `reports/round2-integration.md`、`reports/round2-coverage.json`。
