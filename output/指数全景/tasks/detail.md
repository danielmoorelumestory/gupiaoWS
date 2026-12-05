实现任务：指数全景详情子页与独立统计模块。用户明确要求多个真实 Claude 并行实现，Codex manager二次审查。项目 /Users/train/orca/workspaces/gupiaoWS/batfish，无.codegraph。
先完整读取 /Users/train/orca/workspaces/gupiaoWS/batfish/output/指数全景/CONTRACT.md，它是冻结共享契约。只拥有 detail.js/detail.css/analytics.js/tests/analytics.test.cjs/reports/detail.md，不修改另一worker文件和CONTRACT.md。不Git提交/推送/发布，不启动下属；其他目录只读。
实现PanoMath接口和PanoDetail={render,dispose}：历史12字段适配；price/pe/pb/dy/mcap/amt切换，1/3/5/10年/全部，真实样本历史分位与20/80分位带、温度计、高低均值日期、收盘点位回撤、盈利/成交对照、来源和缺失提示。没有PE/PB/DY等时可切但空态不可伪造，不能把指标变化叫指数涨跌。源字段日期独立呈现。普通script离线运行，analytics兼容CommonJS。
数学是核心：日历年剪裁闰年、有效非空数值，分位<=最新/count，回撤按历史峰值不补0，compare共同日期统一100起点，相关性基于共同日历每ISO周末点的相邻周收益率，缺周不当0，常数和不足3样本为null，保留负相关和样本数。
写有意义的node --test测试覆盖空值/闰年/日期范围/已知分位/回撤/共同起点/负相关/常数/缺周，核实独立预期。不要复制参考站源码。首页agent负责全局主题，你只写detail.css自有作用域，与CONTRACT协调。无需占用Orca浏览器页，manager做整体验证。报告实际命令与结果、覆盖点和未验证项至reports/detail.md，再按Orca preamble报告；有问题向manager问，其他模块未落盘不阻塞。
