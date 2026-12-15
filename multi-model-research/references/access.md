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
| 智谱 | [ZCode](https://zcode.z.ai/cn/docs/configuration) 的命令行工具 | 国内账号用 `zcode login bigmodel`，海外账号用 `zcode login zai`。若仅装了 macOS 应用，使用 `doctor --only zcode` 打印的完整授权命令。保持命令运行，在浏览器确认授权，等终端报告登录成功和所选 GLM |

- 只有明确请求多模型调研才执行 `run`。首次使用可只运行 `bun "$S/scripts/research.mjs" doctor`。它会访问所选网页检查登录，但不发题。`ready` 表示网页通过预检。`cli_ready` 仅表示命令与必要选项可用，实际授权、额度和回答仍需在发题时验证。
- 仅一个 OpenCLI 上下文在线时自动选用。多个在线时列出候选，让用户指定 `--profile <ID或别名>`。也可用已有 `OPENCLI_PROFILE`。显式指定的资料不在线时不会自动换号。Chrome 目录名、OpenCLI 上下文 ID 和一次性的标签会话是三个概念。跨机不复制浏览器资料或凭据。
- Kimi 和 ZCode 优先查找 PATH，可用 `MMR_KIMI_BIN`、`MMR_ZCODE_BIN` 指定可执行文件的绝对路径。macOS 还检查系统和用户的 Applications 目录下 ZCode.app 自带的命令行文件及内置配置。桌面包的脚本依赖其支持的 Node 运行时。不要把账号、密钥或特定机器的路径写入 Skill。
- CLI 在各自的临时空目录中启动。Kimi 使用无工具的 agent，ZCode 使用 guarded 模式并禁用常见操作工具。临时目录不构成系统沙箱，CLI 仍使用本机已有账号、插件和服务设置。只发送可分享的问题包。请确认自定义提供商与目标渠道一致，不能从命令名推断实际模型版本。

## 故障与补跑

- ZCode 提示 `Select a model before sending a message` 表示 CLI 缺少模型选择。即使桌面端已连接，也要核对 CLI 的默认模型。支持交互界面时可用 `/model` 选择 GLM。若桌面包缺少 `@zcode/tui`，可用上面的登录命令完成浏览器授权。附加 `--no-browser` 可自行选择浏览器打开本次授权链接。不要把临时授权链接写进报告或仓库。

```sh
bun "$S/scripts/research.mjs" doctor --only qwen,kimi
bun "$S/scripts/research.mjs" run --questions-file "$R/questions.md" --output-dir "$R" --only qwen,kimi
```

- `needs_login`、`model_required`、`verification` 按提示手动处理。`missing_cli` 或 `incompatible` 先核对 `--help`。支持的最低能力见脚本各渠道的参数检查。`bridge_unavailable` 优先检查扩展和本机连接权限。仅沙箱内连接失败时申请正常的本机访问，不要让用户重复登录。
- `run` 只在 `status.json` 中记录状态、时间、文件名、提示和问题摘要值。回答文件为助手正文。运行时 stderr 逐路打印进度，stdout 返回 JSON。退出码 0 表示本次至少一个渠道可用，3 表示全部缺席，2 表示参数或运行目录错误。始终看每一项状态。
- 同一目录内不可换题。已收到的答案自动复用，缺失或被改写的文件需要先恢复。明确未提交的渠道和明确被拒绝的 CLI 授权可在处理后用 `--only` 补跑。`outcome: unknown` 或 `dispatching` 表示可能已提交，先核实对应对话，不自动重试。若查实未发送，可另建目录用同一份题目和 `--only` 仅补该渠道，汇总时保留两个目录的出处。程序异常中断时先确认 `.running` 中的进程已经结束，再处理残留锁并核对记录。
- 网页适配器变更时先检查 `opencli <站点> ask --help -f json` 和 `opencli adapter check <站点>/ask`。四站都使用 `--new true --window background --site-session ephemeral -f json`。排查页面用 `opencli browser open <网址> --session <唯一名称> --window background`，同一会话下查看 `state --diagnostics`，然后关闭本次自建会话。不要绑定用户当前标签。`ask` 和适配器执行测试会真实发题。
