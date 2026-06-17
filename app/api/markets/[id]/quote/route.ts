import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/store";
import { quote } from "@/lib/market-service";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const market = db.markets.find((m) => m.id === params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { outcome, budget } = await req.json();
  if (!["YES", "NO"].includes(outcome)) {
    return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
  }
  const q = quote(market, outcome, Number(budget) || 0);
  return NextResponse.json(q);
}
