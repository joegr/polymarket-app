import { NextResponse } from "next/server";
import { db } from "@/lib/store";
import { platformStats, publicMarket } from "@/lib/market-service";
import { priceYes } from "@/lib/lmsr";

export async function GET() {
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

  const markets = db.markets.map((m) => ({
    id: m.id,
    title: m.title,
    category: m.category,
    status: m.status,
    probYes: priceYes(m),
    volume: m.volume,
    feesCollected: m.feesCollected,
    liquiditySubsidy: m.liquiditySubsidy,
    b: m.b,
    closeAt: m.closeAt,
    resolution: m.resolution,
    createdBy: m.createdBy,
  }));

  return NextResponse.json({
    stats,
    feeSeries,
    categoryVolume: Object.entries(byCategory).map(([name, value]) => ({ name, value })),
    markets,
    users: db.users,
  });
}
