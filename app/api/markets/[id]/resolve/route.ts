import { NextRequest, NextResponse } from "next/server";
import { db, getUser } from "@/lib/store";
import { publicMarket } from "@/lib/market-service";
import { finalizeMarket } from "@/lib/mint-service";

// Direct admin resolution (manual override). Still routed through the mint
// pipeline so the result is hashed, encrypted, signed, and chained like any
// other settlement.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { resolution, actorId } = await req.json();
  const actor = getUser(actorId);
  if (!actor || actor.role !== "admin") {
    return NextResponse.json({ error: "Admin privileges required" }, { status: 403 });
  }
  if (!["YES", "NO"].includes(resolution)) {
    return NextResponse.json({ error: "Invalid resolution" }, { status: 400 });
  }
  const market = db.markets.find((m) => m.id === params.id);
  if (!market) return NextResponse.json({ error: "Market not found" }, { status: 404 });

  const result = await finalizeMarket(
    market,
    resolution,
    {
      resolutionMode: market.resolutionMode,
      summary: `Manual admin resolution to ${resolution} by ${actor.name}.`,
      detail: { manual: true, actorId },
    },
    actorId
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ...result, market: publicMarket(market) });
}
