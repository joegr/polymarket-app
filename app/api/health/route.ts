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
// The app remains functional (simulated PQ + stub oracle) even when they are
// not, so this never fails the container — it only reports dependency state.
export async function GET() {
  const [mint, oracle] = await Promise.all([
    ping(process.env.MINT_SERVICE_URL, "/health"),
    ping(process.env.ORACLE_SERVICE_URL, "/health"),
  ]);

  return NextResponse.json({
    status: "ok",
    service: "predixion-web",
    mode: {
      mint: mint.reachable ? "post-quantum (rust)" : "simulated fallback",
      oracle: oracle.reachable ? "live coordinator (python)" : "local stub",
    },
    dependencies: { mint, oracle },
    time: new Date().toISOString(),
  });
}
