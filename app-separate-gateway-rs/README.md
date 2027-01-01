# llm-better-view-gateway

[简体中文](https://github.com/ctxinf/mitmproxy-llm-better-view/blob/main/app-separate-gateway-rs/README_CN.md)

## Overview

Standalone HTTP(S) reverse proxy and LLM traffic viewer. Supports OpenAI Chat/Responses, Claude and Gemini, with streaming, persistent history and conversation grouping.

## Install & Run

**CLI** (Linux x64/ARM64, macOS ARM64)

```sh
curl -fsSL https://github.com/ctxinf/mitmproxy-llm-better-view/releases/download/llm-better-view-gateway-v0.6.0/install.sh | bash
~/.local/bin/llm-better-view-gateway
```

Windows x64: download the ZIP from [Releases](https://github.com/ctxinf/mitmproxy-llm-better-view/releases/tag/llm-better-view-gateway-v0.6.0).

**Docker**

[compose.yml](https://github.com/ctxinf/mitmproxy-llm-better-view/blob/main/app-separate-gateway-rs/compose.yml):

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

Upgrading? Keep the same Compose project and existing volume name (use `gateway-data` in both places if that was your old name). Stop and remove the old `gateway` service first.

Open <http://127.0.0.1:9090> and set the admin password. Change routes, authentication and capture limits in **Settings**. CLI options: `--db`, `--listen`, `--port`, `--no-auth` (first run), or `LLMV_ADMIN_PASSWORD` for initial setup. See `--help` for TLS options. Use `--base-path /gateway` to mount the UI and API under `/gateway/` (default: `/`); client routes begin with `/gateway/proxy/` when using the default route prefix.

Default DB: `llm-better-view-gateway-flows.sqlite` in the user's data directory (Linux: `~/.local/share/llm-better-view-gateway/`; Docker: `/data/.local/share/llm-better-view-gateway/`). Existing databases are reused.

Capture is asynchronous and bounded. Under storage pressure, captures may be truncated or skipped; exceeding the shared request memory budget returns HTTP 503. See **Settings → Database → Capture performance** and `--help` for memory limits. For high-volume capture of multi-MiB requests, consider `LLMV_CAPTURE_QUEUE_MIB=256`.

Captured bodies may contain sensitive data; the database is not encrypted. Keep the service on a trusted network.

## Routes

In **Settings → Reverse Proxy**, choose a route name (e.g. `my-route`) and an upstream (e.g. `https://api.example.com/base`).

Client base URL: `http://127.0.0.1:9090/proxy/my-route`. The `/proxy` prefix can be changed in Settings.

The route name selects the upstream. The remaining path and query are appended to the upstream URL:

```text
/proxy/my-route/v1/chat/completions?x=1
→ https://api.example.com/base/v1/chat/completions?x=1
```

Add `/v1` to the client base URL only if the client does not append it.
