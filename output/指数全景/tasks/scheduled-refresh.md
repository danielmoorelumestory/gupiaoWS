# 本机过渡定时刷新（远端启用前）

此文件替代旧的直接调用 fetch_data.py 的步骤，避免已有字段意外切换供应商。

在 /Users/train/orca/workspaces/gupiaoWS/batfish/output/指数全景 执行：

`.venv/bin/python refresh_runner.py --mode online`

使用已验证的固定runner（Playwright Chromium采EPS，staging门禁、备份与发布），不再直接执行full fetch_data或重新实现抓取。退出0=成功；10=部分成功且已通过验证发布；20=失败未发布；3=其他运行持锁而跳过。读取reports/refresh/last-refresh.md，并如实报告各字段日期和回退状态。不要删除未知锁，不改前端/计算/源选择，不提交推送，不发外部消息。远端任务验证成功后由manager停用此本机自动化。
