# awesome-ein-skills

保存我开发的 AI Agent Skills。

## Skills

| Skill | 用途 |
| --- | --- |
| [multi-model-research](multi-model-research/SKILL.md) | 按明确要求并行询问 DeepSeek、国内千问、Gemini、Grok、Kimi Code 和智谱 ZCode，结合原始资料核实结论和分歧。ZCode 默认仅通过后台命令行使用团队套餐。 |
| [multi-web-search](multi-web-search/SKILL.md) | 仅在明确要求多渠道搜索时使用。首轮并发调用当前 Agent 的原生 Web Search、Exa、Tavily、Parallel 和 Firecrawl，合并重复来源，按需补查。 |
| [merriam-webster](merriam-webster/SKILL.md) | 直接调用韦氏官方 Thesaurus API，支持英文、中文词和描述找词，按义项保留同义／近义词分组、例句与原站链接。 |
| [init-agents](init-agents/SKILL.md) | 初始化 Codex、Claude Code 项目配置和 Git 仓库，保留已有文件。支持 macOS 和 Linux。 |
| [reading-mentor](reading-mentor/SKILL.md) | 阅读文档时，从批量问题推断知识缺口，围绕主线串起背景、术语与解答。支持链接、PDF 和原文。 |
| [doi-to-zotero](doi-to-zotero/SKILL.md) | 按 DOI 或链接收录全文，默认存入 AssetPricing，可指定其他分类。优先正式出版版，找不到时附同篇作者稿或工作论文并标明版本，核对附件后清理下载文件。 |
| [dictation-dictionary](dictation-dictionary/SKILL.md) | 从听写纠错积累独立主词库，维护按应用排除清单，经确认及备份后同步 Typeless、PLAUD 中国区和 Codex。 |
| [shortcut-spreadsheets](shortcut-spreadsheets/SKILL.md) | 按明确要求通过 Shortcut AI 云端创建、修改或只读分析 Excel，查询任务并下载工作簿和附件。[历史评测](docs/evals/shortcut-spreadsheets/README.md) |
| [efund-slides-template](efund-slides-template/SKILL.md) | 自带易方达 V5 品牌底板和中英文字体，移植成熟的内容、版式与视觉复核规则；先制作离线 HTML，再导出 PDF 或视觉保真的图像型 PPTX。 |

## 使用

在 CC Switch 中添加本 GitHub 仓库，自行首次安装并管理各 Agent 的启用状态。具体用法见各目录的 `SKILL.md`。

每个 Skill 独立存放，包含 `SKILL.md` 及运行所需的脚本、资源和元数据。本仓库的本地开发配置不纳入版本控制。

## 发布后的本机同步

按 [AGENTS.md](AGENTS.md) 发布到 GitHub `main` 后，Agent 在发布机运行 [同步脚本](scripts/sync-cc-switch.mjs)。手动推送时也可单独执行。以 `multi-model-research` 为例，第一行只检查，第二行执行更新。

```sh
bun scripts/sync-cc-switch.mjs --check multi-model-research
bun scripts/sync-cc-switch.mjs multi-model-research
```

脚本要求本地 `HEAD` 与 GitHub `main` 一致，从该提交提取文件，跳过未安装项。适用于 macOS 上 CC Switch 的默认统一目录和符号链接模式，已验证数据库版本 31。脚本直接替换对应的统一目录，在 SQLite 事务中更新该项的名称、描述、内容哈希和更新时间，保留来源和启用设置。旧目录和原记录备份在 `~/Library/Caches/awesome-ein-skills/`。已运行的会话可能需要重新加载 Skill。
