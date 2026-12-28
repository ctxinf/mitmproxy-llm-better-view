# LLM Better View — Rust service

一个独立的 HTTP/HTTPS **反向代理**和 LLM 请求观测服务。无需 Python、mitmproxy 或浏览器插件；单个 Rust 二进制内嵌 React/Vite 构建产物，完整复刻原项目的 LLM 可视化视图，SQLite 持久化请求、响应、分类元数据和服务设置。原有 userscript 不受影响。

## 快速启动

构建（从本仓库根目录执行）：

```sh
cd app-separate-gateway-rs/web
npm ci
npm run build
cd ..
cargo build --release --locked
./target/release/llm-better-view --db ./flows.sqlite --listen 127.0.0.1 --port 9090
```

首次启动在终端提示设置管理员密码，不检查密码复杂度。无终端的部署使用环境变量 `LLMV_ADMIN_PASSWORD`（或 `--admin-password`；注意命令行参数可能被其他本机进程看到）。明确接受免登录风险时可在初次启动加 `--no-auth`。初始化完成后，密码、登录开关、捕获上限、请求大小限制、时间分组阈值、反代路由均通过 Web Options 动态配置并保存在 SQLite。不要在已有数据库启动命令上反复设置密码。

浏览器访问 `http://127.0.0.1:9090/`，在 Options 中添加反代目标。每个 route 固定一个上游 URL；路径和 query 透传。例如：

| Route name | Upstream | SDK base URL |
| --- | --- | --- |
| openai | https://api.openai.com | http://127.0.0.1:9090/proxy/openai/v1 |
| claude | https://api.anthropic.com | http://127.0.0.1:9090/proxy/claude |
| gemini | https://generativelanguage.googleapis.com | http://127.0.0.1:9090/proxy/gemini |

具体 SDK 是否自行附加 `/v1` 取决于客户端。也可以把固定路径配置进 upstream（例如 `https://gateway.example/api`）。代理只向管理员配置的 HTTP(S) 目标转发，不接受客户端指定任意地址。不支持 CONNECT、透明代理、MITM CA 或 WebSocket；上游 TLS 正常校验证书；私有 CA 可使用 `--upstream-ca ca.pem` 增加信任，不关闭验证；可使用 `--tls-cert cert.pem --tls-key key.pem` 提供入站 HTTPS。响应 SSE 不等待整个响应结束再转发。HTTP 跳转不自动跟随；原始响应状态和 Location 返回客户端。

## 会话分组依据

不修改任何客户端请求，HTTP 没有一个适用于所有 Agent 的统一会话头。按证据优先级索引：

1. 明确的 session/conversation header：`x-deepseek-harness-session-id`、`x-opencode-session`、`x-claude-code-session-id`、`x-coding-sh-session`、`x-session-id`、`session-id`、`session_id`、`n-session`、`x-conversation-id`。同一个 route、host 和 key 下关联；不跨 key 混组。
2. OpenAI Responses 的 `conversation`、`previous_response_id`；后者和记录过的 `response.id` 关联（JSON 或 SSE 中的 response 对象）。如果上一轮尚未捕获，使用该 parent id 作为有限的关联线索。
3. `x-session-affinity`、`prompt_cache_key`：标为 **Affinity hint**，并非严格会话 ID。不要默认以 `x-client-request-id`、`x-request-id` 或用户 ID 分组；它们可能是一请求一号或跨会话共享。
4. 无可靠标记的请求不自动合并。可开启独立的 Time groups，按相邻时间差大于阈值划分连续请求窗口（默认 30 分钟）。

Pi 的 [model config](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models-configuration.md) 支持 `compat.sendSessionAffinityHeaders` 和多种 `sessionAffinityFormat`；具体 provider 路由及版本可能不发送。DSH 的 [DeepSeek adapter](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm-deepseek/src/adapter.ts) 仅在提供 sessionId 时发送 `x-deepseek-harness-session-id`。两者是可识别的客户端约定，不是标准保证。

## Web

- API tree：OpenAI（Chat / Responses）、Claude、Gemini、Other，沿用原项目 provider 图标。
- host（含非默认端口）、masked API key、model、时间范围过滤在 SQLite 中完成；列表分页。
- 行的 provider icon、model name、masked key 可分别开关；时间分组、会话分组也可独立开关。
- 请求、响应、raw/headers、手动选择协议；在 React 中完整复刻原项目 OpenAI Chat / OpenAI Responses / Claude / Gemini 的专用可视化组件，复用原有 `src/lib/transfer` SSE 聚合服务和 Gemini wrapper adapter，保留原始捕获内容和其它字段，并可下载捕获的原始字节。
- 请求按配置上限缓冲（默认最大 32 MiB，超过返回 413）；响应分块流转、按有界批次写入 SQLite，而不是将流对象长期放在 RAM。默认单方向捕获 8 MiB，超过只截断捕获，正常转发不截断。捕获上限 0 仅保存元数据。列表不加载流体。完整数据在详情读取时才加载。历史数据在数据库持续保留；建议监控磁盘空间。

## 安全边界

默认只监听 loopback。管理员密码使用 Argon2 哈希，登录 token 为随机值且只保存哈希，Cookie 为 HttpOnly/SameSite=Strict；启用 TLS 时使用 Secure。管理员 API 同源且禁止跨站变更。

API Authorization、Cookie、常见 key/secret/token header 和已知 query key 不落明文；列表使用 DB 内独立随机盐的 HMAC 指纹显示匿名 mask，不展示 key 中任一字符。解密后的原始请求/响应主体仍可能包含用户的敏感提示、工具输出、凭据或未知认证字段，只有授权环境可使用本工具；SQLite **不加密**。如不需要正文，把 capture limit 调为 0。不要暴露管理界面或代理路由给不可信网络。管理密码保护查看和配置，不会替代上游 API 认证。HTTP 上游目的是支持本地服务；远程上游选择 HTTPS，避免明文转发 API key。

## Docker / Release

```sh
# 根目录作为 build context
docker build -f app-separate-gateway-rs/Dockerfile -t llm-better-view-service .
docker run --rm -p 127.0.0.1:9090:9090 -v llmv-data:/data \
  -e LLMV_ADMIN_PASSWORD='initial-password' llm-better-view-service
```

数据目录须可被容器 UID 10001 写入。发布使用独立 tag，例如 `rust-service-v0.1.0`；CI 编译 Linux x86_64 / aarch64、macOS aarch64、Windows x86_64 binary，上传 zip/tar.gz 和 SHA256SUMS，构建 GHCR multi-arch image。原 userscript workflow 不处理 service tag。仅 push tag 后触发发布。

## 验证

```sh
cd app-separate-gateway-rs/web && npm test && npm run build
cd .. && cargo test --locked && cargo build --release --locked
python3 tests/integration.py target/release/llm-better-view
```

本地集成测试只使用合成的请求和 mock upstream，无真实 API key、不调用实际模型服务。
