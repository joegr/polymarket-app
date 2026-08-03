import { NextRequest, NextResponse } from "next/server";
import { CONFIG, getMarket } from "@/lib/store";
import { quote } from "@/lib/market-service";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const market = getMarket(params.id);
  if (!market) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { outcome, budget } = body ?? {};
  if (outcome !== "YES" && outcome !== "NO") {
    return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
  }

  const amount = Number(budget);
  if (Number.isFinite(amount) && amount > CONFIG.maxTradeBudget) {
    return NextResponse.json(
      { error: `Amount exceeds the ${CONFIG.maxTradeBudget} per-trade limit` },
      { status: 400 }
    );
  }

  return NextResponse.json(quote(market, outcome, amount));
}
