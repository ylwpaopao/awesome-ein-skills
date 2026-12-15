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
| 智谱 | [ZCode](https://zcode.z.ai/cn/docs/configuration) 和配套的命令行 Host | 默认只用下方团队流程。缺少团队授权时不要执行 `zcode login` |

- 只有明确请求多模型调研才执行 `run`。首次使用可只运行 `bun "$S/scripts/research.mjs" doctor`。它会访问所选网页检查登录，但不发题。`ready` 表示网页通过预检。Kimi 和个人 ZCode 的 `cli_ready` 只代表命令可用。团队 ZCode 还会检查当前团队和有效模型。额度与实际回答须在发题时验证。
- 仅一个 OpenCLI 上下文在线时自动选用。多个在线时列出候选，让用户指定 `--profile <ID或别名>`。也可用已有 `OPENCLI_PROFILE`。显式指定的资料不在线时不会自动换号。Chrome 目录名、OpenCLI 上下文 ID 和一次性的标签会话是三个概念。跨机不复制浏览器资料或凭据。
- Kimi 和单独指定的个人 ZCode 会查找 PATH，可用 `MMR_KIMI_BIN`、`MMR_ZCODE_BIN` 指定绝对路径。macOS 上也会查找 ZCode.app 自带的 CLI。团队命令行组件单独匹配，请见下文。
- CLI 在各自的临时空目录中启动。Kimi 使用无工具的 agent，智谱团队使用不附带工具的独立文本请求，个人 CLI 使用 guarded 模式并禁用常见操作工具。临时目录不构成系统沙箱，CLI 仍使用本机已有账号、插件和服务设置。只发送可分享的问题包。请确认自定义提供商与目标渠道一致，不能从命令名推断实际模型版本。

## 智谱团队套餐

在 ZCode 的「模型设置 → BigModel → 连接方式」中选好团队。登录同一账号，也可能使用不同额度。桌面应用自带的 `Contents/Resources/glm/zcode.cjs` 可以直接执行，未必在 PATH 里。3.17.2 和 4.2.1 的独立登录只选择个人 Coding Plan，不要用它验证团队。

**首次准备**　支持 Apple Silicon macOS 和 ZCode 4.2.1。首次经用户同意运行以下命令。已有缓存时直接预检。

```sh
bun "$S/scripts/setup-zcode.mjs"
bun "$S/scripts/research.mjs" doctor --only zcode
```

- 准备脚本下载约 85 MB 的[官方命令行包](https://cdn-zcode.z.ai/zcode/electron/releases/4.2.1/source-server-release.json)，按固定 SHA-256 校验后解压到用户的 `~/Library/Caches/multi-model-research/`。也可传入已下载的官方 tar.gz 文件路径。无需全局安装、修改 PATH、安装 ACP 适配器或注册常驻服务。使用可信的自备同版本组件时，`MMR_ZCODE_SERVER_BIN` 可指定其 `bin/zcode` 绝对路径。
- 脚本读取桌面团队选择并临时启动 `zcode serve --json`。只连接自己启动、开启认证、监听本机回环地址的进程。官方 Host 负责系统凭据、团队鉴权与 `zcode.cjs app-server --stdio`。Skill 通过 [ZCode 协议](https://github.com/zai-org/ZCode/blob/main/docs/zcode-protocol.md)的 `workspace/generateText` 提问，不操控桌面、不读取聊天数据库。接口可能随版本变化，升级后须重新验证。
- 预检核对本地和 Host 的团队、项目和产品，检查实际生效的供应商及 GLM 型号。默认优先 GLM-5.4。运行时仅发送问题正文，工具列表为空。回复再次匹配套餐与模型才写入 `cli-zcode.md`。不要复制个人令牌、改写供应商配置或把账号标识写进报告。
- 已登录且系统已授权时可后台运行。首次访问钥匙串、凭据过期或需要人工验证时，由用户本人处理。若用户要求完全无打扰且尚未确认授权，先跳过智谱。不要自动重复触发系统提示。
- `missing_host` 表示缺少依赖，`incompatible` 表示版本不匹配。`host_in_use` 表示存在其他实例或独立凭据目录，不接管或终止它。`host_unavailable` 时检查系统授权和本机通信权限。`plan_unverified` 时检查团队及项目，禁止切个人套餐。旧版未完成的桌面任务标记 `legacy_pending`，不自动重发。

## 故障与补跑

- 仅当用户明确指定个人套餐、且桌面端未选团队时，才允许 `MMR_ZCODE_PLAN=individual` 使用独立 CLI。国内个人授权用 `zcode login bigmodel`，海外用 `zcode login zai`。遇到缺少模型选择时核实 GLM 配置。

```sh
bun "$S/scripts/research.mjs" doctor --only qwen,kimi
bun "$S/scripts/research.mjs" run --questions-file "$R/questions.md" --output-dir "$R" --only qwen,kimi
```

- `needs_login`、`model_required`、`verification` 按提示手动处理。`missing_cli` 或 `incompatible` 先核对 `--help`。支持的最低能力见脚本各渠道的参数检查。`bridge_unavailable` 优先检查扩展和本机连接权限。仅沙箱内连接失败时申请正常的本机访问，不要让用户重复登录。
- `status.json` 记录各渠道状态、时间、文件名、提示和摘要。团队路由为 `zcode-app-server`，记录团队配置摘要和目标供应商，成功后另记模型。回答文件只含正文。stderr 逐路打印进度，stdout 返回 JSON。退出码 0 表示至少有一条可用结果，3 表示无可用结果，2 表示参数或目录错误。始终逐项核对状态，`refused` 不作为回答。
- 同一目录内不可换题。已收到的答案自动复用，缺失或被改写的文件需要先恢复。明确未提交的渠道和明确被拒绝的 CLI 授权可在处理后用 `--only` 补跑。`outcome: unknown` 或 `dispatching` 表示可能已提交，先核实对应对话，不自动重试。若查实未发送，可另建目录用同一份题目和 `--only` 仅补该渠道，汇总时保留两个目录的出处。程序异常中断时先确认 `.running` 中的进程已经结束，再处理残留锁并核对记录。
- DeepSeek、Gemini 使用内置 `ask --new true`。千问、Grok 仍以站点命令检查登录，随后用 [web-chat.mjs](../scripts/web-chat.mjs) 在独立后台页核对输入、发送一次并匹配本轮回答。排查页面用 `opencli browser open <网址> --session <唯一名称> --window background`，同一会话下查看 `state --diagnostics`，然后关闭本次自建会话。不要绑定用户当前标签。`ask` 和适配器执行测试会真实发题。
