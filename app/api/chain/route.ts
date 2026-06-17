import { NextResponse } from "next/server";
import { db } from "@/lib/store";
import { verifyChain } from "@/lib/crypto-chain";

// Public blockchain explorer feed: the append-only ledger of minted results.
export async function GET() {
  const integrity = verifyChain();
  const blocks = db.chain.map((b) => {
    const market = db.markets.find((m) => m.id === b.marketId);
    return { ...b, marketTitle: market?.title ?? b.marketId };
  });
  return NextResponse.json({ integrity, blocks });
}
