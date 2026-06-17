# Predixion — Prediction Market Betting App

A Polymarket-style prediction market with **dynamic event submission**, **Square checkout
(mocked sandbox)**, **fees on top**, and **probabilistic dashboards** for both participants and
backend operators. Pricing is driven by an **LMSR automated market maker**.

## Features

- **LMSR market maker** (`lib/lmsr.ts`) — live, always-liquid YES/NO probabilities that move with
  every trade. Numerically stable cost/price functions + binary-search share sizing.
- **Arbitrary event types + two resolution modes** — every market carries a free-form `eventType`
  and resolves one of two ways:
  - **Supermajority vote** (`lib/voting-service.ts`) — holders vote the true outcome with voting
    power equal to their shares. When one outcome commands a **60% supermajority of all enfranchised
    shares** (`CONFIG.supermajority`), the result is automatically **minted** and payouts distributed.
  - **Deterministic oracle** (`lib/oracle-service.ts`) — no voting. The outcome is a concrete fact
    verified against **Apple Sports / FIFA** and **confirmed by admin input**, then minted.
- **Post-quantum minting + blockchain ledger** — when a result is finalized it is hashed
  (SHA3-256), encrypted (Kyber768 + AES-GCM), and signed (Dilithium3), then appended to an
  append-only hash-chained ledger viewable at `/chain`. The authoritative crypto runs in the Rust
  backend (`backend/rust`); the app keeps a clearly-labelled **simulated** fallback
  (`lib/crypto-chain.ts`) so it stays functional and deployable standalone.
- **Rust + Python backend** (`backend/`) — Rust service does PQ crypto + the ledger; Python service
  (FastAPI) does Apple Sports / FIFA oracle verification and coordinates minting. See `backend/README.md`.
- **Dynamic event submission** (`/create`) — anyone proposes a market (vote- or oracle-resolved);
  it enters a `pending` queue and goes live after admin approval.
- **Square checkout** (`components/SquareCheckout.tsx`, `lib/square.ts`) — mocked Web Payments SDK
  tokenization + server `CreatePayment` flow. Drop-in path to the real SDK is documented in code.
- **Fees on top** (`lib/store.ts` `CONFIG`) — 2% trading fee added on top of LMSR cost, plus a 1%
  winnings fee at resolution. Square processing fee modeled separately.
- **Participant dashboard** (`/dashboard`) — balance, portfolio value, unrealized P&L, allocation
  pie, fees paid, and full trade history.
- **Operator backend** (`/admin`) — platform volume, revenue, net AMM exposure (risk), cumulative
  revenue/volume chart, volume by category, and the full market book. Admin-only.

## Run locally

**App only** (uses the simulated PQ + stub oracle fallbacks):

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

## Try the full flow

1. **Markets** (`/`) — browse seeded markets, click one.
2. Set an amount, pick YES/NO, review the **live quote** (shares, fee, payout, new probability).
3. **Buy with Square** → mock checkout modal → payment → odds update instantly.
4. **My Dashboard** — see your position, P&L, and trade history.
5. Switch identity (top-right) to **Platform Admin** to open `/admin`, approve pending markets,
   resolve outcomes, and view revenue/risk analytics.

> Use the identity switcher in the header to move between participant and admin views.

## Going to production

- **Payments:** replace `lib/square.ts` `createPayment` with the real Square `paymentsApi.createPayment`
  call and load the Web Payments SDK on the client for real tokenization. Add credentials via env vars
  (`SQUARE_ACCESS_TOKEN`, `SQUARE_APP_ID`, `SQUARE_LOCATION_ID`) — never hard-code them.
- **Persistence:** the in-memory store in `lib/store.ts` should be swapped for a real database
  (e.g. Postgres + Prisma). State resets on serverless cold starts.
- **Auth:** add real authentication; the identity switcher is a demo affordance.

## Tech

Next.js 14 (App Router) · React 18 · TypeScript · TailwindCSS · Recharts · Lucide.
