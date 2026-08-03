import crypto from "node:crypto";
import { getUser } from "./store";
import { syncMarketStatus } from "./market-service";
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
// stable pseudo-result from the query so demos are reproducible, and every
// check carries `live: false` so a stub can never be presented as real data.
// ---------------------------------------------------------------------------

const PROVIDER_SOURCES: Record<OracleProvider, string> = {
  "apple-sports": "https://sports.apple.com",
  fifa: "https://www.fifa.com",
  custom: "custom-endpoint",
};

export function isOracleProvider(v: unknown): v is OracleProvider {
  return v === "apple-sports" || v === "fifa" || v === "custom";
}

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
    if (r?.derivedOutcome !== "YES" && r?.derivedOutcome !== "NO") return null;
    return {
      ranAt: Date.now(),
      provider: market.oracle.provider,
      source: r.source ?? PROVIDER_SOURCES[market.oracle.provider],
      derivedOutcome: r.derivedOutcome,
      detail: r.detail ?? "Verified by external sports data provider.",
      // The coordinator reports whether a real provider answered or it fell
      // back to its own stub; a stub answer stays flagged as non-live even
      // though it arrived over the network.
      live: r.live === true,
      raw: r.raw ?? r,
    };
  } catch {
    return null;
  }
}

// Deterministic local stub: stable outcome derived from provider + query.
function localVerify(market: Market): OracleCheck {
  const cfg = market.oracle!;
  const digest = crypto.createHash("sha3-256").update(`${cfg.provider}:${cfg.query}`).digest();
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
    live: false,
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
  syncMarketStatus(market);
  if (market.status === "resolved") return { ok: false, error: "Market already resolved" };
  if (market.status === "pending") return { ok: false, error: "Market is not live yet" };
  // Settling a market people are still trading into would hand the last buyer
  // a guaranteed loss (or win) at a stale price. Close trading first.
  if (market.status === "open") {
    return { ok: false, error: "Close trading before confirming the oracle outcome" };
  }
  if (outcome !== undefined && outcome !== "YES" && outcome !== "NO") {
    return { ok: false, error: "Invalid outcome" };
  }

  const admin = getUser(adminId);
  if (!admin || admin.role !== "admin") {
    return { ok: false, error: "Admin privileges required to confirm an oracle outcome" };
  }
  if (!market.oracleCheck) {
    return { ok: false, error: "Run the oracle verification before confirming" };
  }

  const check = market.oracleCheck;
  const finalOutcome: Outcome = outcome ?? check.derivedOutcome;

  const result = await finalizeMarket(
    market,
    finalOutcome,
    {
      resolutionMode: "oracle",
      summary:
        `Deterministic outcome ${finalOutcome} verified via ${check.provider} ` +
        `(${check.live ? "live source" : "offline stub"}) and confirmed by admin ${admin.name}.`,
      detail: {
        provider: check.provider,
        source: check.source,
        derivedOutcome: check.derivedOutcome,
        live: check.live,
        adminOverride: finalOutcome !== check.derivedOutcome,
        raw: check.raw,
      },
    },
    adminId
  );

  // Only record the confirmation once the result is actually on the ledger, so
  // a failed mint doesn't leave the market showing an admin-confirmed check
  // that never settled.
  if (!result.ok) return { ok: false, error: result.error };
  check.confirmedBy = adminId;
  check.confirmedAt = Date.now();

  return { ok: true, check, minted: true };
}
