# 指数全景协作记录

本轮负责人：当前 Codex。用户指定真实 Claude agents 并行实现，负责人二次审查。

任务分工见 CONTRACT.md。所有实现限本目录，既有研究改动保持不动。

计划：
1. Claude 首页与应用壳。
2. Claude 指数子页面与数学计算。
3. Claude 独立数据采集与来源验证。
4. Codex 集成、独立复核、问题回修和浏览器验证。

状态：三个真实 Claude worker 的实现与回修均已交回，Codex二审和浏览器验证已完成。首页/子页主体可用；估值数据尚未齐全，整体保留未完成状态。最终证据见 reports/SECOND_REVIEW.md。

## 原生 Orca 派发回执

- home: Run `run_634a6e7ac999` / Task `task_21a6f8597227` / Dispatch `ctx_bfa360000b23` / `ready`。
- detail: Run `run_634a6e7ac999` / Task `task_a02a5732a207` / Dispatch `ctx_cac3a826881d` / `ready`。
- data: Run `run_634a6e7ac999` / Task `task_729585e25c75` / Dispatch `ctx_2c7dd29d0e10` / `ready`。

## 第一次二审（详情实现）

详情 worker 已报告完成，19项数学测试通过。Codex审查源码发现：全历史回撤切片被命名为近N年最大回撤，容易把窗口前高点计入窗口统计。已通过原生send退回详情owner修正，要求[100;窗口80,90,85]回归用例区间MDD=-5.5556%、全历史=-20%。真实数据与浏览器联调待其他模块。

## 第二次二审

- 详情区间回撤已修，21项测试；已读修正实现，区间/全历史分别计算。
- 首页CSV对象原型键崩溃、PE/PB混源拼接已退回并修复，16项测试。
- 发现导入新日期仍按旧dataset.asOf剪裁，退回首页owner追加回归修复。
- Orca桌面/390px窄屏已打开实际缓存版，首页到详情、指标与区间切换、返回首页正常；body宽度390，无页面横向溢出，控制台未见产品异常。
- 数据worker报告当前国内源TLS/501，manager独立复测一致；已向用户异步询问网络切换，继续缓存版审查，不宣称估值数据齐全。

## 当前交付状态

- 已从腾讯可用端点取得35只指数数据，截至2026-11-13；元旦伪行已清除。
- 三个最终worker terminal均released；历史数据采集Task仍为partial/failed，未伪装完整。
- 最终汇总测试73项通过；Python独立复算350组统计/回撤、9个相关系数通过。
- 已在Orca打开无需HTTP服务的离线首页，临时测试样本清除；未触碰其他研究文件。
- 等待可用中证数据源/网络后继续取得PE和股息率；其他未接入字段及行业范围差异详见二审报告。

## 第二轮：逐页检查与数据补全（进行中）

用户要求缺失数据交给Claude补全。manager已实际检查35个详情/210指标视图，146个空视图，页面运行错误0。完整清单见reports/round2-checklist.md。本轮边界见ROUND2.md，Run run_f49b608a9d31。

- domestic: Task `task_68159f7e854a` / Dispatch `ctx_92f1678169a2` / 启动回执 `ready`。
- supplemental: Task `task_5a3bd7996c2f` / Dispatch `ctx_95e1c9f7c34c` / 启动回执 `ready`。
- integration: Task `task_d47708a721f4` / Dispatch `ctx_25edfef14f69` / 启动回执 `ready`。

### ROUND2集成二审

集成owner交回ready，未生成新生产bundle，53个Python测试+40个JS测试通过。manager复现两处边界：provider.fields非空数组/字符串使归一化抛错；未来2099成分股数仍被2026截止日期接纳。已退回owner修正。另排队前端改进：仅单期估值不得显示100%历史分位/偏热，需在真实数据到后验证。

### ROUND2集成回修验收与单期呈现修复

manager重跑两条原始复现，fields异常已记rejected不崩溃，未来成分股数已拒收，修复验收。集成owner报告55项Python+40项JS通过。原source两个Claude继续采集；新独立Claude负责单期样本不显示历史100%/冷热、优先显示来源频率和缺失原因，不改数据。
- sparse-ui Task `task_ece690909b9e` / Dispatch `ctx_ce690919489a`，启动回执 `ready`。

### ROUND2国内估值交回与核验

国内provider交回79/90个目标字段（30/30 PE，20/30 PB，29/30股息率，含尚未纳入的中证2000）。manager已独立GET中证PE和蛋卷PB返回200并核对样本；接受匿名公开蛋卷自有口径，禁止与官方逐日拼列。原始XLS表头已读，要求删除未经验证的股息率公式；另退回坏响应缓存保留、合法0股息率和日期校验回归。输出尚待集成到生产bundle。

### ROUND2交付与集成阶段A

国内二审修复已交回，79/90值不变。补充provider交回41/210字段、34/36成分股数，但30只mcap是自由流通，港股amt为亿港元，不能无标记直接入原界面。已安排：integrator先只接domestic并尝试单独补中证2000价格；supplemental为市值标记basis（国证用已有总市值）、港股金额按精确同日官方汇率转人民币并修坏响应缓存；sparse-ui按basis显示总/自由流通/未注明。三者互不重叠，当前不声称补充数据已验收。

### ROUND2最终合并前状态

阶段A已生成36只生产bundle：A股30/30 PE、20/30 PB、29/30股息率，原35只价格/量额未丢失。supplemental回修已交回，manager验证schema拒收为空；港股amt已规范为CNY、mcap basis已明确。已派integrator进行双provider最终重建；前端basis与单期规则已交回（52项JS测试）。manager独立审查脚本扩展到12字段×5窗口，并仅检查非空价格的工作日。

### ROUND2首次最终实测

36页216指标均实际打开并切换，运行错误0。需区分无数据与无长期历史：仅30个指标视图仍完全无数据；39个已有真实单期值但不足以画历史/算分位，69个空历史视图不能全部算缺数据。Python标准库独立复算2160组统计/回撤、9相关系数通过；90个港股CNY换算独立Decimal复算通过。另发现蛋卷详情公开roe字段，已派国内owner验证真实单位并尝试补ROE/剩余PB与海外映射，未编造填值。
