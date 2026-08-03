import { NextRequest, NextResponse } from "next/server";
import { CONFIG, db, getUser, nextId } from "@/lib/store";
import { liquiditySubsidy } from "@/lib/lmsr";
import { publicMarket } from "@/lib/market-service";
import { isOracleProvider } from "@/lib/oracle-service";
import { Market } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(db.markets.map(publicMarket));
}

const COLORS = ["#6d5efc", "#10b981", "#f43f5e", "#f7931a", "#0ea5e9", "#eab308"];

// A market must stay open long enough to be tradable and not so long that it
// pins platform liquidity indefinitely.
const MIN_DURATION_MS = 5 * 60_000; // 5 minutes
const MAX_DURATION_MS = 365 * 86_400_000; // 1 year

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { title, description, category, eventType, closeAt, b, createdBy, initialProb, resolutionMode, oracle } =
    body ?? {};

  if (!title || !description || !category || !closeAt) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  // `new Date(...).getTime()` yields NaN for anything unparseable, which used
  // to be written straight into the market and made `closeAt` comparisons
  // silently false forever — the market could never close or be traded.
  const closeAtMs = new Date(closeAt).getTime();
  if (!Number.isFinite(closeAtMs)) {
    return NextResponse.json({ error: "closeAt is not a valid date" }, { status: 400 });
  }
  const duration = closeAtMs - Date.now();
  if (duration < MIN_DURATION_MS) {
    return NextResponse.json({ error: "closeAt must be at least 5 minutes in the future" }, { status: 400 });
  }
  if (duration > MAX_DURATION_MS) {
    return NextResponse.json({ error: "closeAt must be within one year" }, { status: 400 });
  }

  const mode = resolutionMode === "oracle" ? "oracle" : "voting";
  if (mode === "oracle") {
    if (!oracle || !oracle.query) {
      return NextResponse.json({ error: "Oracle markets require a provider and query" }, { status: 400 });
    }
    if (!isOracleProvider(oracle.provider)) {
      return NextResponse.json({ error: "Unknown oracle provider" }, { status: 400 });
    }
    if (oracle.provider === "custom" && !oracle.endpoint) {
      return NextResponse.json({ error: "Custom oracle markets require an endpoint" }, { status: 400 });
    }
  }

  // An unbounded liquidity parameter is an unbounded market-maker subsidy, so
  // it is clamped rather than trusted.
  const requestedB = Number(b);
  const liquidity = Number.isFinite(requestedB) && requestedB > 0
    ? clamp(requestedB, CONFIG.minB, CONFIG.maxB)
    : CONFIG.defaultB;

  // Seed the initial probability by offsetting share inventory:
  //   p = e^(qYes/b)/(e^(qYes/b)+e^(qNo/b)); set qNo = 0 and solve for qYes.
  const requestedProb = Number(initialProb);
  const p = Number.isFinite(requestedProb) ? clamp(requestedProb, 0.01, 0.99) : 0.5;
  const qYes = liquidity * Math.log(p / (1 - p));

  // An unknown creator would leave an unattributable market in the book.
  const creator = getUser(String(createdBy ?? ""));
  if (!creator) {
    return NextResponse.json({ error: "Unknown market creator" }, { status: 400 });
  }

  const market: Market = {
    id: nextId("m"),
    title: String(title).slice(0, 160),
    description: String(description).slice(0, 1000),
    category: String(category).slice(0, 40),
    eventType: String(eventType || category || "general").slice(0, 60),
    imageColor: COLORS[Math.floor(Math.random() * COLORS.length)],
    createdBy: creator.id,
    createdAt: Date.now(),
    closeAt: closeAtMs,
    status: "pending", // requires admin approval before going live
    resolutionMode: mode,
    oracle:
      mode === "oracle"
        ? {
            provider: oracle.provider,
            query: String(oracle.query).slice(0, 120),
            endpoint: oracle.endpoint ? String(oracle.endpoint).slice(0, 300) : undefined,
            expected: oracle.expected ? String(oracle.expected).slice(0, 120) : undefined,
          }
        : undefined,
    b: liquidity,
    qYes,
    qNo: 0,
    volume: 0,
    feesCollected: 0,
    liquiditySubsidy: liquiditySubsidy(liquidity),
    history: [{ t: Date.now(), prob: p }],
  };
  db.markets.unshift(market);
  return NextResponse.json(publicMarket(market), { status: 201 });
}
