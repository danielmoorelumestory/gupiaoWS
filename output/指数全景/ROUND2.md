# 第二轮：逐页审查与缺失数据补全

用户新要求：逐个检查首页及所有指数详情，缺失数据交给真实 Claude 补全，Codex 负责二次验收。沿用本地独立应用，不发布、不推送、不修改其他研究。原 CONTRACT.md 的数据单位、不得伪造、不得混估值口径等仍适用；本轮所有权以本文为准。

## 已完成基线

`reports/round2-baseline.json` 列出35只指数逐字段样本数、首末日期。35只 pe/pb/dy/mcap/turn/eps/roe/bps 全空，componentNum全空；港美6只amt/volume也全空。价格截至2026-11-13。

Codex 在专用 Orca QA page `302915a1-d9cd-40a5-93ed-3beea1b17ce6` 逐页打开35只指数，实际切换price/pe/pb/dy/mcap/amt（210个指标视图），记录于 `reports/round2-browser-baseline.json`。此文件由manager所有，workers不要操作该tab或改此审查脚本。

## 三个Claude并行边界

1. **domestic**：A股PE/PB/股息率来源调查和可用采集适配器。
   - 只写 `providers/domestic.py`、`data/providers/domestic.json`、`data/providers/domestic_raw/`、`tests/test_domestic.py`、`reports/round2-domestic.md`。
2. **supplemental**：港美估值及全体指数市值/换手率/盈利/成分股数等补充字段。
   - 只写 `providers/supplemental.py`、`data/providers/supplemental.json`、`data/providers/supplemental_raw/`、`tests/test_supplemental.py`、`reports/round2-supplemental.md`。
3. **integration**：接入两个provider、生成真实bundle、覆盖验收与数据更新文档。
   - 只写 `fetch_data.py`、`requirements.txt`、`.gitignore`、`README.md`、`providers/__init__.py`、`data-bundle.js`、`data/store/`、`data/manifest.json`、`tests/test_fetch.py`、`tests/test_enrichment.py`、`reports/round2-integration.md`、`reports/round2-coverage.json`。
   - 不编辑provider实现/其缓存；provider owner工作期间只调用offline读取已有输出，不重复联网采集。同一数据包生成只有本owner。

所有前端及analytics本轮暂归manager，workers先不要改。其他目录、旧研究、当前未提交修改只读。不得启动下属；问题只问manager，不自行改网络、买数据、要求用户付费或绕过登录/403/401。允许使用来源正常公开的免费网页、官方文件、文档记载的匿名接口、许可清楚的公开数据集；一个来源失败要调查其他可行来源，不把“连接失败”当作整个数据补全完成。

集成回修交回后新增前端任务（独立第三并行位）：该Claude独占 `home.js`、`detail.js`、必要时`detail.css/styles.css`、`tests/sparse_views.test.cjs`、`reports/round2-sparse-ui.md`；其他前端与analytics仍归manager。仅修单样本/频率/来源状态呈现，不改数学口径与数据。manager的QA tab仍禁用，需浏览器自行新建专属Orca tab。

## Provider契约

模块普通Python，暴露 `collect(indices, as_of, offline=False) -> dict`。indices是fetch_data.INDICES那种metadata字典列表，含code/name/market/tsym/csi/floor；as_of为ISO日期。可独立CLI执行并生成各自cache。offline必须只读cache且不得联网。只用标准库和本项目已装xlrd；确有其他依赖需要发给manager/集成owner处理，不改全局环境。

返回数据与 `data/providers/<name>.json` 相同：

```json
{
  "provider":"domestic",
  "retrievedAt":"UTC ISO",
  "series":{
    "000001.SH":{
      "fields":{
        "pe":{
          "d":["2026-11-13"],
          "v":[14.5],
          "source":{"label":"实际来源","url":"直接来源页面或API","unit":"倍","method":"明确TTM/静态/加权等口径"},
          "frequency":"daily",
          "status":"ok",
          "reason":""
        }
      },
      "componentNum":{"value":2236,"date":"2026-11-13","source":{"label":"来源","url":"实际链接","method":"官方披露"}}
    }
  },
  "errors":[]
}
```

示例数值仅说明schema，禁止抄作生产数据。所有负责的code+field即使不可得，也给 `{d:[],v:[],status:'unavailable',reason:'具体原因和尝试来源',source:...}`，让缺口可以逐项追踪。真实数组按ISO日期升序去重、等长；非空必须有限数，空不当0。不得用别的指数/市场总体/ETF数据冒充目标指数。月频保持月频；单期保持单期并说明不能生成长期分位。不跨来源逐日拼接同一估值列；只选一个口径完整序列。

字段单位沿用CONTRACT：pe/pb倍，dy/turn/roe为百分数（1=1%），mcap/amt亿元，volume股；eps/bps须保留来源原定义并说明。禁止直接用指数点位/PE伪造每股EPS或用PE/PB比值伪造ROE；如果来源合法披露指数盈利点位，需要保持名称/单位正确并向manager提扩展字段建议，不能偷塞进每股字段。不得用当前成分股反推多年历史而掩盖幸存者偏差。

二审接入补充：mcap作为来源声明口径的市值，必须显式 `source.marketCapBasis`（`total`总市值 / `free_float`自由流通市值）；前端所有相关标签据此显示，缺声明不得默认为总市值。国证3只可直接取公开总市值；中证27只目前为官方自由流通单期，这一差异仍列作与参考站的口径差异。amt统一人民币亿元；恒生原币亿港元只可在逐日精确匹配的公开官方参考汇率下换算入主列，并标明派生换算方法及汇率来源，原币保留extras；不得只改单位标签。

来源变更或估值定义与原站未知的差异必须明确，目标是可验证的真实指数数据，不承诺与未授权取得的Choice数据逐位一致。受阻来源逐项写证据；不要仅复述前轮失败，需要尝试其他适当公开来源、实现可运行的adapter并真实采数。

## 数据集成

将provider实际有效字段按日期并集对齐入12列，保留price/amt/volume已有可用数据。按字段整列选来源，不把provider PE和现有CSI PE拼成一列。记录 `availability` 或等价coverage状态，来源/单位/方法/频率/真实首末日期都保留。非交易日估值报告可能以月末发布，不能因周末直接丢弃；价格日历清理只针对价格。componentNum只用有日期和来源的真实披露，不编造。

增加 `--enrich-only`（用已有行情store，读取provider缓存，不重抓全部价格）并保留 `--offline`。前端仍能双击离线使用。集成owner不要抢provider写入权；若provider尚未就绪，可先完成集成实现/测试，真实最终重建在manager收到两个provider结果后安排followup。

## 验收与报告

- 每个provider真实执行采集，报告每个指数/字段：本次是否补齐、样本数、首末日期、口径/频率、证据链接、剩余原因。测试必须含日期/空值/来源字段映射/单位及失败保留缓存，实际命令退出码如实报告。
- 集成确保旧73项测试不回退，新增schema/等长/日期/整列选源/离线缓存回归，生成前后覆盖对比。原manager_audit.py中假设全部A股日期必须工作日可能需manager调整，不自行改manager审查代码。
- 非零exit不是成功；worker_done outcome要与实际交付匹配。资料调查任务失败可如实partial，不伪称已补齐。
- Codex最后逐个复查页面、抽样复算和核验来源，缺失项仍列清楚，不能用隐藏按钮/更换文案冒充数据补全。
