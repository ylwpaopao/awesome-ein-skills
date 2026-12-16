---
name: shortcut-spreadsheets
description: 用户明确要求用 Shortcut AI、shortcut.ai 或 Shortcut Platform API 创建、修改、只读分析 Excel，或管理该服务的上传、任务和下载时使用。普通表格处理和 macOS 快捷指令不触发。
---

# Shortcut AI 表格

Shortcut 在云端执行任务，可能消耗额度。`ask` 也会上传输入文件。只发送用户指定的任务内容和文件。用户要求仅本地处理时，不调用此服务。

## 准备

将 `<skill-dir>` 换成本文件所在目录的绝对路径，在用户的工作目录执行。脚本由 uv 管理 Python 和依赖。本次会话首次使用这把密钥时先验证。

```sh
cli="<skill-dir>/scripts/shortcut_api.py"
uv run "$cli" verify
```

脚本读取环境变量 `SHORTCUT_API_KEY`。缺失时提示用户在 [Shortcut 设置](https://shortcut.ai/?openSettings=api-keys) 创建密钥并通过本机密钥管理工具注入运行环境。不要让用户把密钥粘进对话、命令或仓库。保留 `verify` 默认的密钥隐藏行为。

## 选择流程

- **新建或修改**用 `run`。在提示中写清工作表、列名、公式和格式要求。用 `-o` 指定新路径，避免覆盖输入或已有文件。
- **只问问题、复核或解释**用 `submit --mode ask`，再用 `wait` 获取摘要，无需下载工作簿。要同时获取服务返回的文件时可用 `run --mode ask` 并另存。

```sh
uv run "$cli" run --prompt "创建按月汇总收入、支出和结余的预算表" -o budget.xlsx
uv run "$cli" run --init-file sales.xlsx --prompt "按 Revenue 和 Cost 计算利润和利润率，按月合计" -o sales_enriched.xlsx
uv run "$cli" submit --mode ask --init-file sales.xlsx --prompt "检查数据一致性，列出异常单元格和依据"
uv run "$cli" wait "<runId>"
```

将 `<runId>` 换成提交返回的任务标识。长任务也可分步执行。用 `status` 查一次进度，`wait` 超时后沿用同一标识继续等。提交结果不明时先查 `runs`，避免重复计费。

```sh
uv run "$cli" runs --limit 20
uv run "$cli" status "<runId>"
uv run "$cli" download "<runId>" -o result.xlsx
uv run "$cli" artifact "<runId>" "<filename>" -o report.csv
```

- `--init-file` 指定起始表格，`--context-file` 可重复提供参考材料。都可传本地路径或 `upload 文件路径` 返回的 `fileId`。反复处理同一版本时可复用 ID。
- 用 `skills` 查询服务端技能，再通过 `--skill ID` 指定。需要额外产物时用 `--artifacts --artifacts-dir 新目录`。接口、错误处理和回调签名见 [API 参考](references/api.md)。

## 核对结果

进度写入 stderr，整个 stdout 是一个 JSON 对象。确认任务为 `completed`，转述 `summary`，说明实际下载的工作簿和附件路径，并核对用户要求的工作表、公式或数值。`output` 为 `null` 时没有下载工作簿。若用户需要文件，应明确告知缺少交付物。失败或取消时保留任务标识并说明原因。

## 验证 Skill

在 Skill 根目录运行 `uv run python -B -m unittest discover -s tests -v`，以本地模拟服务验证命令。实际运行 [三个云端用例](evals/evals.json) 会消耗额度，样例文件路径相对 Skill 根目录解析。
