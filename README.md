# Predixion — Prediction Market Betting App

A Polymarket-style prediction market with **dynamic event submission**, **Square checkout
(mocked sandbox)**, **fees on top**, and **probabilistic dashboards** for both participants and
backend operators. Pricing is driven by an **LMSR automated market maker**, results are settled by
**quadratic voting** or a **deterministic oracle**, and every settlement is signed onto a
hash-chained ledger.

## Features

- **LMSR market maker** (`lib/lmsr.ts`) — live, always-liquid YES/NO probabilities that move with
  every trade. Numerically stable cost/price functions + binary-search share sizing.
- **Arbitrary event types + two resolution modes** — every market carries a free-form `eventType`
  and resolves one of two ways:
  - **Quadratic supermajority vote** (`lib/voting-service.ts`) — holders vote the true outcome
    with power equal to the **square root of their shares**. When one outcome commands a **60%
    supermajority of all enfranchised voting power** (`CONFIG.supermajority`), the result is
    automatically **minted** and payouts distributed. See [Why quadratic](#why-quadratic-voting).
  - **Deterministic oracle** (`lib/oracle-service.ts`) — no voting. The outcome is a concrete fact
    verified against **Apple Sports / FIFA** and **confirmed by admin input**, then minted.
- **Post-quantum minting + blockchain ledger** — when a result is finalized it is hashed
  (SHA3-256), encrypted (ML-KEM-768 + AES-256-GCM), and signed (ML-DSA-65), then appended to an
  append-only hash-chained ledger viewable at `/chain`. The authoritative crypto runs in the Rust
  backend (`backend/rust`); the app keeps a **classical fallback** (`lib/crypto-chain.ts`) so it
  stays functional and deployable standalone. See [Cryptography](#cryptography).
- **Rust + Python backend** (`backend/`) — Rust service does PQ crypto + the ledger; Python service
  (FastAPI) does Apple Sports / FIFA oracle verification and coordinates minting. See `backend/README.md`.
- **Dynamic event submission** (`/create`) — anyone proposes a market (vote- or oracle-resolved);
  it enters a `pending` queue and goes live after admin approval.
- **Square checkout** (`components/SquareCheckout.tsx`, `lib/square.ts`) — mocked Web Payments SDK
  tokenization + server `CreatePayment` flow. Drop-in path to the real SDK is documented in code.
- **Fees on top** (`lib/store.ts` `CONFIG`) — 2% trading fee added on top of LMSR cost, plus a 1%
  winnings fee at resolution. Square processing fee modeled separately.
- **Participant dashboard** (`/dashboard`) — balance, portfolio value, unrealized and realized P&L,
  allocation pie, fees paid, settled positions, and full trade history.
- **Operator backend** (`/admin`) — platform volume, revenue, net AMM exposure (risk), cumulative
  revenue/volume chart, volume by category, vote standings, and the full market book. Admin-only,
  enforced server-side.

## Why quadratic voting

Voting markets are settled by their own holders, which raises the obvious question of what stops
the largest holder from simply deciding the answer. Under linear share weighting, nothing does: a
holder with 60% of the shares single-handedly meets a 60% supermajority, and the cheapest way to
fix a market's outcome is to buy it.

Predixion weights each holder by `sqrt(shares)`. The cost of influence then grows as its *square* —
ten times the voice costs a hundred times the stake — so a manipulator must outspend the rest of
the book by a widening margin while small holders keep a meaningful voice. The market page reports
the Gini concentration of voting power so the effect is visible rather than asserted.

Two supporting rules make the vote mean something:

1. **The electorate is frozen before it decides.** Voting only opens once trading closes, so nobody
   can buy in, vote, mint, and collect in the same breath.
2. **Ballots carry no stored weight.** Power is recomputed from the holder's live position at tally
   time, so a ballot cast early cannot keep weight the holder no longer has.

The threshold is measured against *total* enfranchised power, so abstaining raises the bar rather
than lowering it. If a market never reaches a supermajority within `CONFIG.votingWindowMs`, an
admin settles it manually — and the receipt records the standing tally that was overridden.

Set `CONFIG.votingScheme = "linear"` (or `market.votingScheme`) to compare the two regimes;
`tests/voting.test.ts` demonstrates the same whale settling a market alone under linear weighting
and failing to under quadratic.

## Cryptography

| Layer | Rust mint service | Standalone web fallback |
| --- | --- | --- |
| KEM | ML-KEM-768 (Kyber768) | ephemeral X25519 |
| KDF | SHA3-256 over a length-prefixed transcript | *same* |
| AEAD | AES-256-GCM, AAD = block header | *same* |
| Signature | ML-DSA-65 (Dilithium3) | Ed25519 |
| Hash | SHA3-256 | *same* |

Only the KEM and signature primitives differ. The framing, key schedule, domain-separation tags,
and what is committed to are identical, so the fallback is a real verifiable cryptosystem — it is
simply *classical*, not post-quantum, and every receipt says so (`backend: "ts-fallback"`).

Three properties are enforced in both implementations:

- **The block hash covers the whole header** — including the ciphertext, the schemes, the signing
  key, and who minted it. Nothing a verifier is asked to trust sits outside the signature.
- **Preimages are length-prefixed and domain-separated**, so no two distinct field lists can
  collide and no hash input can be replayed in another context.
- **The AEAD is bound to the block header**, so a ciphertext lifted onto another block derives a
  different key and will not open.

`GET /api/chain` reports how many blocks were re-derived and signature-checked in-process; PQ
blocks minted by the Rust service are verified there (`make verify-chain`).

## Run locally

**App only** (uses the classical PQ fallback + stub oracle):

```bash
npm install
npm run dev
# open http://localhost:3000
```

**Full decoupled stack** (web + Rust PQ mint + Python oracle) via Docker:

```bash
cp .env.example .env
make up          # build + start all three services
make health      # check web / mint / oracle
make down        # stop (make nuke to also wipe the ledger volume)
```

`make dev` runs the same stack with a hot-reloading web container. For
Kubernetes and the full architecture, see **[DEPLOYMENT.md](./DEPLOYMENT.md)**
and **[backend/README.md](./backend/README.md)**.

## Tests

```bash
make test
```

Runs the web suite (`npm run verify` — typecheck, lint, 50 tests over LMSR, quadratic voting,
settlement, and the crypto chain), the Rust suite (`cargo test` — envelope round-trips, tamper
detection, chain verification), and the Python oracle suite.

## Try the full flow

1. **Markets** (`/`) — browse seeded markets, click one.
2. Set an amount, pick YES/NO, review the **live quote** (shares, fee, payout, new probability).
3. **Buy with Square** → mock checkout modal → payment → odds update instantly.
4. **My Dashboard** — see your position, P&L, and trade history.
5. Switch identity (top-right) to **Platform Admin** to open `/admin`, approve pending markets,
   close trading, resolve outcomes, and view revenue/risk analytics.
6. Once trading is closed, holders vote on `/market/[id]`; a 60% quadratic supermajority mints the
   result to `/chain` and pays out.

> Use the identity switcher in the header to move between participant and admin views.

## Going to production

- **Auth:** the identity switcher is a demo affordance. `lib/auth.ts` is the single seam every
  privileged route goes through — replace `resolveActor` with a real session/OIDC lookup. Admin
  actions require `ADMIN_API_KEY`, and with `NODE_ENV=production` and no key set they **fail
  closed** rather than trusting a client-supplied actor id.
- **Payments:** replace `lib/square.ts` `createPayment` with the real Square `paymentsApi.createPayment`
  call and load the Web Payments SDK on the client for real tokenization. Add credentials via env vars
  (`SQUARE_ACCESS_TOKEN`, `SQUARE_APP_ID`, `SQUARE_LOCATION_ID`) — never hard-code them.
- **Persistence:** the in-memory store in `lib/store.ts` should be swapped for a real database
  (e.g. Postgres + Prisma). State resets on serverless cold starts, and the settlement path relies
  on single-process ordering — a multi-instance deployment needs the settlement guard in
  `lib/mint-service.ts` backed by a database transaction or lock.
- **Post-quantum crypto:** run the Rust mint service and set `MINT_SERVICE_URL`. Without it the app
  falls back to classical primitives, which is honest but not the property advertised.

## Tech

Next.js 14 (App Router) · React 18 · TypeScript · TailwindCSS · Recharts · Lucide ·
Rust (axum, pqcrypto) · Python (FastAPI).
