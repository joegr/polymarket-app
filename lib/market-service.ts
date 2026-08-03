import { CONFIG, db, ensurePosition, getMarket, getUser, nextId, pushHistory } from "./store";
import { priceYes, sharesForBudget, tradeCost } from "./lmsr";
import { Market, Outcome, Trade } from "./types";
import { createPayment } from "./square";

// Trading closes on a wall-clock deadline. Nothing in a demo runs a scheduler,
// so the transition is applied lazily whenever a market is touched — every
// read and write path calls this first, which keeps `status` honest without a
// background job.
export function syncMarketStatus(market: Market): Market {
  if (market.status === "open" && Date.now() >= market.closeAt) {
    market.status = "closed";
  }
  return market;
}

export function publicMarket(m: Market) {
  syncMarketStatus(m);
  const p = priceYes(m);
  return {
    ...m,
    probYes: p,
    probNo: 1 - p,
    priceYesCents: Math.round(p * 100),
    priceNoCents: Math.round((1 - p) * 100),
    tradable: m.status === "open" && Date.now() < m.closeAt,
  };
}

// Quote: given a USD budget for an outcome, return shares + fee breakdown.
export function quote(market: Market, outcome: Outcome, budget: number) {
  const state = { b: market.b, qYes: market.qYes, qNo: market.qNo };
  const probBefore = priceYes(market);
  const empty = {
    shares: 0,
    baseCost: 0,
    fee: 0,
    total: 0,
    probBefore,
    probAfter: probBefore,
    avgPrice: 0,
  };
  // `Number(undefined)` and friends arrive here as NaN, which silently poisons
  // every downstream comparison (NaN <= 0 is false), so reject non-finite input.
  if (!Number.isFinite(budget) || budget <= 0) return empty;

  // budget includes fee; split so baseCost*(1+fee)=budget
  const baseBudget = budget / (1 + CONFIG.tradingFeeRate);
  const shares = sharesForBudget(state, outcome, baseBudget);
  const baseCost = tradeCost(state, outcome, shares);
  const fee = baseCost * CONFIG.tradingFeeRate;
  const total = baseCost + fee;
  const nextState = {
    b: market.b,
    qYes: market.qYes + (outcome === "YES" ? shares : 0),
    qNo: market.qNo + (outcome === "NO" ? shares : 0),
  };
  return {
    shares,
    baseCost,
    fee,
    total,
    probBefore,
    probAfter: priceYes(nextState),
    avgPrice: shares > 0 ? baseCost / shares : 0,
  };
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
  const market = getMarket(input.marketId);
  if (!market) return { ok: false, error: "Market not found" };
  syncMarketStatus(market);
  if (market.status !== "open") return { ok: false, error: "Market is not open for trading" };
  if (Date.now() >= market.closeAt) return { ok: false, error: "Market trading window has closed" };

  const user = getUser(input.userId);
  if (!user) return { ok: false, error: "User not found" };
  if (input.outcome !== "YES" && input.outcome !== "NO") return { ok: false, error: "Invalid outcome" };
  if (!Number.isFinite(input.budget) || input.budget <= 0) {
    return { ok: false, error: "Amount must be a positive number" };
  }
  if (input.budget > CONFIG.maxTradeBudget) {
    return { ok: false, error: `Amount exceeds the ${CONFIG.maxTradeBudget} per-trade limit` };
  }

  const q = quote(market, input.outcome, input.budget);
  if (q.shares <= 0) return { ok: false, error: "Amount too small to buy any shares" };
  // The wallet is the platform's cash ledger and is debited for every fill, so
  // it has to be checked before the card is charged — otherwise a user can
  // trade an unlimited amount into a negative balance.
  if (q.total > user.balance) {
    return { ok: false, error: "Insufficient wallet balance for this trade" };
  }

  // Process payment through (mock) Square for the total charged.
  const payment = await createPayment(input.sourceId, q.total);
  if (payment.status !== "COMPLETED") {
    return { ok: false, error: "Payment failed", payment };
  }

  // Re-check the market after the await: the close deadline may have passed, or
  // an admin may have closed it, while the payment was in flight.
  syncMarketStatus(market);
  if (market.status !== "open") {
    return { ok: false, error: "Market closed before the payment settled", payment };
  }

  // Apply LMSR state change.
  if (input.outcome === "YES") market.qYes += q.shares;
  else market.qNo += q.shares;
  market.volume += q.total;
  market.feesCollected += q.fee;
  pushHistory(market, priceYes(market));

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
//
// Settlement is idempotent: each position is stamped `settledAt` and cleared,
// so a retried or concurrent finalize can never pay the same shares twice.
export function settlePayouts(market: Market, resolution: Outcome): Payout[] {
  const payouts: Payout[] = [];
  for (const pos of db.positions.filter((p) => p.marketId === market.id && !p.settledAt)) {
    const winningShares = resolution === "YES" ? pos.yesShares : pos.noShares;
    const gross = winningShares > 0 ? winningShares : 0; // $1 per winning share
    const profit = Math.max(0, gross - pos.costBasis);
    const fee = profit * CONFIG.winningsFeeRate;
    const net = gross - fee;

    if (net > 0) {
      const user = getUser(pos.userId);
      if (user) user.balance += net;
      market.feesCollected += fee;
      payouts.push({ userId: pos.userId, gross, fee, net });
    }

    // Close the position out. Leaving live share counts on a resolved market
    // left the dashboard quoting a market price for shares that no longer
    // existed, and left the electorate of the market nominally enfranchised.
    pos.settledAt = Date.now();
    pos.realizedPnl = net - pos.costBasis;
    pos.yesShares = 0;
    pos.noShares = 0;
  }
  market.payoutsTotal = payouts.reduce((s, p) => s + p.net, 0);
  return payouts;
}

// Platform-wide analytics for the backend dashboard.
export function platformStats() {
  const markets = db.markets;
  markets.forEach(syncMarketStatus);
  const totalVolume = markets.reduce((s, m) => s + m.volume, 0);
  const totalFees = markets.reduce((s, m) => s + m.feesCollected, 0);
  const totalPayouts = markets.reduce((s, m) => s + (m.payoutsTotal ?? 0), 0);
  // Only unresolved markets still carry market-maker risk; a settled market's
  // subsidy has already been realised into the payouts figure.
  const totalSubsidy = markets
    .filter((m) => m.status !== "resolved")
    .reduce((s, m) => s + m.liquiditySubsidy, 0);
  const openMarkets = markets.filter((m) => m.status === "open").length;
  const pendingMarkets = markets.filter((m) => m.status === "pending").length;
  const votingMarkets = markets.filter((m) => m.status === "voting" || m.status === "closed").length;
  const resolvedMarkets = markets.filter((m) => m.status === "resolved").length;
  const traders = new Set(db.trades.map((t) => t.userId)).size;
  return {
    totalVolume,
    totalFees,
    totalPayouts,
    totalSubsidy,
    // Worst-case outstanding exposure: what the AMM could still lose on live
    // markets, less the fees already banked against it.
    netExposure: totalSubsidy - totalFees,
    openMarkets,
    pendingMarkets,
    votingMarkets,
    resolvedMarkets,
    totalTrades: db.trades.length,
    traders,
  };
}
