import { NextRequest, NextResponse } from "next/server";
import { db, getUser } from "@/lib/store";
import { publicMarket } from "@/lib/market-service";

// Admin-only: approve a pending market (-> open) or close trading (-> closed).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const market = db.markets.find((m) => m.id === params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { status, actorId } = await req.json();
  const actor = getUser(actorId);
  if (!actor || actor.role !== "admin") {
    return NextResponse.json({ error: "Admin privileges required" }, { status: 403 });
  }
  if (!["open", "closed", "pending"].includes(status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }
  market.status = status;
  return NextResponse.json(publicMarket(market));
}
