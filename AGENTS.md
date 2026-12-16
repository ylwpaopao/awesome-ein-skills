# 仓库约定

本仓库用来开发及保存自用 AI Agent Skills。

- 每个 Skill 独立放在根目录下，以 `SKILL.md` 为入口；配套脚本、资源和元数据放在同一目录内。
- 新增、重命名或修改 Skill 用途时，同步更新根目录 `README.md`；Skill 名称链接到对应的 `SKILL.md`。
- 指令保持简短，写清触发条件、执行步骤和完成标准；详细资料按需拆分，通过相对路径引用。
- 修改脚本后，验证受影响的实际场景；涉及项目初始化时，检查已有文件是否得到保留。
- 本地 Agent 配置、凭据和缓存按 `.gitignore` 排除。
- 共享规则只维护在 `AGENTS.md`；`CLAUDE.md` 仅保留 `@AGENTS.md`。
- 新增或更新 Skill 时，验证通过后默认提交本次相关改动，并推送到本项目的 GitHub 仓库。
- 首次安装和各 Agent 的启用开关由用户在 CC Switch 中管理。未安装的 Skill 自动跳过，不在 Agent 目录直接安装、覆盖或删除。
- 每次将 Skill 推送到 GitHub `main` 成功后，默认运行 `bun scripts/sync-cc-switch.mjs <本次更新的 Skill 目录名...>`。仅同步 CC Switch 已从本仓库安装的对应项，保留 GitHub 来源和各 Agent 开关。即使只改了 Skill 脚本、没有更改版本号，也要同步。
- 同步时核对远端提交、CC Switch 统一目录与内容哈希、已启用 Agent 的符号链接。遇到本地修改、来源不符、非链接安装或不兼容的数据库版本时保留现场，分别报告 GitHub 推送和本机同步结果。只检查时加 `--check`。


## Skill 开发原则

- skill中模式固定的执行步骤，优先使用代码脚本实现，其次再使用给大模型的instruction的形式实现。
