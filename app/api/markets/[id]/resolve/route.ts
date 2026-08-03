import { NextRequest, NextResponse } from "next/server";
import { getMarket } from "@/lib/store";
import { guardResponse, requireAdmin } from "@/lib/auth";
import { publicMarket, syncMarketStatus } from "@/lib/market-service";
import { finalizeMarket } from "@/lib/mint-service";
import { computeTally, voteDeadline } from "@/lib/voting-service";

// Direct admin resolution (manual override). Still routed through the mint
// pipeline so the result is hashed, encrypted, signed, and chained like any
// other settlement.
//
// This is the escape hatch for a voting market that never reaches its
// supermajority — without it such a market would sit unsettled forever and
// holders' funds would be stranded. Because it overrides the holders, it is
// only available once trading has closed, and the receipt records that a human
// (and which one) made the call.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const guard = requireAdmin(req, body?.actorId);
  if (!guard.ok) return guardResponse(guard);
  const actor = guard.user;

  const { resolution } = body ?? {};
  if (resolution !== "YES" && resolution !== "NO") {
    return NextResponse.json({ error: "Invalid resolution" }, { status: 400 });
  }

  const market = getMarket(params.id);
  if (!market) return NextResponse.json({ error: "Market not found" }, { status: 404 });
  syncMarketStatus(market);

  if (market.status === "pending") {
    return NextResponse.json({ error: "Approve the market before resolving it" }, { status: 400 });
  }
  if (market.status === "open") {
    return NextResponse.json(
      { error: "Close trading before resolving — holders are still buying at live prices" },
      { status: 400 }
    );
  }

  // Record what the holders actually said, even when overriding them, so the
  // ledger carries the disagreement rather than hiding it.
  const tally = market.resolutionMode === "voting" ? computeTally(market) : null;

  const result = await finalizeMarket(
    market,
    resolution,
    {
      resolutionMode: market.resolutionMode,
      summary:
        `Manual admin resolution to ${resolution} by ${actor.name}` +
        (tally?.leader ? ` (standing vote: ${tally.leader} at ${(tally.leaderPct * 100).toFixed(1)}%).` : "."),
      detail: {
        manual: true,
        actorId: actor.id,
        votingWindowExpired: Date.now() > voteDeadline(market),
        standingTally: tally,
      },
    },
    actor.id
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ...result, market: publicMarket(market) });
}
