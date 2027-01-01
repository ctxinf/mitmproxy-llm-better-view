# llm-better-view-gateway

[English](README.md)

## 简介

独立的 HTTP(S) 反向代理和 LLM 流量查看器，支持 OpenAI Chat/Responses、Claude、Gemini ，支持流式传输、历史记录持久化和会话分组。

## 安装与启动

**CLI**（Linux x64/ARM64、macOS ARM64）

```sh
curl -fsSL https://github.com/ctxinf/mitmproxy-llm-better-view/releases/download/llm-better-view-gateway-v0.6.0/install.sh | bash
~/.local/bin/llm-better-view-gateway
```

Windows x64：[下载 ZIP](https://github.com/ctxinf/mitmproxy-llm-better-view/releases/tag/llm-better-view-gateway-v0.6.0)。

**Docker**

[compose.yml](compose.yml)：

```yaml
services:
  llm-better-view-gateway:
    image: ghcr.io/ctxinf/llm-better-view-gateway:latest
    ports:
      - "127.0.0.1:9090:9090"
    volumes:
      - llm-better-view-gateway-data:/data
    restart: unless-stopped

volumes:
  llm-better-view-gateway-data:
```

```sh
docker compose up -d
```

升级时保留原 Compose 项目和数据卷名（若原名为 `gateway-data`，两处均沿用该名称）。先停止并移除旧的 `gateway` 服务。

打开 <http://127.0.0.1:9090> 设置管理员密码，在 **Settings** 修改路由、登录和捕获上限。CLI 可设置 `--db`、`--listen`、`--port`；首次启动可用 `--no-auth` 或环境变量 `LLMV_ADMIN_PASSWORD`。TLS 参数见 `--help`。使用 `--base-path /gateway` 将界面和 API 部署在 `/gateway/` 下（默认：`/`），采用默认路由前缀时，客户端路径以 `/gateway/proxy/` 开头。

默认数据库文件为 `llm-better-view-gateway-flows.sqlite`，保存在用户数据目录（Linux：`~/.local/share/llm-better-view-gateway/`；Docker：`/data/.local/share/llm-better-view-gateway/`）。已有数据库会继续使用。

捕获异步且有全局内存上限。存储压力过大时可能截断或跳过捕获，转发仍继续；超过请求内存预算则返回 HTTP 503。指标见 **Settings → Database → Capture performance**，内存参数见 `--help`。高并发多 MiB 请求可考虑 `LLMV_CAPTURE_QUEUE_MIB=256`。

捕获内容可能含敏感信息，数据库不加密。请只在可信网络使用。

## 路由配置

在 **Settings → Reverse Proxy** 中自定义路由名（如 `my-route`）和上游地址（如 `https://api.example.com/base`）。

客户端 Base URL：`http://127.0.0.1:9090/proxy/my-route`。`/proxy` 前缀可在 Settings 中修改。

路由名决定上游，剩余路径和查询参数追加到上游地址：

```text
/proxy/my-route/v1/chat/completions?x=1
→ https://api.example.com/base/v1/chat/completions?x=1
```

客户端不自动追加 `/v1` 时，才在 Base URL 中加上。
