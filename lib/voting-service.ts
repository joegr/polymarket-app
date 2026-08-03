import { CONFIG, db, getMarket, getUser, nextId } from "./store";
import { syncMarketStatus } from "./market-service";
import { Market, Outcome, Vote, VoterWeight, VoteTally, VotingScheme } from "./types";
import { finalizeMarket } from "./mint-service";

// ---------------------------------------------------------------------------
// Quadratic resolution voting.
//
// Holders of a voting market ratify its true outcome. Voting power is derived
// from economic stake, but under a *quadratic* transform:
//
//     power(shares) = sqrt(shares)
//
// The reason is the standard quadratic-voting argument. Under linear weighting
// (the previous behaviour) a holder with 60% of the shares single-handedly
// meets a 60% supermajority: the vote is theatre, and the cheapest way to fix
// a market's outcome is simply to buy it. Under the square-root transform the
// *cost of influence grows as its square* — buying 10x the voice costs 100x
// the stake — so a would-be manipulator must outspend the rest of the book by
// an increasing margin, while small holders keep a meaningful voice.
//
// Two further properties are enforced here rather than assumed:
//
//   1. Ballots carry no stored weight. Power is recomputed from the holder's
//      live position at tally time, so a ballot cast early can never keep a
//      weight the holder no longer has.
//   2. Voting only opens once trading has closed. While a market is open,
//      anyone could buy in, vote, mint, and collect on the same block — the
//      electorate has to be frozen before it can decide anything.
// ---------------------------------------------------------------------------

export function schemeFor(market: Market): VotingScheme {
  return market.votingScheme ?? CONFIG.votingScheme;
}

// Transform raw shares into voting power under the market's scheme.
export function powerOf(shares: number, scheme: VotingScheme): number {
  if (!(shares > 0)) return 0;
  return scheme === "quadratic" ? Math.sqrt(shares) : shares;
}

// Every enfranchised holder of a market, with the voting power their position
// currently confers. Settled positions are excluded — once a market has paid
// out, its former holders no longer decide anything.
export function enfranchisement(market: Market): Array<{ userId: string; shares: number; power: number }> {
  const scheme = schemeFor(market);
  return db.positions
    .filter((p) => p.marketId === market.id && !p.settledAt)
    .map((p) => ({ userId: p.userId, shares: p.yesShares + p.noShares }))
    .filter((h) => h.shares > 0)
    .map((h) => ({ ...h, power: powerOf(h.shares, scheme) }));
}

// Voting power for a single user in a market.
export function votingPower(marketId: string, userId: string): number {
  const market = getMarket(marketId);
  if (!market) return 0;
  return enfranchisement(market).find((h) => h.userId === userId)?.power ?? 0;
}

// Total enfranchised voting power across every holder of the market.
export function totalEnfranchised(market: Market): number {
  return enfranchisement(market).reduce((s, h) => s + h.power, 0);
}

// Gini coefficient of the voting-power distribution: 0 when every holder has
// equal say, approaching 1 when a single holder has all of it. Surfaced in the
// tally so the flattening effect of the quadratic transform is measurable in
// the UI rather than just claimed in a comment.
export function concentration(powers: number[]): number {
  const n = powers.length;
  if (n < 2) return n === 1 ? 1 : 0;
  const sorted = [...powers].sort((a, b) => a - b);
  const total = sorted.reduce((s, p) => s + p, 0);
  if (total <= 0) return 0;
  // Gini = (2 * Σ i*x_i) / (n * Σ x_i) - (n + 1) / n, with i 1-indexed.
  const weighted = sorted.reduce((s, p, i) => s + (i + 1) * p, 0);
  return (2 * weighted) / (n * total) - (n + 1) / n;
}

// When the voting window closes and an admin may settle the market manually.
export function voteDeadline(market: Market): number {
  return market.closeAt + CONFIG.votingWindowMs;
}

// Ballots joined with their holders' current voting power. Ballots from users
// who have since exited the market simply drop out of the tally.
export function ballotWeights(market: Market): VoterWeight[] {
  const holders = new Map(enfranchisement(market).map((h) => [h.userId, h]));
  const weights: VoterWeight[] = [];
  for (const vote of db.votes.filter((v) => v.marketId === market.id)) {
    const holder = holders.get(vote.userId);
    if (!holder || holder.power <= 0) continue;
    weights.push({
      userId: vote.userId,
      shares: holder.shares,
      power: holder.power,
      outcome: vote.outcome,
    });
  }
  return weights;
}

