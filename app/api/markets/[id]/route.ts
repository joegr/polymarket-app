import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/store";
import { publicMarket } from "@/lib/market-service";
import { computeTally, votingPower } from "@/lib/voting-service";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const market = db.markets.find((m) => m.id === params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const trades = db.trades
    .filter((t) => t.marketId === market.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 25);

  const userId = req.nextUrl.searchParams.get("userId") || "";
  const tally = market.resolutionMode === "voting" ? computeTally(market) : null;
  const myVote = userId
    ? db.votes.find((v) => v.marketId === market.id && v.userId === userId) ?? null
    : null;
  const myVotingPower = userId ? votingPower(market.id, userId) : 0;

  return NextResponse.json({
    market: publicMarket(market),
    trades,
    tally,
    myVote,
    myVotingPower,
  });
}
