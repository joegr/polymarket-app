import { NextRequest, NextResponse } from "next/server";
import { db, getUser } from "@/lib/store";
import { priceYes } from "@/lib/lmsr";

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId") || "u_demo";
  const user = getUser(userId);
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const positions = db.positions
    .filter((p) => p.userId === userId && (p.yesShares > 0 || p.noShares > 0))
    .map((p) => {
      const market = db.markets.find((m) => m.id === p.marketId)!;
      const pYes = priceYes(market);
      const yesValue = p.yesShares * pYes;
      const noValue = p.noShares * (1 - pYes);
      const marketValue = yesValue + noValue;
      return {
        ...p,
        marketTitle: market.title,
        marketStatus: market.status,
        resolution: market.resolution,
        probYes: pYes,
        marketValue,
        unrealizedPnl: marketValue - p.costBasis,
      };
    });

  const trades = db.trades
    .filter((t) => t.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt);

  const portfolioValue = positions.reduce((s, p) => s + p.marketValue, 0);
  const investedCost = positions.reduce((s, p) => s + p.costBasis, 0);
  const totalFeesPaid = trades.reduce((s, t) => s + t.fee, 0);

  return NextResponse.json({
    user,
    positions,
    trades,
    summary: {
      balance: user.balance,
      portfolioValue,
      investedCost,
      unrealizedPnl: portfolioValue - investedCost,
      totalFeesPaid,
      openPositions: positions.length,
    },
  });
}
