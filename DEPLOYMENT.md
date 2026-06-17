# Deploying Predixion

Predixion ships as **three decoupled microservices** that can be deployed,
scaled, and replaced independently. The post-quantum cryptography is isolated in
its own service so any app can adopt strong, future-proof encryption without
re-implementing it — the goal is to make production-grade PQ crypto a drop-in
building block.

| Service | Image | Port | State | Scales |
| --- | --- | --- | --- | --- |
| `web` | `predixion/web` | 3000 | stateless | horizontally |
| `mint` | `predixion/mint` | 8080 | **stateful** (keys + ledger) | single writer |
| `oracle` | `predixion/oracle` | 8000 | stateless | horizontally |

Only `web` is exposed publicly. `mint` and `oracle` stay on the private network.

```
            ┌────────────┐
  client ──▶│    web     │  Next.js UI + API (public)
            └─────┬──────┘
        ┌─────────┴──────────┐
        ▼                    ▼
  ┌──────────┐         ┌──────────┐
  │  oracle  │────────▶│   mint   │  Dilithium3 + Kyber768 + SHA3-256
  │ (python) │  mint   │  (rust)  │  persistent identity + ledger
  └──────────┘         └────┬─────┘
                            ▼
                      persistent volume
                   (node-keys.json, ledger.json)
```

## 1. Docker Compose (single host)

```bash
cp .env.example .env          # then edit secrets/ports
make up                       # build + start everything
make health                   # check all three services
make verify-chain             # verify ledger integrity
make logs                     # tail logs
make down                     # stop (keep data)   |  make nuke = wipe data
```

The web app comes up at `http://localhost:3000`. Compose waits for `mint` and
`oracle` to pass their health checks before starting `web` (`depends_on:
condition: service_healthy`).

### Hot-reload development

```bash
make dev   # docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

`web` runs `next dev` with the source bind-mounted, so UI edits apply instantly.
`mint` and `oracle` still run from their built images.

## 2. Kubernetes (cluster)

```bash
make k8s-images     # build predixion/{web,mint,oracle}:latest locally
# (push to your registry if the cluster is remote, and update image: refs)
make k8s-deploy     # kubectl apply -k deploy/k8s
make k8s-status     # pods / services / ingress
```

Highlights of `deploy/k8s/`:
- **`mint`** is a `StatefulSet` with a `volumeClaimTemplate` so its Dilithium /
  Kyber identity and the hash-chained ledger persist across rescheduling.
- **`web`** and **`oracle`** are `Deployment`s (2 replicas, scale freely).
- Config is split into a `ConfigMap` (URLs) and a `Secret` (signing secret +
  optional data-source API keys).
- Health is wired to readiness/liveness probes (`/health`, `/api/health`).
- Only `web` is published via the `Ingress`; backends are `ClusterIP`.

For real clusters: push images to a registry, set the ingress `host`/TLS, and
create `predixion-secrets` via `kubectl create secret` or an external secrets
manager instead of committing values.

## Why the mint service is stateful

The mint node signs every ledger block with a **Dilithium3** key generated on
first boot and persisted to `KEY_PATH`. If that key were regenerated on restart,
all previously-signed blocks would fail verification. Persisting the keypair (a
named volume in Compose, a PVC in Kubernetes) keeps the entire chain verifiable
forever. Back up the volume to back up the identity.

## Standalone / degraded modes

The web app is intentionally resilient and never hard-depends on the backends:
- No `MINT_SERVICE_URL` (or unreachable) → uses a clearly-labelled **simulated**
  PQ signer (HMAC-SHA3) so the app stays fully functional.
- No `ORACLE_SERVICE_URL` (or unreachable) → uses a deterministic oracle stub.

`GET /api/health` reports which mode each dependency is in.

## Configuration reference

See `.env.example`. Key variables:

| Variable | Service | Purpose |
| --- | --- | --- |
| `MINT_SERVICE_URL` | web, oracle | Where to reach the Rust mint service |
| `ORACLE_SERVICE_URL` | web | Where to reach the Python oracle |
| `PREDIXION_SIGNING_SECRET` | web | Seed for the simulated fallback signer |
| `LEDGER_PATH` / `KEY_PATH` | mint | Persistent ledger + identity paths |
| `APPLE_SPORTS_API_URL` / `FIFA_API_URL` (+ keys) | oracle | Live data sources |
| `WEB_PORT` / `MINT_PORT` / `ORACLE_PORT` | compose | Host port mappings |
