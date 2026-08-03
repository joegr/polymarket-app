"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  DollarSign,
  Percent,
  ShieldAlert,
  Activity,
  Users,
  Layers,
  TrendingUp,
  Vote,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useUser } from "@/components/UserProvider";
import { usd, pct } from "@/lib/format";

export default function AdminPage() {
  const { current, actorHeaders } = useUser();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!current) return;
    const res = await fetch(`/api/admin/stats?actorId=${encodeURIComponent(current.id)}`, {
      cache: "no-store",
      headers: actorHeaders(),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error || "Backend access denied");
      setData(null);
      return;
    }
    setError(null);
    setData(await res.json());
  }, [current, actorHeaders]);

  useEffect(() => {
    load();
  }, [load]);

  // The gate that matters is the one on `/api/admin/stats`; this branch only
  // decides what to render. It used to be the *only* check, which meant the
  // data was one un-authenticated fetch away for anyone.
  if (!current || current.role !== "admin" || error) {
    return (
      <div className="card p-8 text-center">
        <ShieldAlert size={32} className="mx-auto text-amber-400" />
        <h2 className="font-semibold mt-3">Backend access required</h2>
        <p className="text-muted text-sm mt-1">
          {error ?? (
            <>
              Switch to the <b>Platform Admin</b> identity (top-right) to view operator analytics.
            </>
          )}
        </p>
        {error && (
          // A browser cannot hold ADMIN_API_KEY safely, so when one is
          // configured the demo console is deliberately locked out and admin
          // actions are server-to-server only. Say so, rather than leaving the
          // operator wondering why the identity switcher stopped working.
          <p className="text-muted text-xs mt-3 max-w-md mx-auto">
            Admin routes require the <code className="text-gray-300">x-predixion-admin-key</code>{" "}
            header. Unset <code className="text-gray-300">ADMIN_API_KEY</code> for local demo
            access, or drive these endpoints from a trusted backend.
          </p>
        )}
      </div>
    );
  }

  if (!data) return <p className="text-muted">Loading backend...</p>;

  const { stats, feeSeries, categoryVolume, markets } = data;
  const feeChart = feeSeries.map((f: any) => ({
    t: new Date(f.t).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    fees: f.fees,
    volume: f.volume,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ShieldAlert size={22} className="text-brand2" /> Operator Backend
        </h1>
        <p className="text-muted text-sm mt-1">Platform-wide risk, revenue, and market analytics.</p>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPI icon={<DollarSign size={16} />} label="Total volume" value={usd(stats.totalVolume)} />
        <KPI icon={<Percent size={16} />} label="Fees collected" value={usd(stats.totalFees)} tone="good" />
        <KPI icon={<ShieldAlert size={16} />} label="Net AMM exposure" value={usd(stats.netExposure)} tone={stats.netExposure > 0 ? "bad" : "good"} />
        <KPI icon={<Activity size={16} />} label="Total trades" value={String(stats.totalTrades)} />
        <KPI icon={<Layers size={16} />} label="Open markets" value={String(stats.openMarkets)} />
        <KPI icon={<ShieldAlert size={16} />} label="Pending review" value={String(stats.pendingMarkets)} tone={stats.pendingMarkets > 0 ? "bad" : undefined} />
        <KPI icon={<Vote size={16} />} label="Awaiting settlement" value={String(stats.votingMarkets)} tone={stats.votingMarkets > 0 ? "bad" : undefined} />
        <KPI icon={<TrendingUp size={16} />} label="Resolved" value={String(stats.resolvedMarkets)} />
        <KPI icon={<Users size={16} />} label="Active traders" value={String(stats.traders)} />
        <KPI icon={<DollarSign size={16} />} label="Paid out" value={usd(stats.totalPayouts)} />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card p-6">
          <h3 className="font-semibold mb-4">Cumulative revenue &amp; volume</h3>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={feeChart} margin={{ left: -15, right: 5 }}>
              <defs>
                <linearGradient id="vol" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6d5efc" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#6d5efc" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="fee" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#232b3b" />
              <XAxis dataKey="t" tick={{ fill: "#8a93a6", fontSize: 11 }} />
              <YAxis tick={{ fill: "#8a93a6", fontSize: 11 }} />
              <Tooltip contentStyle={{ background: "#121722", border: "1px solid #232b3b", borderRadius: 12 }} formatter={(v: number) => usd(v)} />
              <Area type="monotone" dataKey="volume" stroke="#6d5efc" fill="url(#vol)" strokeWidth={2} />
              <Area type="monotone" dataKey="fees" stroke="#10b981" fill="url(#fee)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
          {feeChart.length === 0 && <p className="text-muted text-sm">No trades recorded yet.</p>}
        </div>

        <div className="card p-6">
          <h3 className="font-semibold mb-4">Volume by category</h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={categoryVolume} margin={{ left: -15, right: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#232b3b" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: "#8a93a6", fontSize: 10 }} />
              <YAxis tick={{ fill: "#8a93a6", fontSize: 11 }} />
              <Tooltip contentStyle={{ background: "#121722", border: "1px solid #232b3b", borderRadius: 12 }} formatter={(v: number) => usd(v)} />
              <Bar dataKey="value" fill="#6d5efc" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card p-6">
        <h3 className="font-semibold mb-4">Market book</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted text-xs">
              <tr className="text-left border-b border-line">
                <th className="py-2">Market</th>
                <th>Status</th>
                <th className="text-right">YES prob</th>
                <th className="text-right">Vote standing</th>
                <th className="text-right">Volume</th>
                <th className="text-right">Fees</th>
                <th className="text-right">Max exposure</th>
              </tr>
            </thead>
            <tbody>
              {markets.map((m: any) => (
                <tr key={m.id} className="border-b border-line/50 hover:bg-panel2">
                  <td className="py-2">
                    <Link href={`/market/${m.id}`} className="hover:text-brand2">{m.title}</Link>
                  </td>
                  <td>
                    <span className={`chip ${
                      m.status === "open" ? "text-emerald-400 border-emerald-500/40" :
                      m.status === "pending" ? "text-amber-400 border-amber-500/40" :
                      m.status === "resolved" ? "text-brand2 border-brand/40" : ""
                    }`}>{m.status}{m.resolution ? `: ${m.resolution}` : ""}</span>
                  </td>
                  <td className="text-right">{pct(m.probYes)}</td>
                  <td className="text-right text-muted">
                    {m.voteLeader
                      ? `${m.voteLeader} ${pct(m.voteLeaderPct)} · ${pct(m.voteTurnout)} turnout`
                      : m.resolutionMode === "voting" && m.status !== "resolved"
                        ? "no ballots"
                        : "—"}
                  </td>
                  <td className="text-right">{usd(m.volume)}</td>
                  <td className="text-right text-emerald-400">{usd(m.feesCollected)}</td>
                  <td className="text-right text-amber-400">{usd(m.liquiditySubsidy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function KPI({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: "good" | "bad";
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-1.5 text-muted text-xs">{icon} {label}</div>
      <div className={`text-xl font-bold mt-1 ${tone === "good" ? "text-emerald-400" : tone === "bad" ? "text-no" : ""}`}>
        {value}
      </div>
    </div>
  );
}
