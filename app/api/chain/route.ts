import { NextResponse } from "next/server";
import { db, getMarket } from "@/lib/store";
import { verifyChain } from "@/lib/crypto-chain";

export const dynamic = "force-dynamic";

// Public blockchain explorer feed: the append-only ledger of minted results.
export async function GET() {
  const integrity = verifyChain();
  const blocks = db.chain.map((b) => ({
    ...b,
    marketTitle: getMarket(b.marketId)?.title ?? b.marketId,
  }));
  return NextResponse.json({ integrity, blocks });
}
