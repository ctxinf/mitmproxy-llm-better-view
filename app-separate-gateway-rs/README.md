# llm-better-view-gateway

[简体中文](https://github.com/ctxinf/mitmproxy-llm-better-view/blob/main/app-separate-gateway-rs/README_CN.md)

## Overview

Standalone HTTP(S) reverse proxy and LLM traffic viewer. Supports OpenAI Chat/Responses, Claude and Gemini, with streaming, persistent history and conversation grouping.

## Routes

Open <http://127.0.0.1:9090>, go to **Settings → Reverse Proxy**, and add an upstream and a route name. Use these client base URLs:

| Route | Upstream | Client base URL |
| --- | --- | --- |
| openai | `https://api.openai.com` | `http://127.0.0.1:9090/proxy/openai/v1` |
| claude | `https://api.anthropic.com` | `http://127.0.0.1:9090/proxy/claude` |
| gemini | `https://generativelanguage.googleapis.com` | `http://127.0.0.1:9090/proxy/gemini` |
| openrouter | `https://openrouter.ai/api` | `http://127.0.0.1:9090/proxy/openrouter/v1` |
| newapi | Your New API instance URL | `http://127.0.0.1:9090/proxy/newapi/v1` |

Omit the trailing `/v1` for clients that append it themselves (e.g. Claude Code), or for native Gemini endpoints.

## Install & Run

**CLI** (Linux x64/ARM64, macOS ARM64)

```sh
curl -fsSL https://github.com/ctxinf/mitmproxy-llm-better-view/releases/download/llm-better-view-gateway-v0.2.2/install.sh | bash
~/.local/bin/llm-better-view-gateway
```

Windows x64: download the ZIP from [Releases](https://github.com/ctxinf/mitmproxy-llm-better-view/releases/tag/llm-better-view-gateway-v0.2.2).

**Docker**

[compose.yml](https://github.com/ctxinf/mitmproxy-llm-better-view/blob/main/app-separate-gateway-rs/compose.yml):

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

Open <http://127.0.0.1:9090> and set the admin password. Change routes, authentication and capture limits in **Settings**. CLI options: `--db`, `--listen`, `--port`, `--no-auth` (first run), or `LLMV_ADMIN_PASSWORD` for initial setup. See `--help` for TLS options.

Captured bodies may contain sensitive data; the database is not encrypted. Keep the service on a trusted network.
