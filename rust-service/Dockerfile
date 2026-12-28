# Build context is the repository root to share existing protocol adapters.
FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY rust-service/web/package*.json ./rust-service/web/
RUN cd rust-service/web && npm ci --no-audit --no-fund
COPY src ./src
COPY rust-service/web ./rust-service/web
RUN cd rust-service/web && npm run build

FROM rust:bookworm AS build
WORKDIR /build
COPY rust-service/Cargo.toml rust-service/Cargo.lock rust-service/build.rs ./rust-service/
COPY rust-service/src ./rust-service/src
COPY --from=web /build/rust-service/web/dist ./rust-service/web/dist
RUN cd rust-service && cargo build --locked --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 llmv && useradd --uid 10001 --gid 10001 --home-dir /data llmv \
    && mkdir -p /data && chown 10001:10001 /data
COPY --from=build /build/rust-service/target/release/llm-better-view /usr/local/bin/llm-better-view
COPY LICENSE /usr/share/doc/llm-better-view/LICENSE
USER 10001:10001
WORKDIR /data
VOLUME ["/data"]
EXPOSE 9090
ENTRYPOINT ["llm-better-view"]
CMD ["--listen","0.0.0.0","--port","9090","--db","/data/flows.sqlite"]
