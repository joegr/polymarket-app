import { CONFIG, db, getUser, nextId } from "./store";
import { Market, Outcome, Vote, VoteTally } from "./types";
import { finalizeMarket } from "./mint-service";

// Voting power for a user in a market = total shares they hold (YES + NO).
// Holders are enfranchised in proportion to their economic stake.
export function votingPower(marketId: string, userId: string): number {
  const pos = db.positions.find((p) => p.marketId === marketId && p.userId === userId);
  if (!pos) return 0;
  return pos.yesShares + pos.noShares;
}

// Total enfranchised voting weight across every holder of the market.
export function totalEnfranchised(marketId: string): number {
  return db.positions
    .filter((p) => p.marketId === marketId)
    .reduce((s, p) => s + p.yesShares + p.noShares, 0);
}

export function computeTally(market: Market): VoteTally {
  const totalWeight = totalEnfranchised(market.id);
  const votes = db.votes.filter((v) => v.marketId === market.id);
  let yesWeight = 0;
  let noWeight = 0;
  for (const v of votes) {
    if (v.outcome === "YES") yesWeight += v.weight;
    else noWeight += v.weight;
  }
  const castWeight = yesWeight + noWeight;
  const leader: Outcome | null =
    yesWeight === noWeight ? null : yesWeight > noWeight ? "YES" : "NO";
  const leaderWeight = Math.max(yesWeight, noWeight);
  // Supermajority is measured against TOTAL enfranchised weight, so abstaining
  // holders effectively raise the bar — a result must command 60% of all shares.
  const leaderPct = totalWeight > 0 ? leaderWeight / totalWeight : 0;
  return {
    yesWeight,
    noWeight,
    totalWeight,
    castWeight,
    yesPct: castWeight > 0 ? yesWeight / castWeight : 0,
    noPct: castWeight > 0 ? noWeight / castWeight : 0,
    leader,
    leaderPct,
    threshold: CONFIG.supermajority,
    thresholdMet: leader !== null && leaderPct >= CONFIG.supermajority,
    voters: votes.length,
  };
}

export interface CastVoteResult {
  ok: boolean;
  error?: string;
  vote?: Vote;
  tally?: VoteTally;
  minted?: boolean;
}

export async function castVote(
  marketId: string,
  userId: string,
  outcome: Outcome
): Promise<CastVoteResult> {
  const market = db.markets.find((m) => m.id === marketId);
  if (!market) return { ok: false, error: "Market not found" };
  if (market.resolutionMode !== "voting") {
    return { ok: false, error: "This market is settled by deterministic oracle, not voting" };
  }
  if (market.status === "resolved") return { ok: false, error: "Market already resolved" };
  if (market.status === "pending") return { ok: false, error: "Market is not live yet" };

  const user = getUser(userId);
  if (!user) return { ok: false, error: "User not found" };

  const weight = votingPower(marketId, userId);
  if (weight <= 0) {
    return { ok: false, error: "You must hold shares in this market to vote" };
  }

  // Once trading is closed, opening the vote moves the market into "voting".
  if (market.status === "closed") market.status = "voting";

  // One vote per holder — re-voting replaces the prior ballot with current weight.
  const existing = db.votes.find((v) => v.marketId === marketId && v.userId === userId);
  let vote: Vote;
  if (existing) {
    existing.outcome = outcome;
    existing.weight = weight;
    existing.createdAt = Date.now();
    vote = existing;
  } else {
    vote = {
      id: nextId("vote"),
      marketId,
      userId,
      outcome,
      weight,
      createdAt: Date.now(),
    };
    db.votes.push(vote);
  }

  const tally = computeTally(market);

  // Auto-mint the moment a 60% supermajority of voting shares is reached.
  let minted = false;
  if (tally.thresholdMet && tally.leader) {
    await finalizeMarket(
      market,
      tally.leader,
      {
        resolutionMode: "voting",
        summary: `Share-weighted supermajority reached: ${tally.leader} at ${(tally.leaderPct * 100).toFixed(1)}% of ${tally.totalWeight.toFixed(2)} enfranchised shares (threshold ${(tally.threshold * 100).toFixed(0)}%).`,
        detail: {
          yesWeight: tally.yesWeight,
          noWeight: tally.noWeight,
          totalWeight: tally.totalWeight,
          voters: tally.voters,
        },
      },
      "supermajority-vote"
    );
    minted = true;
  }

  return { ok: true, vote, tally, minted };
}
