# Build context is the repository root to share existing protocol adapters.
# Local builds compile from source; release CI supplies the exact native binary it tested.
ARG GATEWAY_BINARY_STAGE=build
FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY app-separate-gateway-rs/web/package*.json ./app-separate-gateway-rs/web/
RUN cd app-separate-gateway-rs/web && npm ci --no-audit --no-fund
COPY src ./src
COPY app-separate-gateway-rs/web ./app-separate-gateway-rs/web
RUN cd app-separate-gateway-rs/web && npm run build

FROM rust:bookworm AS build
WORKDIR /build
COPY app-separate-gateway-rs/Cargo.toml app-separate-gateway-rs/Cargo.lock app-separate-gateway-rs/build.rs ./app-separate-gateway-rs/
COPY app-separate-gateway-rs/src ./app-separate-gateway-rs/src
COPY --from=web /build/app-separate-gateway-rs/web/dist ./app-separate-gateway-rs/web/dist
RUN cd app-separate-gateway-rs && cargo build --locked --release && cp target/release/llm-better-view-gateway /llm-better-view-gateway

FROM scratch AS prebuilt
COPY gateway-dist/llm-better-view-gateway /llm-better-view-gateway

FROM ${GATEWAY_BINARY_STAGE} AS binary

# Same glibc baseline as the native Linux release runners.
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 llmv && useradd --uid 10001 --gid 10001 --home-dir /data llmv \
    && mkdir -p /data && chown 10001:10001 /data
COPY --from=binary /llm-better-view-gateway /usr/local/bin/llm-better-view-gateway
COPY LICENSE /usr/share/doc/llm-better-view-gateway/LICENSE
# Use the normal per-user data-directory selection. Preserve an existing old volume.
ENV HOME=/data \
    XDG_DATA_HOME=/data/.local/share \
    LLMV_LEGACY_DB_PATH=/data/flows.sqlite
USER 10001:10001
WORKDIR /data
VOLUME ["/data"]
EXPOSE 9090
ENTRYPOINT ["llm-better-view-gateway"]
CMD ["--listen","0.0.0.0","--port","9090"]
