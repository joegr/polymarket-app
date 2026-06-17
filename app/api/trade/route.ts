import { NextRequest, NextResponse } from "next/server";
import { executeTrade } from "@/lib/market-service";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { userId, marketId, outcome, budget, sourceId } = body;
  if (!userId || !marketId || !outcome || !budget) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  const result = await executeTrade({
    userId,
    marketId,
    outcome,
    budget: Number(budget),
    sourceId: sourceId || "",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error, payment: result.payment }, { status: 400 });
  }
  return NextResponse.json(result);
}
