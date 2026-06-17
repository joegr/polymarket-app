import { CONFIG, db, ensurePosition, getUser, nextId } from "./store";
import { priceYes, sharesForBudget, tradeCost } from "./lmsr";
import { Market, Outcome, Trade } from "./types";
import { createPayment } from "./square";

export function publicMarket(m: Market) {
  const p = priceYes(m);
  return {
    ...m,
    probYes: p,
    probNo: 1 - p,
    priceYesCents: Math.round(p * 100),
    priceNoCents: Math.round((1 - p) * 100),
  };
}

// Quote: given a USD budget for an outcome, return shares + fee breakdown.
export function quote(market: Market, outcome: Outcome, budget: number) {
  const state = { b: market.b, qYes: market.qYes, qNo: market.qNo };
  // budget includes fee; split so baseCost*(1+fee)=budget
  const baseBudget = budget / (1 + CONFIG.tradingFeeRate);
  const shares = sharesForBudget(state, outcome, baseBudget);
  const baseCost = tradeCost(state, outcome, shares);
  const fee = baseCost * CONFIG.tradingFeeRate;
  const total = baseCost + fee;
  const probBefore = priceYes(market);
  const nextState = {
    b: market.b,
    qYes: market.qYes + (outcome === "YES" ? shares : 0),
    qNo: market.qNo + (outcome === "NO" ? shares : 0),
  };
  const probAfter = priceYes(nextState as Market);
  const avgPrice = shares > 0 ? baseCost / shares : 0;
  return { shares, baseCost, fee, total, probBefore, probAfter, avgPrice };
}

export interface TradeInput {
  userId: string;
  marketId: string;
  outcome: Outcome;
  budget: number; // USD the user wants to spend (incl. fee)
  sourceId: string; // Square card nonce (mock)
}

export interface TradeResult {
  ok: boolean;
  error?: string;
  trade?: Trade;
  payment?: Awaited<ReturnType<typeof createPayment>>;
}

export async function executeTrade(input: TradeInput): Promise<TradeResult> {
  const market = db.markets.find((m) => m.id === input.marketId);
  if (!market) return { ok: false, error: "Market not found" };
  if (market.status !== "open") return { ok: false, error: "Market is not open for trading" };
  if (Date.now() > market.closeAt) return { ok: false, error: "Market trading window has closed" };

  const user = getUser(input.userId);
  if (!user) return { ok: false, error: "User not found" };
  if (input.budget <= 0) return { ok: false, error: "Amount must be positive" };

  const q = quote(market, input.outcome, input.budget);
  if (q.shares <= 0) return { ok: false, error: "Amount too small to buy any shares" };

  // Process payment through (mock) Square for the total charged.
  const payment = await createPayment(input.sourceId, q.total);
  if (payment.status !== "COMPLETED") {
    return { ok: false, error: "Payment failed", payment };
  }

  // Apply LMSR state change.
  if (input.outcome === "YES") market.qYes += q.shares;
  else market.qNo += q.shares;
  market.volume += q.total;
  market.feesCollected += q.fee;
  market.history.push({ t: Date.now(), prob: priceYes(market) });

  // Debit the user's on-platform wallet for the amount charged. The Square
  // payment funds the bet; the wallet balance is the cash ledger and must
  // reflect the spend (it is credited back on winning payouts at resolution).
  user.balance -= q.total;

  // Update position.
  const pos = ensurePosition(user.id, market.id);
  if (input.outcome === "YES") pos.yesShares += q.shares;
  else pos.noShares += q.shares;
  pos.costBasis += q.total;

  const trade: Trade = {
    id: nextId("trd"),
    userId: user.id,
    marketId: market.id,
    outcome: input.outcome,
    side: "buy",
    shares: q.shares,
    baseCost: q.baseCost,
    fee: q.fee,
    total: q.total,
    probBefore: q.probBefore,
    probAfter: q.probAfter,
    paymentId: payment.paymentId,
    createdAt: Date.now(),
  };
  db.trades.push(trade);

  return { ok: true, trade, payment };
}

export interface Payout {
  userId: string;
  gross: number;
  fee: number;
  net: number;
}

// Distribute $1-per-winning-share payouts (net of the winnings fee). Shared by
// every resolution path (voting, oracle, and direct admin resolve).
export function settlePayouts(market: Market, resolution: Outcome): Payout[] {
  const payouts: Payout[] = [];
  for (const pos of db.positions.filter((p) => p.marketId === market.id)) {
    const winningShares = resolution === "YES" ? pos.yesShares : pos.noShares;
    if (winningShares <= 0) continue;
    const gross = winningShares; // $1 per share
    const profit = Math.max(0, gross - pos.costBasis);
    const fee = profit * CONFIG.winningsFeeRate;
    const net = gross - fee;
    const user = getUser(pos.userId);
    if (user) user.balance += net;
    market.feesCollected += fee;
    payouts.push({ userId: pos.userId, gross, fee, net });
  }
  return payouts;
}

// Platform-wide analytics for the backend dashboard.
export function platformStats() {
  const markets = db.markets;
  const totalVolume = markets.reduce((s, m) => s + m.volume, 0);
  const totalFees = markets.reduce((s, m) => s + m.feesCollected, 0);
  const totalSubsidy = markets.reduce((s, m) => s + m.liquiditySubsidy, 0);
  const openMarkets = markets.filter((m) => m.status === "open").length;
  const pendingMarkets = markets.filter((m) => m.status === "pending").length;
  const resolvedMarkets = markets.filter((m) => m.status === "resolved").length;
  const traders = new Set(db.trades.map((t) => t.userId)).size;
  return {
    totalVolume,
    totalFees,
    totalSubsidy,
    netExposure: totalSubsidy - totalFees,
    openMarkets,
    pendingMarkets,
    resolvedMarkets,
    totalTrades: db.trades.length,
    traders,
  };
}
