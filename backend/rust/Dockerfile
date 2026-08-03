# --- Build stage ---
# `pqcrypto-*` compiles the NIST reference C implementations of Kyber and
# Dilithium via the `cc` crate, so the builder needs a C toolchain. The slim
# Rust image ships without one and the build fails at link time without this.
FROM rust:1-slim-bookworm AS builder
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential clang \
    && rm -rf /var/lib/apt/lists/*
# Copy the lockfile too, so the image builds the same dependency versions that
# were tested rather than re-resolving to whatever is newest.
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

# --- Runtime stage ---
FROM debian:bookworm-slim
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /data predixion \
    && mkdir -p /data \
    && chown predixion:predixion /data
COPY --from=builder /app/target/release/predixion-mint /usr/local/bin/predixion-mint
ENV PORT=8080
ENV LEDGER_PATH=/data/ledger.json
ENV KEY_PATH=/data/node-keys.json
VOLUME ["/data"]
EXPOSE 8080
# The node's Dilithium/Kyber private keys live in /data; don't run the service
# that owns them as root.
USER predixion
CMD ["predixion-mint"]
