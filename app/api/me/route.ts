import { NextRequest, NextResponse } from "next/server";
import { db, getMarket, getUser, publicUser } from "@/lib/store";
import { priceYes } from "@/lib/lmsr";
import { syncMarketStatus } from "@/lib/market-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get("userId") || "u_demo";
  const user = getUser(userId);
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const mine = db.positions.filter((p) => p.userId === userId);

  // Live positions: shares still outstanding in an unresolved market. These are
  // marked to the current LMSR price.
  const positions = mine
    .filter((p) => !p.settledAt && (p.yesShares > 0 || p.noShares > 0))
    .flatMap((p) => {
      const market = getMarket(p.marketId);
      if (!market) return [];
      syncMarketStatus(market);
      const pYes = priceYes(market);
      const marketValue = p.yesShares * pYes + p.noShares * (1 - pYes);
      return [
        {
          ...p,
          marketTitle: market.title,
          marketStatus: market.status,
          resolutionMode: market.resolutionMode,
          probYes: pYes,
          marketValue,
          unrealizedPnl: marketValue - p.costBasis,
        },
      ];
    });

  // Settled positions carry no market exposure — their shares were redeemed at
  // $1/$0 and the cash is already in the wallet. Marking them to a live LMSR
  // price (as this endpoint used to) invented portfolio value and a P&L that
  // never converged.
  const settled = mine
    .filter((p) => p.settledAt)
    .flatMap((p) => {
      const market = getMarket(p.marketId);
      if (!market) return [];
      return [
        {
          id: p.id,
          marketId: p.marketId,
          marketTitle: market.title,
          resolution: market.resolution,
          costBasis: p.costBasis,
          realizedPnl: p.realizedPnl ?? 0,
          settledAt: p.settledAt,
        },
      ];
    })
    .sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));

  const trades = db.trades
    .filter((t) => t.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt);

  const portfolioValue = positions.reduce((s, p) => s + p.marketValue, 0);
  const investedCost = positions.reduce((s, p) => s + p.costBasis, 0);
  const realizedPnl = settled.reduce((s, p) => s + p.realizedPnl, 0);
  const totalFeesPaid = trades.reduce((s, t) => s + t.fee, 0);

  return NextResponse.json({
    // The balance belongs to the requesting user, so it is safe here; the
    // public user list deliberately omits it.
    user: { ...publicUser(user), balance: user.balance },
    positions,
    settled,
    trades,
    summary: {
      balance: user.balance,
      portfolioValue,
      investedCost,
      unrealizedPnl: portfolioValue - investedCost,
      realizedPnl,
      netWorth: user.balance + portfolioValue,
      totalFeesPaid,
      openPositions: positions.length,
      settledPositions: settled.length,
    },
  });
}
