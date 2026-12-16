# Shortcut AI 表格历史评测

2026 年 7 月 7 日对比了使用和不使用 Skill 时完成同一组任务的表现。**两组各通过 9 项检查**。每个任务每组只跑过一次，耗时和 Token 差异只代表当次运行。

| 任务 | 使用 Skill 耗时 | 未使用耗时 | 使用 Skill 的 Token 数 | 未使用的 Token 数 |
| --- | ---: | ---: | ---: | ---: |
| [创建预算表](2026-07-07/iteration-1/eval-1-create-from-scratch/) | 164.5 秒 | 259.0 秒 | 37,885 | 90,778 |
| [补充利润和利润率](2026-07-07/iteration-1/eval-2-transform-existing-file/) | 181.9 秒 | 396.2 秒 | 39,126 | 48,776 |
| [只读分析销售数据](2026-07-07/iteration-1/eval-3-readonly-analysis/) | 199.9 秒 | 421.0 秒 | 42,146 | 56,802 |
| 平均 | 182.1 秒 | 358.7 秒 | 39,719 | 65,452 |

## 如何核对

- [原始汇总](2026-07-07/iteration-1/benchmark.md) 写作每题每组 3 次。[明细](2026-07-07/iteration-1/benchmark.json) 和目录中只有 3 题 × 2 组 × 1 次，共 6 条记录。原记录未注明模型版本。
- 进入各任务的 `with_skill/run-1/` 或 `without_skill/run-1/`，可查看评分、计时和 `outputs/` 中的工作簿或分析。第一题未使用 Skill 的 259 秒合计了两段执行时间，未计入中间约 25 分钟的停顿。汇总里的工具调用和错误计数均为零，与备注不符。
- 归档保留 29 份文件。任务和上传文件标识已替换为代号（A 代表使用 Skill，B 代表未使用），下载地址及本机密钥位置已隐藏。9 份 Excel 与原文件逐字节一致。

现行 [Skill](../../../shortcut-spreadsheets/SKILL.md) 与 [评测用例](../../../shortcut-spreadsheets/evals/evals.json) 独立维护。这里记录的是迁移前的结果。
