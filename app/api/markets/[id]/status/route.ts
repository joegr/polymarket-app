import { NextRequest, NextResponse } from "next/server";
import { getMarket } from "@/lib/store";
import { guardResponse, requireAdmin } from "@/lib/auth";
import { publicMarket, syncMarketStatus } from "@/lib/market-service";
import { MarketStatus } from "@/lib/types";

// Which manual status changes an admin may make. A resolved market is terminal:
// reopening one would let people trade shares that have already been paid out,
// and would let a second settlement mint a contradicting block onto the ledger.
const ALLOWED: Record<string, MarketStatus[]> = {
  pending: ["open"],
  open: ["closed"],
  closed: ["open", "voting"],
  voting: [],
  resolved: [],
};

// Admin-only: approve a pending market (-> open) or close trading (-> closed).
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

  syncMarketStatus(market);
  const status = body?.status;
  const allowed = ALLOWED[market.status] ?? [];
  if (!allowed.includes(status)) {
    return NextResponse.json(
      {
        error: `Cannot move a ${market.status} market to ${status}`,
        allowed,
      },
      { status: 400 }
    );
  }

  // Reopening a closed market only makes sense if there is still time on the
  // clock; otherwise it would immediately auto-close again.
  if (status === "open" && Date.now() >= market.closeAt) {
    return NextResponse.json(
      { error: "Cannot reopen a market whose close time has passed — extend closeAt first" },
      { status: 400 }
    );
  }

  market.status = status;
  return NextResponse.json(publicMarket(market));
}
