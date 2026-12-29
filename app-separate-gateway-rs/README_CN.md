# llm-better-view-gateway

[English](README.md)

## 简介

独立的 HTTP(S) 反向代理和 LLM 流量查看器，支持 OpenAI Chat/Responses、Claude、Gemini ，支持流式传输、历史记录持久化和会话分组。

## 路由配置

打开 <http://127.0.0.1:9090>，在 **Settings → Reverse Proxy** 中添加上游地址和路由名称，再修改客户端的 API Base URL。

| 路由 | 上游 | 客户端 Base URL |
| --- | --- | --- |
| openai | `https://api.openai.com` | `http://127.0.0.1:9090/proxy/openai/v1` |
| claude | `https://api.anthropic.com` | `http://127.0.0.1:9090/proxy/claude` |
| gemini | `https://generativelanguage.googleapis.com` | `http://127.0.0.1:9090/proxy/gemini` |
| openrouter | `https://openrouter.ai/api` | `http://127.0.0.1:9090/proxy/openrouter/v1` |
| newapi | New API 实例地址 | `http://127.0.0.1:9090/proxy/newapi/v1` |

客户端若自行追加 `/v1`（如 Claude Code），或使用 Gemini 原生接口，去掉末尾的 `/v1`。

## 安装与启动

**CLI**（Linux x64/ARM64、macOS ARM64）

```sh
curl -fsSL https://github.com/ctxinf/mitmproxy-llm-better-view/releases/download/llm-better-view-gateway-v0.2.2/install.sh | bash
~/.local/bin/llm-better-view-gateway
```

Windows x64：[下载 ZIP](https://github.com/ctxinf/mitmproxy-llm-better-view/releases/tag/llm-better-view-gateway-v0.2.2)。

**Docker**

[compose.yml](compose.yml)：

```yaml
services:
  gateway:
    image: ghcr.io/ctxinf/llm-better-view-gateway:latest
    ports:
      - "127.0.0.1:9090:9090"
    volumes:
      - gateway-data:/data
    restart: unless-stopped

volumes:
  gateway-data:
```

```sh
docker compose up -d
```

打开 <http://127.0.0.1:9090> 设置管理员密码，在 **Settings** 修改路由、登录和捕获上限。CLI 可设置 `--db`、`--listen`、`--port`；首次启动可用 `--no-auth` 或环境变量 `LLMV_ADMIN_PASSWORD`。TLS 参数见 `--help`。

捕获内容可能含敏感信息，数据库不加密。请只在可信网络使用。
