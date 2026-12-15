# 环境与登录

## 首次使用

命令在运行 Skill 的机器执行。在同一个终端确认 `bun --version`。脚本只用 Bun 的内置功能。缺哪个工具就提示哪个渠道，保留能运行的渠道。缺 Bun 时可先做原生调研。只在用户同意后安装软件或更改配置。

| 渠道 | 所需环境 | 首次使用或登录失效 |
|---|---|---|
| 四个网页 | [OpenCLI](https://github.com/jackwener/OpenCLI) 和目标 Chrome 资料中的 Browser Bridge 扩展 | 用 `opencli doctor` 和 `opencli profile list` 核对连接。打开 Chrome 并启用扩展即可复用该资料内的网页登录状态 |
| DeepSeek | `opencli deepseek status` | [登录 DeepSeek](https://chat.deepseek.com/) |
| 国内千问 | `opencli qwen status` | [登录千问](https://www.qianwen.com/)。用这个网址手动登录，本机验证过的 OpenCLI 2.1.0 的 `qwen login`、`whoami` 指向另一个站点 |
| Gemini | `opencli gemini status` | [登录 Gemini](https://gemini.google.com/app)。页面未就绪时等待加载结束 |
| Grok | `opencli grok whoami` | [登录 Grok](https://grok.com/) 并手动完成可能出现的验证。可见输入框有时仍是游客，脚本只用账号检查判断是否就绪，不保存身份字段 |
| Kimi | [Kimi Code CLI](https://moonshotai.github.io/kimi-code/) | 终端执行 `kimi login`，按提示授权。用 `kimi provider list` 核对默认模型，必要时用 `MMR_KIMI_MODEL` 指定已配置的 Kimi 模型别名 |
| 智谱 | [ZCode](https://zcode.z.ai/cn/docs/configuration) | 先确认套餐。团队用下方桌面端流程。仅在确认使用个人套餐时，国内执行 `zcode login bigmodel`，海外执行 `zcode login zai`。若仅装了 macOS 应用，使用 `doctor --only zcode` 打印的完整个人授权命令 |

- 只有明确请求多模型调研才执行 `run`。首次使用可只运行 `bun "$S/scripts/research.mjs" doctor`。它会访问所选网页检查登录，但不发题。`ready` 表示网页通过预检。`cli_ready` 仅表示命令与必要选项可用，实际授权、额度和回答仍需在发题时验证。
- 仅一个 OpenCLI 上下文在线时自动选用。多个在线时列出候选，让用户指定 `--profile <ID或别名>`。也可用已有 `OPENCLI_PROFILE`。显式指定的资料不在线时不会自动换号。Chrome 目录名、OpenCLI 上下文 ID 和一次性的标签会话是三个概念。跨机不复制浏览器资料或凭据。
- Kimi 和 ZCode 优先查找 PATH，可用 `MMR_KIMI_BIN`、`MMR_ZCODE_BIN` 指定可执行文件的绝对路径。macOS 还检查系统和用户的 Applications 目录下 ZCode.app 自带的命令行文件及内置配置。桌面包的脚本依赖其支持的 Node 运行时。不要把账号、密钥或特定机器的路径写入 Skill。
- CLI 在各自的临时空目录中启动。Kimi 使用无工具的 agent，ZCode 使用 guarded 模式并禁用常见操作工具。临时目录不构成系统沙箱，CLI 仍使用本机已有账号、插件和服务设置。只发送可分享的问题包。请确认自定义提供商与目标渠道一致，不能从命令名推断实际模型版本。

## 智谱团队套餐

ZCode 桌面端的“设置 → 模型设置 → BigModel → 连接方式”可选择具体团队。实测桌面版 3.17.2 自带的独立 CLI 0.17.1 登录会选个人套餐，同一个登录账号也可能走不同的额度。不要为团队运行 `zcode login`、改写供应商配置或复制凭据。

1. 脚本只读 ZCode 的 `v2/setting.json`，检测到团队后跳过独立 CLI。要求仅用团队时设置 `MMR_ZCODE_PLAN=team`，缺少可验证配置会返回 `plan_unverified`。脚本不启动桌面应用或代替用户授权。
2. `run` 首次返回 `desktop_required` 时，取 `status.json` 中的 `channels.zcode.desktop.workspace`。用桌面操作工具在 ZCode 打开这个独立空目录，核实当前团队和 GLM，确认没有同题任务后新建任务，仅发送原题一次。问题包以 `/` 或 `-` 起头时，和脚本一样在前面加 `# 调研问题` 及一个空行。不要附加文件或批准工具调用。
3. 桌面回答结束后，用相同的题目和运行目录执行 `run --only zcode`。脚本只读本机 ZCode 的 `cli/db/db.sqlite`，按独立目录、原题、已完成的主请求和团队供应商核对，保存正文至 `desktop-zcode.md`。不提取思考过程或其他会话。遇到 `desktop_pending`、`desktop_unavailable` 或 `plan_unverified` 时核对原任务和套餐，勿重发，勿切个人渠道。

## 故障与补跑

- 个人 CLI 提示 `Select a model before sending a message` 表示缺少模型选择。可用 `/model` 选择 GLM。若缺少 `@zcode/tui`，可用上面的个人登录命令完成浏览器授权。附加 `--no-browser` 可自行选择浏览器打开授权链接。不要把临时授权链接写进报告或仓库。

```sh
bun "$S/scripts/research.mjs" doctor --only qwen,kimi
bun "$S/scripts/research.mjs" run --questions-file "$R/questions.md" --output-dir "$R" --only qwen,kimi
```

- `needs_login`、`model_required`、`verification` 按提示手动处理。`missing_cli` 或 `incompatible` 先核对 `--help`。支持的最低能力见脚本各渠道的参数检查。`bridge_unavailable` 优先检查扩展和本机连接权限。仅沙箱内连接失败时申请正常的本机访问，不要让用户重复登录。
- `status.json` 记录各渠道状态、时间、文件名、提示和摘要值。桌面任务另记空目录路径、团队配置摘要及核实后的供应商和模型。回答文件只含助手正文。stderr 逐路打印进度，stdout 返回 JSON。退出码 0 包括等待桌面操作的 `desktop_required`，3 表示无可用结果，2 表示参数或运行目录错误。始终逐项核对状态，`refused` 不作为回答。
- 同一目录内不可换题。已收到的答案自动复用，缺失或被改写的文件需要先恢复。明确未提交的渠道和明确被拒绝的 CLI 授权可在处理后用 `--only` 补跑。`outcome: unknown` 或 `dispatching` 表示可能已提交，先核实对应对话，不自动重试。若查实未发送，可另建目录用同一份题目和 `--only` 仅补该渠道，汇总时保留两个目录的出处。程序异常中断时先确认 `.running` 中的进程已经结束，再处理残留锁并核对记录。
- DeepSeek、Gemini 使用内置 `ask --new true`。千问、Grok 仍以站点命令检查登录，随后用 [web-chat.mjs](../scripts/web-chat.mjs) 在独立后台页核对输入、发送一次并匹配本轮回答。排查页面用 `opencli browser open <网址> --session <唯一名称> --window background`，同一会话下查看 `state --diagnostics`，然后关闭本次自建会话。不要绑定用户当前标签。`ask` 和适配器执行测试会真实发题。
