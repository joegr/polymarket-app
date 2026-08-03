import crypto from "node:crypto";
import {
  Market,
  MintReceipt,
  OracleConfig,
  Position,
  PublicUser,
  ResolutionMode,
  Trade,
  User,
  Vote,
  VotingScheme,
} from "./types";
import { liquiditySubsidy, priceYes } from "./lmsr";

// ---------------------------------------------------------------------------
// Platform configuration
// ---------------------------------------------------------------------------
export const CONFIG = {
  // Trading fee charged on top of the LMSR cost (fees "on top").
  tradingFeeRate: 0.02, // 2%
  // Fee applied to net winnings at resolution.
  winningsFeeRate: 0.01, // 1%
  // Square mock processing fee (informational, absorbed by platform).
  squareFeeRate: 0.029,
  squareFeeFlat: 0.3,
  // Default LMSR liquidity parameter for new markets, and the range a market
  // creator may choose from. An unbounded `b` is an unbounded subsidy, i.e. an
  // unbounded platform loss, so it is clamped at creation time.
  defaultB: 120,
  minB: 20,
  maxB: 5_000,
  // Largest single trade accepted. Guards against a fat-fingered or hostile
  // budget dragging the market maker far off its liquidity assumptions.
  maxTradeBudget: 25_000,
  // --- Resolution by vote -------------------------------------------------
  // How holder shares translate into voting power. Quadratic by default: a
  // holder's voice is sqrt(shares), so influence costs quadratically more than
  // it returns and no single whale can ratify a result alone.
  votingScheme: "quadratic" as VotingScheme,
  // Share of TOTAL enfranchised voting power one outcome must command.
  supermajority: 0.6, // 60%
  // Minimum share of voting power that must actually vote before any result
  // can mint. Without it, a supermajority of a near-empty electorate settles
  // the market. (Note: with a 60% threshold measured against total power,
  // turnout is necessarily >= 60% anyway; the explicit quorum keeps the rule
  // stated rather than implied, and stays correct if the threshold is lowered.)
  quorum: 0.6,
  // How long after trading closes holders have to vote before an admin may
  // step in and settle the market manually.
  votingWindowMs: 3 * 86_400_000, // 3 days
  // --- Housekeeping -------------------------------------------------------
  // Cap on retained price points per market. `history` is appended to on every
  // trade and is serialized to the client on every market fetch.
  maxHistoryPoints: 500,
};

// ---------------------------------------------------------------------------
// In-memory store (persists across hot reloads via globalThis).
// NOTE: For a production system swap this for a real DB (Postgres/Prisma).
// On serverless platforms in-memory state resets between cold starts.
// ---------------------------------------------------------------------------
interface DB {
  users: User[];
  markets: Market[];
  positions: Position[];
  trades: Trade[];
  votes: Vote[];
  chain: MintReceipt[]; // append-only minted-result ledger
  seq: number;
}

