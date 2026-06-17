import { Market, MintReceipt, OracleConfig, Position, ResolutionMode, Trade, User, Vote } from "./types";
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
  // Default LMSR liquidity parameter for new markets.
  defaultB: 120,
  // Share-weighted supermajority required to mint a voting market's result.
  supermajority: 0.6, // 60% of total enfranchised voting shares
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
    mk("m_btc", "Will BTC close above $100k by end of quarter?", "Resolves YES if BTC/USD spot is above $100,000 at the quarter close per Coinbase. Settled by share-weighted vote of holders.", "Crypto", "price-threshold", "#f7931a", 21, 130, 40, -10, "open", "u_admin", "voting"),
    mk("m_election", "Will turnout exceed 65% in the next national election?", "Resolves based on official electoral commission figures, ratified by a 60% supermajority of voting shares.", "Politics", "election", "#6d5efc", 40, 150, 0, 0, "open", "u_admin", "voting"),
    mk("m_ai", "Will a major lab release a GPT-5 class model this year?", "Resolves YES on a public release meeting the stated benchmark threshold.", "Tech", "product-launch", "#10b981", 60, 110, 25, -5, "open", "u_alice", "voting"),
    mk(
      "m_fifa",
      "Will Argentina win their next FIFA fixture?",
      "Deterministic market. Resolves on the official FIFA result for the specified fixture \u2014 no voting, verified directly against FIFA's published match data and confirmed by an admin.",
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
      "Deterministic market. Resolves on the official final score from Apple Sports \u2014 settled by API verification and admin confirmation rather than voting.",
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

export function nextId(prefix: string): string {
  db.seq += 1;
  return `${prefix}_${db.seq}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getUser(id: string): User | undefined {
  return db.users.find((u) => u.id === id);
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
