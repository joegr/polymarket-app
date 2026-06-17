FROM rust:1.79-slim AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/predixion-mint /usr/local/bin/predixion-mint
ENV PORT=8080
ENV LEDGER_PATH=/data/ledger.json
ENV KEY_PATH=/data/node-keys.json
VOLUME ["/data"]
EXPOSE 8080
CMD ["predixion-mint"]
