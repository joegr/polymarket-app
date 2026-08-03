import { NextRequest, NextResponse } from "next/server";
import { guardResponse, requireSelf } from "@/lib/auth";
import { executeTrade } from "@/lib/market-service";

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { userId, marketId, outcome, budget, sourceId } = body ?? {};
  if (!userId || !marketId || !outcome) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  if (outcome !== "YES" && outcome !== "NO") {
    return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
  }

  const guard = requireSelf(req, userId);
  if (!guard.ok) return guardResponse(guard);

  const result = await executeTrade({
    userId: guard.user.id,
    marketId: String(marketId),
    outcome,
    budget: Number(budget),
    sourceId: typeof sourceId === "string" ? sourceId : "",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error, payment: result.payment }, { status: 400 });
  }
  return NextResponse.json(result);
}
