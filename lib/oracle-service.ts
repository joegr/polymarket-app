import crypto from "node:crypto";
import { db, getUser } from "./store";
import { Market, OracleCheck, OracleProvider, Outcome } from "./types";
import { finalizeMarket } from "./mint-service";

// ---------------------------------------------------------------------------
// Deterministic-outcome resolution.
//
// Some markets are NOT settled by voting. Instead their truth is a concrete,
// externally-verifiable fact (e.g. a final score). The authoritative checks
// run in the Python service (`backend/python`), which queries Apple Sports /
// FIFA. Results are then *confirmed by admin input* before minting — voting
// shares never decide these markets.
//
// When `ORACLE_SERVICE_URL` is unset/unreachable we fall back to a local
// deterministic stub so the app stays functional offline. The stub derives a
// stable pseudo-result from the query so demos are reproducible.
// ---------------------------------------------------------------------------

const PROVIDER_SOURCES: Record<OracleProvider, string> = {
  "apple-sports": "https://sports.apple.com",
  fifa: "https://www.fifa.com",
  custom: "custom-endpoint",
};

export async function runOracleCheck(market: Market): Promise<OracleCheck> {
  if (!market.oracle) {
    throw new Error("Market has no oracle configuration");
  }
  const remote = await tryRemoteVerify(market);
  if (remote) return remote;
  return localVerify(market);
}

async function tryRemoteVerify(market: Market): Promise<OracleCheck | null> {
  const base = process.env.ORACLE_SERVICE_URL;
  if (!base || !market.oracle) return null;
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/oracle/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(market.oracle),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const r = await res.json();
    return {
      ranAt: Date.now(),
      provider: market.oracle.provider,
      source: r.source ?? PROVIDER_SOURCES[market.oracle.provider],
      derivedOutcome: r.derivedOutcome === "YES" ? "YES" : "NO",
      detail: r.detail ?? "Verified by external sports data provider.",
      raw: r.raw ?? r,
    };
  } catch {
    return null;
  }
}

// Deterministic local stub: stable outcome derived from provider + query.
function localVerify(market: Market): OracleCheck {
  const cfg = market.oracle!;
  const digest = crypto
    .createHash("sha3-256")
    .update(`${cfg.provider}:${cfg.query}`)
    .digest();
  // Use the first byte to derive a stable YES/NO and a plausible score.
  const yes = digest[0] % 2 === 0;
  const a = digest[1] % 5;
  const b = digest[2] % 5;
  const derivedOutcome: Outcome = yes ? "YES" : "NO";
  return {
    ranAt: Date.now(),
    provider: cfg.provider,
    source: `${PROVIDER_SOURCES[cfg.provider]} (local deterministic stub)`,
    derivedOutcome,
    detail: `Stub verification for "${cfg.query}": final ${a}-${b}. ${
      cfg.expected ? `Condition "${cfg.expected}" ` : "Condition "
    }evaluated to ${derivedOutcome}. Configure ORACLE_SERVICE_URL for live Apple Sports / FIFA checks.`,
    raw: { provider: cfg.provider, query: cfg.query, score: `${a}-${b}`, stub: true },
  };
}

export interface OracleResolveResult {
  ok: boolean;
  error?: string;
  check?: OracleCheck;
  minted?: boolean;
}

// Admin confirms a deterministic outcome (defaulting to the oracle-derived
// result, but the admin provides the final input) and the result is minted.
export async function confirmOracleOutcome(
  market: Market,
  adminId: string,
  outcome?: Outcome
): Promise<OracleResolveResult> {
  if (market.resolutionMode !== "oracle") {
    return { ok: false, error: "This market is settled by voting, not an oracle" };
  }
  if (market.status === "resolved") return { ok: false, error: "Market already resolved" };
  const admin = getUser(adminId);
  if (!admin || admin.role !== "admin") {
    return { ok: false, error: "Admin privileges required to confirm an oracle outcome" };
  }
  if (!market.oracleCheck) {
    return { ok: false, error: "Run the oracle verification before confirming" };
  }

  const finalOutcome: Outcome = outcome ?? market.oracleCheck.derivedOutcome;
  market.oracleCheck.confirmedBy = adminId;
  market.oracleCheck.confirmedAt = Date.now();

  await finalizeMarket(
    market,
    finalOutcome,
    {
      resolutionMode: "oracle",
      summary: `Deterministic outcome ${finalOutcome} verified via ${market.oracleCheck.provider} and confirmed by admin ${admin.name}.`,
      detail: {
        provider: market.oracleCheck.provider,
        source: market.oracleCheck.source,
        derivedOutcome: market.oracleCheck.derivedOutcome,
        adminOverride: finalOutcome !== market.oracleCheck.derivedOutcome,
        raw: market.oracleCheck.raw,
      },
    },
    adminId
  );

  return { ok: true, check: market.oracleCheck, minted: true };
}
