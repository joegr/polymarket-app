import { db, pushHistory } from "./store";
import { Market, MintReceipt, Outcome, ResultEvidence } from "./types";
import { mintResult } from "./crypto-chain";
import { Payout, settlePayouts } from "./market-service";

export interface FinalizeResult {
  ok: boolean;
  error?: string;
  market?: Market;
  receipt?: MintReceipt;
  payouts?: Payout[];
}

// Markets currently being settled. Minting is asynchronous (it may round-trip
// to the Rust service), and the previous implementation only checked
// `status === "resolved"` *before* that await — so two requests arriving
// together, e.g. the decisive ballot and an admin override, both passed the
// check, both minted a block, and both ran payouts. The guard is taken
// synchronously before any await, which is enough on Node's single-threaded
// event loop to make entry exclusive. It lives on globalThis so it survives
// dev-server hot reloads alongside the store.
const g = globalThis as unknown as { __PREDIXION_SETTLING__?: Set<string> };
const settling: Set<string> = (g.__PREDIXION_SETTLING__ ??= new Set());

// Mint a market's result to the cryptographic ledger and distribute payouts.
// This is the single chokepoint for settlement: every resolution path (a
// passed supermajority vote, or an admin-confirmed oracle check) funnels here
// so that *all* resolved results are hashed, encrypted, signed, and chained.
export async function finalizeMarket(
  market: Market,
  outcome: Outcome,
  evidence: ResultEvidence,
  mintedBy: string
): Promise<FinalizeResult> {
  if (market.status === "resolved") return { ok: false, error: "Market already resolved" };
  if (outcome !== "YES" && outcome !== "NO") return { ok: false, error: "Invalid outcome" };
  if (settling.has(market.id)) return { ok: false, error: "Settlement already in progress" };
  settling.add(market.id);

  try {
    const receipt = await mintResult({ market, outcome, evidence, mintedBy });

    market.status = "resolved";
    market.resolution = outcome;
    market.resolvedAt = receipt.mintedAt;
    market.mint = receipt;
    pushHistory(market, outcome === "YES" ? 1 : 0, receipt.mintedAt);
    db.chain.push(receipt);

    const payouts = settlePayouts(market, outcome);
    return { ok: true, market, receipt, payouts };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Minting failed: ${err.message}` : "Minting failed",
    };
  } finally {
    settling.delete(market.id);
  }
}
