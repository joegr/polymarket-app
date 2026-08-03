"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  Receipt,
  PieChart as PieIcon,
} from "lucide-react";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { useUser } from "@/components/UserProvider";
import { usd, pct, cents, shortTime } from "@/lib/format";

const COLORS = ["#6d5efc", "#10b981", "#f43f5e", "#f7931a", "#0ea5e9", "#eab308"];

export default function Dashboard() {
  const { current } = useUser();
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    if (!current) return;
    const res = await fetch(`/api/me?userId=${encodeURIComponent(current.id)}`, { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, [current]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data || !data.summary) return <p className="text-muted">Loading dashboard...</p>;

  const { summary, positions, settled, trades } = data;
  const pnlUp = summary.unrealizedPnl >= 0;
  const realizedUp = summary.realizedPnl >= 0;

  const allocation = positions.map((p: any, i: number) => ({
    name: p.marketTitle.slice(0, 22) + (p.marketTitle.length > 22 ? "..." : ""),
    value: Number(p.marketValue.toFixed(2)),
    color: COLORS[i % COLORS.length],
  }));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">My Dashboard</h1>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPI icon={<Wallet size={16} />} label="Cash balance" value={usd(summary.balance)} />
        <KPI icon={<PieIcon size={16} />} label="Portfolio value" value={usd(summary.portfolioValue)} />
        <KPI
          icon={pnlUp ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
          label="Unrealized P&L"
          value={`${pnlUp ? "+" : ""}${usd(summary.unrealizedPnl)}`}
          tone={pnlUp ? "good" : "bad"}
        />
        <KPI
          icon={realizedUp ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
          label="Realized P&L"
          value={`${realizedUp ? "+" : ""}${usd(summary.realizedPnl)}`}
          tone={realizedUp ? "good" : "bad"}
        />
        <KPI icon={<Receipt size={16} />} label="Fees paid" value={usd(summary.totalFeesPaid)} />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Positions */}
        <div className="lg:col-span-2 card p-6">
          <h3 className="font-semibold mb-4">Open positions</h3>
          {positions.length === 0 ? (
            <p className="text-muted text-sm">
              No positions yet. <Link href="/" className="text-brand2">Browse markets</Link>.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-12 text-xs text-muted px-2 pb-1">
                <span className="col-span-5">Market</span>
                <span className="col-span-2 text-right">Shares</span>
                <span className="col-span-2 text-right">Prob</span>
                <span className="col-span-3 text-right">Value / P&amp;L</span>
              </div>
              {positions.map((p: any) => {
                const up = p.unrealizedPnl >= 0;
                return (
                  <Link
                    href={`/market/${p.marketId}`}
                    key={p.id}
                    className="grid grid-cols-12 items-center px-2 py-2 rounded-lg hover:bg-panel2 text-sm"
                  >
                    <div className="col-span-5 min-w-0">
                      <div className="truncate">{p.marketTitle}</div>
                      <div className="text-xs text-muted">
                        {p.yesShares > 0.01 && <span className="text-emerald-400">{p.yesShares.toFixed(1)} YES </span>}
                        {p.noShares > 0.01 && <span className="text-no">{p.noShares.toFixed(1)} NO</span>}
                      </div>
                    </div>
                    <span className="col-span-2 text-right">{(p.yesShares + p.noShares).toFixed(1)}</span>
                    <span className="col-span-2 text-right text-muted">{pct(p.probYes)}</span>
                    <div className="col-span-3 text-right">
                      <div>{usd(p.marketValue)}</div>
                      <div className={`text-xs ${up ? "text-emerald-400" : "text-no"}`}>
                        {up ? "+" : ""}{usd(p.unrealizedPnl)}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Allocation pie */}
        <div className="card p-6">
          <h3 className="font-semibold mb-4">Allocation</h3>
          {allocation.length === 0 ? (
            <p className="text-muted text-sm">No allocation to show.</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={allocation} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={3}>
                  {allocation.map((a: any, i: number) => (
                    <Cell key={i} fill={a.color} stroke="#0b0e14" />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ background: "#121722", border: "1px solid #232b3b", borderRadius: 12 }}
                  formatter={(v: number) => usd(v)}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Settled positions — redeemed at $1/$0, no longer marked to market. */}
      {settled?.length > 0 && (
        <div className="card p-6">
          <h3 className="font-semibold mb-4">Settled positions</h3>
          <div className="space-y-2">
            <div className="grid grid-cols-12 text-xs text-muted px-2 pb-1">
              <span className="col-span-6">Market</span>
              <span className="col-span-2 text-right">Outcome</span>
              <span className="col-span-2 text-right">Cost</span>
              <span className="col-span-2 text-right">Realized</span>
            </div>
            {settled.map((s: any) => {
              const up = s.realizedPnl >= 0;
              return (
                <Link
                  href={`/market/${s.marketId}`}
                  key={s.id}
                  className="grid grid-cols-12 items-center px-2 py-2 rounded-lg hover:bg-panel2 text-sm"
                >
                  <div className="col-span-6 min-w-0">
                    <div className="truncate">{s.marketTitle}</div>
                    <div className="text-xs text-muted">{shortTime(s.settledAt)}</div>
                  </div>
                  <span className={`col-span-2 text-right ${s.resolution === "YES" ? "text-emerald-400" : "text-no"}`}>
                    {s.resolution}
                  </span>
                  <span className="col-span-2 text-right text-muted">{usd(s.costBasis)}</span>
                  <span className={`col-span-2 text-right ${up ? "text-emerald-400" : "text-no"}`}>
                    {up ? "+" : ""}{usd(s.realizedPnl)}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Trade history */}
      <div className="card p-6">
        <h3 className="font-semibold mb-4">Trade history</h3>
        {trades.length === 0 ? (
          <p className="text-muted text-sm">No trades yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted text-xs">
                <tr className="text-left border-b border-line">
                  <th className="py-2">Time</th>
                  <th>Outcome</th>
                  <th className="text-right">Shares</th>
                  <th className="text-right">Fee</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Payment</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((t: any) => (
                  <tr key={t.id} className="border-b border-line/50">
                    <td className="py-2 text-muted">{shortTime(t.createdAt)}</td>
                    <td className={t.outcome === "YES" ? "text-emerald-400" : "text-no"}>{t.outcome}</td>
                    <td className="text-right">{t.shares.toFixed(2)}</td>
                    <td className="text-right text-amber-400">{usd(t.fee)}</td>
                    <td className="text-right">{usd(t.total)}</td>
                    <td className="text-right text-muted font-mono text-xs">{t.paymentId.slice(0, 14)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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
