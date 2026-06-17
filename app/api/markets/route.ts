import { NextRequest, NextResponse } from "next/server";
import { CONFIG, db, nextId } from "@/lib/store";
import { liquiditySubsidy } from "@/lib/lmsr";
import { publicMarket } from "@/lib/market-service";
import { Market } from "@/lib/types";

export async function GET() {
  return NextResponse.json(db.markets.map(publicMarket));
}

const COLORS = ["#6d5efc", "#10b981", "#f43f5e", "#f7931a", "#0ea5e9", "#eab308"];

export async function POST(req: NextRequest) {
  const body = await req.json();
  const {
    title,
    description,
    category,
    eventType,
    closeAt,
    b,
    createdBy,
    initialProb,
    resolutionMode,
    oracle,
  } = body;

  if (!title || !description || !category || !closeAt) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const mode = resolutionMode === "oracle" ? "oracle" : "voting";
  if (mode === "oracle" && (!oracle || !oracle.provider || !oracle.query)) {
    return NextResponse.json(
      { error: "Oracle markets require a provider and query" },
      { status: 400 }
    );
  }

  const liquidity = Number(b) > 0 ? Number(b) : CONFIG.defaultB;
  // seed initial probability by offsetting share inventory
  let qYes = 0;
  let qNo = 0;
  const p = Number(initialProb);
  if (p > 0 && p < 1) {
    // p = e^(qYes/b)/(e^(qYes/b)+e^(qNo/b)); set qNo=0, solve qYes
    qYes = liquidity * Math.log(p / (1 - p));
  }

  const market: Market = {
    id: nextId("m"),
    title: String(title).slice(0, 160),
    description: String(description).slice(0, 1000),
    category: String(category),
    eventType: String(eventType || category || "general").slice(0, 60),
    imageColor: COLORS[Math.floor(Math.random() * COLORS.length)],
    createdBy: createdBy || "u_demo",
    createdAt: Date.now(),
    closeAt: new Date(closeAt).getTime(),
    status: "pending", // requires admin approval before going live
    resolutionMode: mode,
    oracle:
      mode === "oracle"
        ? {
            provider: oracle.provider,
            query: String(oracle.query).slice(0, 120),
            endpoint: oracle.endpoint ? String(oracle.endpoint) : undefined,
            expected: oracle.expected ? String(oracle.expected) : undefined,
          }
        : undefined,
    b: liquidity,
    qYes,
    qNo,
    volume: 0,
    feesCollected: 0,
    liquiditySubsidy: liquiditySubsidy(liquidity),
    history: [{ t: Date.now(), prob: p > 0 && p < 1 ? p : 0.5 }],
  };
  db.markets.unshift(market);
  return NextResponse.json(publicMarket(market), { status: 201 });
}
