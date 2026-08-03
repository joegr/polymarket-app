import { NextRequest, NextResponse } from "next/server";
import { db, getMarket } from "@/lib/store";
import { publicMarket, syncMarketStatus } from "@/lib/market-service";
import { computeTally, voteDeadline, votingPower, votingWindow } from "@/lib/voting-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const market = getMarket(params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });
  syncMarketStatus(market);

  const trades = db.trades
    .filter((t) => t.marketId === market.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 25);

  const userId = req.nextUrl.searchParams.get("userId") || "";
  const isVoting = market.resolutionMode === "voting";
  const tally = isVoting ? computeTally(market) : null;
  const myVote = userId
    ? db.votes.find((v) => v.marketId === market.id && v.userId === userId) ?? null
    : null;

  const myPosition = userId
    ? db.positions.find((p) => p.marketId === market.id && p.userId === userId && !p.settledAt)
    : undefined;

  return NextResponse.json({
    market: publicMarket(market),
    trades,
    tally,
    myVote,
    myVotingPower: userId ? votingPower(market.id, userId) : 0,
    myShares: myPosition ? myPosition.yesShares + myPosition.noShares : 0,
    // Surface *why* voting is or isn't available so the panel can explain it
    // rather than showing buttons that always fail.
    voting: isVoting
      ? { ...votingWindow(market), deadline: voteDeadline(market) }
      : null,
  });
}
