"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search, TrendingUp, Clock, DollarSign } from "lucide-react";
import { usd, pct, cents, timeUntil } from "@/lib/format";

interface MarketView {
  id: string;
  title: string;
  description: string;
  category: string;
  imageColor: string;
  status: string;
  resolutionMode: string;
  eventType: string;
  closeAt: number;
  volume: number;
  probYes: number;
  priceYesCents: number;
  priceNoCents: number;
}

const STATUS_STYLE: Record<string, string> = {
  open: "text-emerald-400 border-emerald-500/40 bg-emerald-500/10",
  pending: "text-amber-400 border-amber-500/40 bg-amber-500/10",
  closed: "text-gray-400 border-gray-500/40 bg-gray-500/10",
  voting: "text-amber-400 border-amber-500/40 bg-amber-500/10",
  resolved: "text-brand2 border-brand/40 bg-brand/10",
};

export default function Home() {
  const [markets, setMarkets] = useState<MarketView[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/markets", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setMarkets(d))
      .finally(() => setLoading(false));
  }, []);

  const categories = useMemo(
    () => ["All", ...Array.from(new Set(markets.map((m) => m.category)))],
    [markets]
  );

  const filtered = markets.filter(
    (m) =>
      (cat === "All" || m.category === cat) &&
      (m.title.toLowerCase().includes(q.toLowerCase()) ||
        m.description.toLowerCase().includes(q.toLowerCase()))
  );

  const totalVolume = markets.reduce((s, m) => s + m.volume, 0);

  return (
    <div className="space-y-8">
      <section className="card p-8 bg-gradient-to-br from-panel to-panel2 relative overflow-hidden">
        <div className="relative z-10 max-w-2xl">
          <h1 className="text-3xl md:text-4xl font-bold leading-tight">
            Trade on the outcome of anything.
          </h1>
          <p className="text-muted mt-3">
            Live probabilities powered by an LMSR market maker. Submit your own events, take a
            position with Square checkout, and watch the odds move in real time.
          </p>
          <div className="flex gap-3 mt-5">
            <Link href="/create" className="btn-brand">Submit an event</Link>
            <Link href="/dashboard" className="btn-ghost">My portfolio</Link>
          </div>
          <div className="flex gap-6 mt-6 text-sm">
            <div className="flex items-center gap-1.5 text-muted">
              <TrendingUp size={16} /> {markets.length} markets
            </div>
            <div className="flex items-center gap-1.5 text-muted">
              <DollarSign size={16} /> {usd(totalVolume)} traded
            </div>
          </div>
        </div>
      </section>

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search markets..."
            className="input pl-9"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto">
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={`chip whitespace-nowrap ${cat === c ? "border-brand text-white bg-brand/20" : ""}`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-muted">Loading markets...</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((m) => (
            <Link
              key={m.id}
              href={`/market/${m.id}`}
              className="card p-5 hover:border-brand/60 transition-colors flex flex-col gap-4"
            >
              <div className="flex items-start gap-3">
                <span
                  className="w-10 h-10 rounded-xl shrink-0"
                  style={{ background: m.imageColor }}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="chip">{m.category}</span>
                    <span className={`chip ${m.resolutionMode === "oracle" ? "text-brand2 border-brand/40" : "text-amber-400 border-amber-500/40"}`}>
                      {m.resolutionMode === "oracle" ? "oracle" : "quadratic vote"}
                    </span>
                    <span className={`chip ${STATUS_STYLE[m.status] || ""}`}>{m.status}</span>
                  </div>
                  <h3 className="font-semibold leading-snug line-clamp-2">{m.title}</h3>
                </div>
              </div>

              <div className="mt-auto">
                <div className="flex items-center justify-between text-sm mb-1.5">
                  <span className="text-emerald-400 font-semibold">{pct(m.probYes)} YES</span>
                  <span className="text-muted">{cents(1 - m.probYes)} NO</span>
                </div>
                <div className="h-2 rounded-full bg-no/30 overflow-hidden">
                  <div className="h-full bg-yes" style={{ width: `${m.probYes * 100}%` }} />
                </div>
                <div className="flex items-center justify-between text-xs text-muted mt-3">
                  <span className="flex items-center gap-1">
                    <DollarSign size={12} /> {usd(m.volume)} vol
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock size={12} /> {timeUntil(m.closeAt)}
                  </span>
                </div>
              </div>
            </Link>
          ))}
          {filtered.length === 0 && (
            <p className="text-muted col-span-full">No markets match your search.</p>
          )}
        </div>
      )}
    </div>
  );
}
