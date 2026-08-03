import { NextRequest, NextResponse } from "next/server";
import { db, publicUser } from "@/lib/store";
import { guardResponse, requireAdmin } from "@/lib/auth";
import { platformStats, syncMarketStatus } from "@/lib/market-service";
import { priceYes } from "@/lib/lmsr";
import { computeTally } from "@/lib/voting-service";

export const dynamic = "force-dynamic";

// Operator analytics. This is privileged data — revenue, exposure, and the
// full market book — and used to be readable by anyone who knew the URL. The
// admin page's client-side role check was decoration, not access control.
export async function GET(req: NextRequest) {
  const guard = requireAdmin(req, req.nextUrl.searchParams.get("actorId"));
  if (!guard.ok) return guardResponse(guard);

  const stats = platformStats();

  // fee accrual over time (cumulative) from trades
  const trades = [...db.trades].sort((a, b) => a.createdAt - b.createdAt);
  let cumFees = 0;
  let cumVol = 0;
  const feeSeries = trades.map((t) => {
    cumFees += t.fee;
    cumVol += t.total;
    return { t: t.createdAt, fees: Number(cumFees.toFixed(2)), volume: Number(cumVol.toFixed(2)) };
  });

  const byCategory: Record<string, number> = {};
  for (const m of db.markets) {
    byCategory[m.category] = (byCategory[m.category] || 0) + m.volume;
  }

  const markets = db.markets.map((m) => {
    syncMarketStatus(m);
    const tally = m.resolutionMode === "voting" && m.status !== "resolved" ? computeTally(m) : null;
    return {
      id: m.id,
      title: m.title,
      category: m.category,
      status: m.status,
      resolutionMode: m.resolutionMode,
      probYes: priceYes(m),
      volume: m.volume,
      feesCollected: m.feesCollected,
      liquiditySubsidy: m.liquiditySubsidy,
      payoutsTotal: m.payoutsTotal ?? 0,
      b: m.b,
      closeAt: m.closeAt,
      resolution: m.resolution,
      createdBy: m.createdBy,
      // Operators need to see which markets are stuck short of a supermajority.
      voteLeader: tally?.leader ?? null,
      voteLeaderPct: tally?.leaderPct ?? null,
      voteTurnout: tally?.turnout ?? null,
    };
  });

  return NextResponse.json({
    stats,
    feeSeries,
    categoryVolume: Object.entries(byCategory).map(([name, value]) => ({ name, value })),
    markets,
    users: db.users.map(publicUser),
  });
}
