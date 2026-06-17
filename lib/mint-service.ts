import { db } from "./store";
import { Market, MintReceipt, Outcome } from "./types";
import { mintResult, ResultEvidence } from "./crypto-chain";
import { Payout, settlePayouts } from "./market-service";

export interface FinalizeResult {
  ok: boolean;
  error?: string;
  market?: Market;
  receipt?: MintReceipt;
  payouts?: Payout[];
}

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

  const receipt = await mintResult({ market, outcome, evidence, mintedBy });

  market.status = "resolved";
  market.resolution = outcome;
  market.mint = receipt;
  market.history.push({ t: receipt.mintedAt, prob: outcome === "YES" ? 1 : 0 });
  db.chain.push(receipt);

  const payouts = settlePayouts(market, outcome);
  return { ok: true, market, receipt, payouts };
}
