import { NextRequest, NextResponse } from "next/server";
import { db, getUser } from "@/lib/store";
import { publicMarket } from "@/lib/market-service";
import { confirmOracleOutcome, runOracleCheck } from "@/lib/oracle-service";

// Admin-only: run a deterministic oracle verification, or confirm + mint it.
//   action="verify"  -> query Apple Sports / FIFA and stash the result
//   action="confirm" -> mint the (optionally admin-overridden) outcome
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const market = db.markets.find((m) => m.id === params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { action, actorId, outcome } = await req.json();
  const actor = getUser(actorId);
  if (!actor || actor.role !== "admin") {
    return NextResponse.json({ error: "Admin privileges required" }, { status: 403 });
  }
  if (market.resolutionMode !== "oracle") {
    return NextResponse.json({ error: "Market is not oracle-resolved" }, { status: 400 });
  }

  if (action === "verify") {
    try {
      market.oracleCheck = await runOracleCheck(market);
      return NextResponse.json({ ok: true, market: publicMarket(market) });
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || "Verification failed" }, { status: 500 });
    }
  }

  if (action === "confirm") {
    const result = await confirmOracleOutcome(market, actorId, outcome);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ ...result, market: publicMarket(market) });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