function seed(): DB {
  const now = Date.now();
  const day = 86_400_000;

  const users: User[] = [
    { id: "u_demo", name: "Demo Trader", email: "demo@predixion.app", role: "participant", balance: 1000 },
    { id: "u_alice", name: "Alice", email: "alice@predixion.app", role: "participant", balance: 540 },
    { id: "u_admin", name: "Platform Admin", email: "admin@predixion.app", role: "admin", balance: 0 },
  ];

  const mk = (
    id: string,
    title: string,
    description: string,
    category: string,
    eventType: string,
    color: string,
    days: number,
    b: number,
    qYes: number,
    qNo: number,
    status: Market["status"],
    createdBy: string,
    resolutionMode: ResolutionMode = "voting",
    oracle?: OracleConfig
  ): Market => {
    const m: Market = {
      id,
      title,
      description,
      category,
      eventType,
      imageColor: color,
      createdBy,
      createdAt: now - day * 3,
      closeAt: now + day * days,
      status,
      resolutionMode,
      oracle,
      b,
      qYes,
      qNo,
      volume: 0,
      feesCollected: 0,
      liquiditySubsidy: liquiditySubsidy(b),
      history: [],
    };
    // seed a little price history
    for (let i = 10; i >= 0; i--) {
      const jitter = (Math.sin(i) + 1) / 2;
      const base = priceYes(m);
      m.history.push({ t: now - i * (day / 4), prob: Math.min(0.95, Math.max(0.05, base * 0.7 + jitter * 0.3)) });
    }
    m.history.push({ t: now, prob: priceYes(m) });
    return m;
  };

  const markets: Market[] = [
    mk("m_btc", "Will BTC close above $100k by end of quarter?", "Resolves YES if BTC/USD spot is above $100,000 at the quarter close per Coinbase. Settled by a quadratic vote of holders once trading closes.", "Crypto", "price-threshold", "#f7931a", 21, 130, 40, -10, "open", "u_admin", "voting"),
    mk("m_election", "Will turnout exceed 65% in the next national election?", "Resolves based on official electoral commission figures, ratified by a 60% supermajority of quadratic voting power.", "Politics", "election", "#6d5efc", 40, 150, 0, 0, "open", "u_admin", "voting"),
    mk("m_ai", "Will a major lab release a GPT-5 class model this year?", "Resolves YES on a public release meeting the stated benchmark threshold.", "Tech", "product-launch", "#10b981", 60, 110, 25, -5, "open", "u_alice", "voting"),
    mk(
      "m_fifa",
      "Will Argentina win their next FIFA fixture?",
      "Deterministic market. Resolves on the official FIFA result for the specified fixture — no voting, verified directly against FIFA's published match data and confirmed by an admin.",
      "Sports",
      "match-result",
      "#f43f5e",
      10,
      120,
      10,
      0,
      "open",
      "u_admin",
      "oracle",
      { provider: "fifa", query: "ARG", expected: "Argentina win" }
    ),
    mk(
      "m_applesports",
      "Will the Lakers win their next game?",
      "Deterministic market. Resolves on the official final score from Apple Sports — settled by API verification and admin confirmation rather than voting.",
      "Sports",
      "match-result",
      "#0ea5e9",
      7,
      120,
      5,
      0,
      "open",
      "u_admin",
      "oracle",
      { provider: "apple-sports", query: "LAL", expected: "Lakers win" }
    ),
  ];

  return { users, markets, positions: [], trades: [], votes: [], chain: [], seq: 1 };
}

const g = globalThis as unknown as { __PREDIXION_DB__?: DB };
if (!g.__PREDIXION_DB__) {
  g.__PREDIXION_DB__ = seed();
}
export const db: DB = g.__PREDIXION_DB__;

// Reset the store to its seeded state. Used by the test suite; never called by
// the running app.
export function resetDb(): void {
  Object.assign(db, seed());
}

export function nextId(prefix: string): string {
  db.seq += 1;
  // `Math.random` was previously the only entropy here; ids end up in signed
  // ledger payloads, so use the CSPRNG.
  return `${prefix}_${db.seq}_${crypto.randomBytes(4).toString("hex")}`;
}

export function getUser(id: string): User | undefined {
  return db.users.find((u) => u.id === id);
}

// Strip email + balance before sending a user to the client.
export function publicUser(u: User): PublicUser {
  return { id: u.id, name: u.name, role: u.role };
}

export function getMarket(id: string): Market | undefined {
  return db.markets.find((m) => m.id === id);
}

export function getPosition(userId: string, marketId: string): Position | undefined {
  return db.positions.find((p) => p.userId === userId && p.marketId === marketId);
}

export function ensurePosition(userId: string, marketId: string): Position {
  let p = getPosition(userId, marketId);
  if (!p) {
    p = { id: nextId("pos"), userId, marketId, yesShares: 0, noShares: 0, costBasis: 0 };
    db.positions.push(p);
  }
  return p;
}

// Append a price point, trimming the oldest so a hot market cannot grow an
// unbounded history array (which is serialized on every market fetch).
export function pushHistory(market: Market, prob: number, t = Date.now()): void {
  market.history.push({ t, prob });
  if (market.history.length > CONFIG.maxHistoryPoints) {
    market.history.splice(0, market.history.length - CONFIG.maxHistoryPoints);
  }
}
