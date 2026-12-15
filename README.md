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
| [doi-to-zotero](doi-to-zotero/SKILL.md) | 只需 DOI 或文献链接，优先用 Zotero 插件与 Playwright 收录全文；默认存入 AssetPricing，支持指定其他分类，核对附件后清理下载文件。 |
| [dictation-dictionary](dictation-dictionary/SKILL.md) | 从听写纠错积累独立主词库，维护按应用排除清单，经确认及备份后同步 Typeless、PLAUD 中国区和 Codex。 |
| [efund-slides-template](efund-slides-template/SKILL.md) | 自带易方达 V5 品牌底板和中英文字体，移植成熟的内容、版式与视觉复核规则；先制作离线 HTML，再导出 PDF 或视觉保真的图像型 PPTX。 |

## 使用

在 CC Switch 中添加本 GitHub 仓库，按需安装和更新 Skill，并统一管理各 Agent 的启用状态。具体用法见各目录的 `SKILL.md`。

每个 Skill 独立存放，包含 `SKILL.md` 及运行所需的脚本、资源和元数据。本仓库的本地开发配置不纳入版本控制。
