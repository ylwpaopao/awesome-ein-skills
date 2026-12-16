# Shortcut 表格 API 参考

[平台指南](https://shortcut.ai/docs/platform-api) · [交互文档](https://api.shortcut.ai/api/docs/) · [OpenAPI](https://api.shortcut.ai/api/openapi.json)

下表对应随 Skill 提供的客户端。字段与额度限制可能调整，集成前可查官方文档。默认地址为 `https://api.shortcut.ai/api/spreadsheets`，请求携带 `Authorization: Bearer <key>`。本地测试可用 `SHORTCUT_API_BASE` 指向模拟服务，此时必须用假密钥。

## 命令与请求

| 命令 | 相对接口 | 行为 |
| --- | --- | --- |
| `verify` | `GET /verify` | 检查密钥，默认移除返回值中的 `webhookSecret`。 |
| `upload FILE` | `POST /upload` | 以 multipart 的 `file` 字段上传，返回 `fileId`。 |
| `submit` | `POST /` | 提交 JSON，返回 `runId`。 |
| `status RUN_ID` | `GET /{runId}` | 查询一次，保留服务端响应。 |
| `wait RUN_ID` | 同上 | 轮询到终态，`--interval` 默认 10 秒，`--timeout` 默认 1900 秒。客户端超时不会取消远端任务。 |
| `download RUN_ID -o FILE` | `GET /{runId}/download` | 下载已完成任务的工作簿。 |
| `artifact RUN_ID NAME -o FILE` | `GET /{runId}/artifacts/{filename}` | 下载 `artifacts` 中指定的附件。 |
| `runs` | `GET /` | 分页查看任务，支持 `--limit` 和 `--offset`。 |
| `skills` | `GET /skills` | 查询当前账户可用的服务端技能 ID。 |
| `run` | 组合以上接口 | 提交并轮询，有 `downloadUrl` 时下载工作簿，可选下载附件。 |

## 提交参数

| 选项 | JSON 字段 | 含义 |
| --- | --- | --- |
| `--prompt` | `prompt` | 必填，写给云端 Agent 的任务要求。 |
| `--init-file` | `initFile` | 起始工作簿 ID。本地文件会先自动上传。 |
| `--context-file` | `contextFiles` | 参考文件 ID 列表。客户端最多接受 5 个。 |
| `--mode` | `mode` | 默认使用 `action` 编辑工作簿，`ask` 做只读分析。 |
| `--timeout-ms` | `timeoutMs` | 服务端任务超时，单位毫秒。 |
| `--skill` | `skills` | 用 `skills` 返回的完整 ID，含来源前缀。可重复，通常选一个。 |
| `--webhook-url` | `webhookUrl` | 只向用户指定的接收地址发送任务回调。 |

## 状态与错误

- `queued`、`running`、`finalizing` 时继续等。`completed` 后检查 `summary`、`downloadUrl` 和 `artifacts`。可能只有摘要。
- `failed`、`error` 和 `cancelled` 都会终止轮询。`wait` 和 `run` 此时返回非零退出码，先看返回的 `error`。缺少环境变量时脚本以 2 退出。
- HTTP 401 检查密钥，402 检查额度，403 检查任务归属，404 核对 ID 或文件名，409 等待任务完成，413 检查文件大小，429 等待限流解除。网络中断时先确认服务端是否已接单。

## 回调验签

仅在配置回调接收端时使用密钥对应的 `webhookSecret`。客户端的 `verify --show-secret` 会将它写到标准输出，避免在对话、共享终端或日志中运行。接收端用原始请求体字节 `raw_body` 计算签名，与 `X-Shortcut-Signature` 请求头 `signature_header` 比较，验证通过后再处理事件。

```python
import hashlib
import hmac

expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
ok = hmac.compare_digest(expected, signature_header)
```