export function computeTally(market: Market): VoteTally {
  const scheme = schemeFor(market);
  const holders = enfranchisement(market);
  const totalWeight = holders.reduce((s, h) => s + h.power, 0);
  const ballots = ballotWeights(market);

  let yesWeight = 0;
  let noWeight = 0;
  for (const b of ballots) {
    if (b.outcome === "YES") yesWeight += b.power;
    else noWeight += b.power;
  }

  const castWeight = yesWeight + noWeight;
  const leader: Outcome | null = yesWeight === noWeight ? null : yesWeight > noWeight ? "YES" : "NO";
  const leaderWeight = Math.max(yesWeight, noWeight);
  // The supermajority is measured against TOTAL enfranchised power, so
  // abstaining holders raise the bar rather than lowering it.
  const leaderPct = totalWeight > 0 ? leaderWeight / totalWeight : 0;
  const turnout = totalWeight > 0 ? castWeight / totalWeight : 0;
  const quorumMet = totalWeight > 0 && turnout >= CONFIG.quorum;
  const thresholdMet = leader !== null && leaderPct >= CONFIG.supermajority;

  return {
    scheme,
    yesWeight,
    noWeight,
    totalWeight,
    castWeight,
    turnout,
    quorum: CONFIG.quorum,
    quorumMet,
    yesPct: castWeight > 0 ? yesWeight / castWeight : 0,
    noPct: castWeight > 0 ? noWeight / castWeight : 0,
    leader,
    leaderPct,
    threshold: CONFIG.supermajority,
    thresholdMet,
    decisive: thresholdMet && quorumMet && leader !== null,
    voters: ballots.length,
    concentration: concentration(holders.map((h) => h.power)),
  };
}

export interface CastVoteResult {
  ok: boolean;
  error?: string;
  vote?: Vote;
  tally?: VoteTally;
  minted?: boolean;
}

// Whether a market is currently accepting ballots, and why not if it isn't.
export function votingWindow(market: Market): { open: boolean; reason?: string } {
  if (market.resolutionMode !== "voting") {
    return { open: false, reason: "This market is settled by deterministic oracle, not voting" };
  }
  if (market.status === "resolved") return { open: false, reason: "Market already resolved" };
  if (market.status === "pending") return { open: false, reason: "Market is not live yet" };
  if (market.status === "open") {
    return {
      open: false,
      reason: "Voting opens when trading closes — the electorate is frozen at close",
    };
  }
  if (Date.now() > voteDeadline(market)) {
    return { open: false, reason: "The voting window has expired; an admin must settle this market" };
  }
  return { open: true };
}

export async function castVote(
  marketId: string,
  userId: string,
  outcome: Outcome
): Promise<CastVoteResult> {
  const market = getMarket(marketId);
  if (!market) return { ok: false, error: "Market not found" };

  // Roll `open` -> `closed` if the close time has passed, so the voting window
  // opens on time without needing an admin to press a button.
  syncMarketStatus(market);

  const window = votingWindow(market);
  if (!window.open) return { ok: false, error: window.reason };

  const user = getUser(userId);
  if (!user) return { ok: false, error: "User not found" };

  const weight = votingPower(marketId, userId);
  if (weight <= 0) {
    return { ok: false, error: "You must hold shares in this market to vote" };
  }

  // First ballot moves the market from "closed" into "voting".
  if (market.status === "closed") market.status = "voting";

  // One ballot per holder — re-voting replaces the prior ballot.
  const existing = db.votes.find((v) => v.marketId === marketId && v.userId === userId);
  let vote: Vote;
  if (existing) {
    existing.outcome = outcome;
    existing.createdAt = Date.now();
    vote = existing;
  } else {
    vote = { id: nextId("vote"), marketId, userId, outcome, createdAt: Date.now() };
    db.votes.push(vote);
  }

  const tally = computeTally(market);

  let minted = false;
  if (tally.decisive && tally.leader) {
    const result = await finalizeMarket(market, tally.leader, voteEvidence(tally), "supermajority-vote");
    minted = result.ok;
  }

  // Re-tally after settlement: positions are cleared at payout, so the standing
  // the client should see is the one recorded in the evidence, not a snapshot
  // taken before the electorate was paid out.
  return { ok: true, vote, tally, minted };
}

// The tally as it is written into the signed, encrypted result payload.
export function voteEvidence(tally: VoteTally) {
  return {
    resolutionMode: "voting" as const,
    summary:
      `${tally.scheme === "quadratic" ? "Quadratic" : "Linear"} supermajority reached: ` +
      `${tally.leader} at ${(tally.leaderPct * 100).toFixed(1)}% of ${tally.totalWeight.toFixed(2)} ` +
      `enfranchised voting power (threshold ${(tally.threshold * 100).toFixed(0)}%, ` +
      `turnout ${(tally.turnout * 100).toFixed(0)}%, quorum ${(tally.quorum * 100).toFixed(0)}%).`,
    detail: {
      scheme: tally.scheme,
      yesWeight: tally.yesWeight,
      noWeight: tally.noWeight,
      totalWeight: tally.totalWeight,
      turnout: tally.turnout,
      concentration: tally.concentration,
      voters: tally.voters,
    },
  };
}
