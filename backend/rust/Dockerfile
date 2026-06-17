FROM rust:1.79-slim AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=builder /app/target/release/predixion-mint /usr/local/bin/predixion-mint
ENV PORT=8080
ENV LEDGER_PATH=/data/ledger.json
VOLUME ["/data"]
EXPOSE 8080
CMD ["predixion-mint"]
