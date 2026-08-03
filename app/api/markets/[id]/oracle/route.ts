import { NextRequest, NextResponse } from "next/server";
import { getMarket } from "@/lib/store";
import { guardResponse, requireAdmin } from "@/lib/auth";
import { publicMarket } from "@/lib/market-service";
import { confirmOracleOutcome, runOracleCheck } from "@/lib/oracle-service";

// Admin-only: run a deterministic oracle verification, or confirm + mint it.
//   action="verify"  -> query Apple Sports / FIFA and stash the result
//   action="confirm" -> mint the (optionally admin-overridden) outcome
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const market = getMarket(params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const guard = requireAdmin(req, body?.actorId);
  if (!guard.ok) return guardResponse(guard);

  const { action, outcome } = body ?? {};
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
    if (outcome !== undefined && outcome !== "YES" && outcome !== "NO") {
      return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
    }
    const result = await confirmOracleOutcome(market, guard.user.id, outcome);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ ...result, market: publicMarket(market) });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
