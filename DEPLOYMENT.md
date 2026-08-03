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
  │  oracle  │────────▶│   mint   │  ML-DSA-65 + ML-KEM-768 + SHA3-256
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

The mint node signs every ledger block with an **ML-DSA-65 (Dilithium3)** key
generated on first boot and persisted to `KEY_PATH` (created `0600`, before the
secret is written to it). Each block also embeds the full public key that signed
it, so verification uses the key recorded in the block rather than whatever key
the node currently holds — a rotation no longer invalidates history. Persisting
the keypair (a named volume in Compose, a PVC in Kubernetes) is still what keeps
the node's *identity* stable. Back up the volume to back up the identity.

The ledger is written through a temp file and renamed, so a crash mid-write
cannot leave a truncated `ledger.json` that fails to parse and silently resets
the chain to empty.

## Standalone / degraded modes

The web app is intentionally resilient and never hard-depends on the backends:
- No `MINT_SERVICE_URL` (or unreachable) → uses the **classical fallback**
  (ephemeral X25519 + SHA3-256 KDF + AES-256-GCM, Ed25519 signatures). This is
  a real, independently verifiable cryptosystem with the same framing and
  domain separation as the Rust service — it is simply not post-quantum, and
  every receipt is labelled `ts-fallback` so the two can never be confused.
- No `ORACLE_SERVICE_URL` (or unreachable) → uses a deterministic oracle stub.
  Stub results carry `live: false` and are shown as "offline stub" in the UI.

`GET /api/health` reports which mode each dependency is in.

## Admin access

Every privileged route (market approval, closing trading, oracle verify/confirm,
manual resolution, `/api/admin/stats`) goes through `lib/auth.ts`:

- `ADMIN_API_KEY` set → callers must present it as `x-predixion-admin-key`.
- Not set, `NODE_ENV != production` → the demo identity switcher works, and the
  actor id in the request body is trusted. Development only.
- Not set, `NODE_ENV=production` → admin routes **fail closed** with 503.

The compose and Kubernetes manifests wire `ADMIN_API_KEY` through; set a real
value before exposing the app.

## Configuration reference

See `.env.example`. Key variables:

| Variable | Service | Purpose |
| --- | --- | --- |
| `MINT_SERVICE_URL` | web, oracle | Where to reach the Rust mint service |
| `ORACLE_SERVICE_URL` | web | Where to reach the Python oracle |
| `PREDIXION_SIGNING_SECRET` | web | Seed for the classical fallback identity (Ed25519 + X25519) |
| `ADMIN_API_KEY` | web | Gates all admin actions; required in production |
| `LEDGER_PATH` / `KEY_PATH` | mint | Persistent ledger + identity paths |
| `APPLE_SPORTS_API_URL` / `FIFA_API_URL` (+ keys) | oracle | Live data sources |
| `WEB_PORT` / `MINT_PORT` / `ORACLE_PORT` | compose | Host port mappings |
