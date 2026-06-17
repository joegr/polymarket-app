# Predixion Backend — Post-Quantum Minting + Oracle Verification

Two cooperating services power result settlement for Predixion markets:

| Service | Language | Port | Role |
| --- | --- | --- | --- |
| `mint` | **Rust** (`backend/rust`) | 8080 | Hashes (SHA3-256), encrypts (Kyber768 + AES-256-GCM), and signs (Dilithium3) every minted result, appending it to an append-only hash-chained ledger. |
| `oracle` | **Python** (`backend/python`) | 8000 | Verifies deterministic outcomes against Apple Sports / FIFA and coordinates minting by calling the Rust service. |

## Run everything (Docker)

```bash
docker compose up --build
# mint:   http://localhost:8080/health
# oracle: http://localhost:8000/health
```

Then point the Next.js app at them:

```bash
# in the repo root .env.local
MINT_SERVICE_URL=http://localhost:8080
ORACLE_SERVICE_URL=http://localhost:8000
```

## Run the Rust service directly

```bash
cd backend/rust
cargo run            # PORT=8080 by default
```

Endpoints:
- `GET  /health`  — scheme info + block count
- `GET  /pubkey`  — Dilithium public key (base64) + SHA3 fingerprint
- `POST /mint`    — `{ marketId, outcome, resolutionMode, payload, mintedBy }` → signed block
- `GET  /chain`   — full ledger
- `GET  /verify`  — re-verify hash linkage + every signature

## Run the Python service directly

```bash
cd backend/python
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
MINT_SERVICE_URL=http://localhost:8080 uvicorn app.main:app --port 8000
```

Endpoints:
- `GET  /health`
- `GET  /oracle/sources`
- `POST /oracle/verify`          — `{ provider, query, endpoint?, expected? }` → outcome
- `POST /oracle/verify-and-mint` — verify + mint in one call
- `POST /mint`, `GET /chain`, `GET /verify` — proxied to the Rust service

## Cryptography

- **Hashing:** SHA3-256 over the canonical result payload and over each block header.
- **Signatures:** Dilithium3 (ML-DSA) detached signatures over each block hash.
- **Encryption:** Kyber768 (ML-KEM) encapsulation → AES-256-GCM AEAD of the result payload.

## Live sports data

Set `APPLE_SPORTS_API_URL` / `FIFA_API_URL` (plus optional API keys) to use real
endpoints. Without them, the oracle returns a clearly-flagged deterministic stub
so the platform remains functional offline.
