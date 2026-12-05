你是本轮真实Claude的前端二审修复worker。用户要求逐页检查并由Claude补数据，manager在集成后发现单样本估值会误导。项目 /Users/train/orca/workspaces/gupiaoWS/batfish，无.codegraph。先读output/指数全景/ROUND2.md和CONTRACT.md，再读home.js/detail.js/analytics.js/现有测试。集成owner已完成代码，两个数据provider正在并行采集，数据尚未入生产bundle；另一任务不会碰你文件。
本任务只拥有 home.js、detail.js、必要时detail.css/styles.css、tests/sparse_views.test.cjs、reports/round2-sparse-ui.md，不改app.js/analytics.js/fetch_data.py/provider/任何生产数据。禁止启动下属、Git提交、发布。manager的Orca tab 302915a1-d9cd-40a5-93ed-3beea1b17ce6和用户tab4bdde8d8-ee07-4d34-8f0c-7fb6218fc44c都不要用；如需浏览器请按orca-cli技能新建你自己的QA tab，收工清理自建tab。
修复需求：
1 有效观测count<2时，仍显示已取得的真实最新值/日期，但首页四大盘、榜单、跨境对照的PE分位、详情主卡分位/20-80带、温度计、成交额分位不能把单期ECDF=100%伪装长期分位。明确“仅单期/历史样本不足”，不显示冷热评级、温度meter、20/80带；没有数据仍空态，多样本原行为保持。PanoMath的ECDF数学实现不改（它单样本100%是公式结果，这里是金融呈现门槛）。
2 展示来源声明的frequency（优先sources[field].frequency或availability[field].frequency；daily/weekly/monthly/quarterly/annual/single/irregular），不把月频来源猜成日频。无声明才用原观测间隔估计。明确区间内实际样本数和覆盖日期，历史区间选择10年不意味着数据已覆盖10年。
3 用新增availability字段给“来源与覆盖”表/空态提供简洁的缺失或拒收原因，来源/日期各自独立，不因为某列缺数隐藏整个功能。不要把全部技术错误长串堆到主用户流程；详情可查看原因。
4 新增有意义的渲染回归，至少count0、count1、count>=2，三类估值和成交额、月频/单期标签、来源reason被HTML转义。无需新前端框架，node标准库可用最小DOM stub验证渲染HTML，或现有合适测试；不要只写镜像实现的测试。旧node40测试必须继续通过，实际用专属Orca页或其它项目指定浏览器（当前指定Orca）做一次行为冒烟。测试合成值仅测试fixture，不写进生产bundle。
报告实际命令与结果/未验证项到reports/round2-sparse-ui.md，按Orca preamble worker_done。数据owner未完成不是阻塞，可用明确测试fixture验证显示规则。解决不了向manager问，不向用户要权限。
