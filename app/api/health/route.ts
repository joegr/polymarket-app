import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function ping(url: string | undefined, path: string) {
  if (!url) return { configured: false, reachable: false };
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${url.replace(/\/$/, "")}${path}`, { signal: ctrl.signal });
    clearTimeout(t);
    return { configured: true, reachable: res.ok, status: res.status };
  } catch {
    return { configured: true, reachable: false };
  }
}

// Liveness + readiness probe for the web service. Reports whether the
// post-quantum mint service and the oracle service are configured/reachable.
// The app remains functional (classical crypto + stub oracle) even when they
// are not, so this never fails the container — it only reports dependency
// state, including whether admin actions are currently possible.
export async function GET() {
  const [mint, oracle] = await Promise.all([
    ping(process.env.MINT_SERVICE_URL, "/health"),
    ping(process.env.ORACLE_SERVICE_URL, "/health"),
  ]);

  const adminKeySet = Boolean(process.env.ADMIN_API_KEY);
  return NextResponse.json({
    status: "ok",
    service: "predixion-web",
    mode: {
      mint: mint.reachable ? "post-quantum (ML-KEM-768 + ML-DSA-65, rust)" : "classical fallback (X25519 + Ed25519)",
      oracle: oracle.reachable ? "live coordinator (python)" : "local stub",
      admin: adminKeySet
        ? "api-key required"
        : process.env.NODE_ENV === "production"
          ? "disabled (ADMIN_API_KEY not configured)"
          : "development (actor id trusted)",
    },
    dependencies: { mint, oracle },
    time: new Date().toISOString(),
  });
}
