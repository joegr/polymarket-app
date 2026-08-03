# Predixion Backend — Post-Quantum Minting + Oracle Verification

Two cooperating services power result settlement for Predixion markets:

| Service | Language | Port | Role |
| --- | --- | --- | --- |
| `mint` | **Rust** (`backend/rust`) | 8080 | Hashes (SHA3-256), encrypts (ML-KEM-768 + AES-256-GCM), and signs (ML-DSA-65) every minted result, appending it to an append-only hash-chained ledger. |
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
- `GET  /pubkey`  — ML-DSA public key (base64) + SHA3 fingerprint
- `POST /mint`    — `{ marketId, outcome, resolutionMode, payload, mintedBy }` → signed block
                    (`outcome` must be `YES`/`NO`, `resolutionMode` `voting`/`oracle`)
- `GET  /chain`   — full ledger
- `GET  /verify`  — re-verify index sequence, hash linkage, the header
                    commitment, and every signature against the key in its block

```bash
cd backend/rust && cargo test    # envelope round-trips, tamper detection, chain verification
```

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
- `POST /oracle/verify-and-mint` — verify + mint in one call; requires `marketId`
                                   in addition to the query fields
- `POST /mint`, `GET /chain`, `GET /verify` — proxied to the Rust service

## Cryptography

- **Hashing:** SHA3-256 over the canonical result payload, and over a
  length-prefixed, domain-separated encoding of the **full block header** —
  including the ciphertext, both scheme labels, the signing key, and the minter.
  Anything a verifier is asked to trust is inside the hash that gets signed.
- **Signatures:** ML-DSA-65 (Dilithium3) detached signatures over
  `"predixion.sig.v1" ‖ blockHash`. Each block embeds the full public key that
  signed it, so history survives a key rotation.
- **Encryption:** ML-KEM-768 (Kyber768) encapsulation → SHA3-256 key schedule
  over the KEM transcript and the block header → AES-256-GCM, with the block
  header as associated data. A ciphertext lifted onto a different block derives
  a different key and will not open.
- **Envelope:** `0x02 ‖ u16be(kem_ct_len) ‖ kem_ct ‖ nonce(12) ‖ aead_ct‖tag`,
  base64.

`lib/crypto-chain.ts` in the web app implements the same construction with
classical primitives (X25519 + Ed25519) for standalone deployments. Same
framing, same key schedule, same domain-separation tags; different KEM and
signature primitives, and labelled as such on every receipt.

## Building

`pqcrypto-*` compiles the NIST reference C implementations, so the Rust build
needs a C toolchain (`build-essential` + `clang`). The provided Dockerfile
installs it; a bare `rust:*-slim` image will fail to link without it.

## Live sports data

Set `APPLE_SPORTS_API_URL` / `FIFA_API_URL` (plus optional API keys) to use real
endpoints. Without them, the oracle returns a clearly-flagged deterministic stub
so the platform remains functional offline.
