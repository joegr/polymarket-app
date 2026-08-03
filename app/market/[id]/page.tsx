"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Clock, DollarSign, TrendingUp, Activity, ShieldCheck, CheckCircle2 } from "lucide-react";
import ProbabilityChart from "@/components/ProbabilityChart";
import SquareCheckout from "@/components/SquareCheckout";
import VotingPanel from "@/components/VotingPanel";
import OraclePanel from "@/components/OraclePanel";
import MintReceiptCard from "@/components/MintReceiptCard";
import { useUser } from "@/components/UserProvider";
import { usd, pct, cents, timeUntil, shortTime } from "@/lib/format";

export default function MarketPage() {
  const { id } = useParams<{ id: string }>();
  const { current, refresh, actorHeaders } = useUser();
  const [market, setMarket] = useState<any>(null);
  const [trades, setTrades] = useState<any[]>([]);
  const [outcome, setOutcome] = useState<"YES" | "NO">("YES");
  const [amount, setAmount] = useState(20);
  const [quote, setQuote] = useState<any>(null);
  const [checkout, setCheckout] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [tally, setTally] = useState<any>(null);
  const [myVote, setMyVote] = useState<any>(null);
  const [myVotingPower, setMyVotingPower] = useState(0);
  const [myShares, setMyShares] = useState(0);
  const [votingWindow, setVotingWindow] = useState<any>(null);
  const [oracleBusy, setOracleBusy] = useState(false);

  const load = useCallback(async () => {
    const uid = current?.id ? `?userId=${encodeURIComponent(current.id)}` : "";
    const res = await fetch(`/api/markets/${id}${uid}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setMarket(data.market);
    setTrades(data.trades);
    setTally(data.tally ?? null);
    setMyVote(data.myVote ?? null);
    setMyVotingPower(data.myVotingPower ?? 0);
    setMyShares(data.myShares ?? 0);
    setVotingWindow(data.voting ?? null);
  }, [id, current?.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Live quote. Keyed on the market's *price state* rather than the market
  // object, so an unrelated refetch (e.g. a new vote) doesn't re-request a
  // quote that hasn't changed.
  const priceKey = market ? `${market.qYes}:${market.qNo}:${market.b}` : "";
  useEffect(() => {
    if (!priceKey || amount <= 0) return setQuote(null);
    const ctrl = new AbortController();
    fetch(`/api/markets/${id}/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome, budget: amount }),
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(setQuote)
      .catch(() => {});
    return () => ctrl.abort();
  }, [id, outcome, amount, priceKey]);

  const isAdmin = current?.role === "admin";

  const post = useCallback(
    (path: string, body: any) =>
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...actorHeaders() },
        body: JSON.stringify(body),
      }),
    [actorHeaders]
  );

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 6000);
  };

  const doTrade = async (sourceId: string) => {
    const res = await post("/api/trade", {
      userId: current?.id,
      marketId: id,
      outcome,
      budget: amount,
      sourceId,
    });
    const data = await res.json();
    setCheckout(false);
    if (!res.ok) {
      flash(data.error || "Trade failed");
      return;
    }
    flash(
      `Filled ${data.trade.shares.toFixed(2)} ${outcome} shares · fee ${usd(data.trade.fee)} · payment ${data.payment.paymentId}`
    );
    await load();
    await refresh();
  };

  const vote = async (choice: "YES" | "NO") => {
    const res = await post(`/api/markets/${id}/vote`, { userId: current?.id, outcome: choice });
    const data = await res.json();
    if (!res.ok) flash(data.error || "Vote failed");
    else if (data.minted) flash(`Supermajority reached — result minted as ${data.tally.leader}!`);
    else flash(`Vote recorded for ${choice}`);
    await load();
    await refresh();
  };

  const oracleAction = async (action: "verify" | "confirm", override?: "YES" | "NO") => {
    setOracleBusy(true);
    const res = await post(`/api/markets/${id}/oracle`, {
      action,
      actorId: current?.id,
      outcome: override,
    });
    const data = await res.json();
    setOracleBusy(false);
    if (!res.ok) flash(data.error || "Oracle action failed");
    else flash(action === "verify" ? "Oracle verification complete" : "Outcome confirmed & minted");
    await load();
    await refresh();
  };

  const adminAction = async (path: string, body: any) => {
    const res = await post(`/api/markets/${id}/${path}`, { ...body, actorId: current?.id });
    const data = await res.json().catch(() => ({}));
    // Rejections used to be swallowed, so a refused admin action looked
    // indistinguishable from a successful one.
    flash(res.ok ? "Market updated" : data.error || "Action failed");
    if (res.ok) {
      await load();
      await refresh();
    }
  };

  if (!market) return <p className="text-muted">Loading market...</p>;

  const tradable = market.tradable;
  const potentialPayout = quote ? quote.shares : 0; // $1 per winning share

  return (
    <div className="space-y-6">
      <Link href="/" className="text-sm text-muted hover:text-white flex items-center gap-1 w-fit">
        <ArrowLeft size={15} /> Back to markets
      </Link>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left: market + chart */}
        <div className="lg:col-span-2 space-y-6">
          <div className="card p-6">
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <span className="chip">{market.category}</span>
              <span className="chip text-muted">{market.eventType}</span>
              <span className={`chip ${market.resolutionMode === "oracle" ? "text-brand2 border-brand/40" : "text-amber-400 border-amber-500/40"}`}>
                {market.resolutionMode === "oracle" ? "deterministic oracle" : "quadratic vote"}
              </span>
              <span className="chip">{market.status}</span>
              {market.resolution && (
                <span className="chip text-emerald-400 border-emerald-500/40">
                  Resolved {market.resolution}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold leading-snug">{market.title}</h1>
            <p className="text-muted mt-2 text-sm">{market.description}</p>

            <div className="flex items-end gap-6 mt-5">
              <div>
                <div className="text-xs text-muted uppercase tracking-wide">YES probability</div>
                <div className="text-4xl font-bold text-emerald-400">{pct(market.probYes, 1)}</div>
              </div>
              <div className="flex gap-4 text-sm mb-1">
                <span className="text-emerald-400">YES {cents(market.probYes)}</span>
                <span className="text-no">NO {cents(1 - market.probYes)}</span>
              </div>
            </div>

            <div className="mt-4">
              <ProbabilityChart data={market.history} />
            </div>

            <div className="grid grid-cols-3 gap-4 mt-4 text-sm">
              <Stat icon={<DollarSign size={14} />} label="Volume" value={usd(market.volume)} />
              <Stat
                icon={<Clock size={14} />}
                label={market.status === "resolved" ? "Settled" : "Closes in"}
                value={
                  market.status === "resolved"
                    ? shortTime(market.resolvedAt ?? market.closeAt)
                    : timeUntil(market.closeAt)
                }
              />
              <Stat icon={<TrendingUp size={14} />} label="Liquidity (b)" value={String(market.b)} />
            </div>
          </div>

          {/* Activity */}
          <div className="card p-6">
            <h3 className="font-semibold flex items-center gap-2 mb-4">
              <Activity size={16} /> Recent activity
            </h3>
            {trades.length === 0 ? (
              <p className="text-muted text-sm">No trades yet. Be the first to take a position.</p>
            ) : (
              <div className="space-y-2">
                {trades.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-sm border-b border-line/60 pb-2">
                    <span className={t.outcome === "YES" ? "text-emerald-400" : "text-no"}>
                      Bought {t.shares.toFixed(1)} {t.outcome}
                    </span>
                    <span className="text-muted">{usd(t.total)}</span>
                    <span className="text-muted">{pct(t.probAfter)}</span>
                    <span className="text-muted text-xs">{shortTime(t.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: trade panel */}
        <div className="space-y-6">
          <div className="card p-6 sticky top-20">
            <h3 className="font-semibold mb-4">Take a position</h3>

            <div className="grid grid-cols-2 gap-2 mb-4">
              <button
                onClick={() => setOutcome("YES")}
                className={`btn ${outcome === "YES" ? "bg-yes text-white" : "border border-line text-muted"}`}
              >
                YES {cents(market.probYes)}
              </button>
              <button
                onClick={() => setOutcome("NO")}
                className={`btn ${outcome === "NO" ? "bg-no text-white" : "border border-line text-muted"}`}
              >
                NO {cents(1 - market.probYes)}
              </button>
            </div>

            <label className="label">Amount (USD)</label>
            <input
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(Math.max(0, Number(e.target.value)))}
              className="input mb-2"
            />
            <div className="flex gap-2 mb-4">
              {[10, 25, 50, 100].map((v) => (
                <button key={v} onClick={() => setAmount(v)} className="chip hover:border-brand">
                  ${v}
                </button>
              ))}
            </div>

            {quote && (
              <div className="space-y-1.5 text-sm border border-line rounded-xl p-3 mb-4 bg-panel2/50">
                <Row label="Est. shares" value={quote.shares.toFixed(2)} />
                <Row label="Avg price" value={cents(quote.avgPrice)} />
                <Row label="Base cost" value={usd(quote.baseCost)} />
                <Row label="Platform fee (2%)" value={usd(quote.fee)} accent />
                <div className="border-t border-line my-1" />
                <Row label="Total charge" value={usd(quote.total)} bold />
                <Row label="Payout if win" value={usd(potentialPayout)} accentGood />
                <Row label="New probability" value={pct(quote.probAfter, 1)} />
              </div>
            )}

            <button
              onClick={() => setCheckout(true)}
              disabled={!tradable || !quote || quote.shares <= 0 || !current}
              className="btn-brand w-full"
            >
              {tradable ? `Buy ${outcome} with Square` : "Market closed"}
            </button>
            {!tradable && market.status === "pending" && (
              <p className="text-xs text-amber-400 mt-2">Awaiting admin approval before trading opens.</p>
            )}
            {!tradable && market.status !== "pending" && market.status !== "resolved" && (
              <p className="text-xs text-amber-400 mt-2">
                Trading has closed. Settlement is{" "}
                {market.resolutionMode === "oracle" ? "by oracle confirmation" : "by holder vote"}.
              </p>
            )}
          </div>

          {market.resolutionMode === "voting" && market.status !== "pending" && (
            <VotingPanel
              market={market}
              tally={tally}
              myVote={myVote}
              myVotingPower={myVotingPower}
              myShares={myShares}
              window={votingWindow}
              canVote={!!current}
              onVote={vote}
            />
          )}

          {market.resolutionMode === "oracle" && (
            <OraclePanel
              market={market}
              isAdmin={isAdmin}
              busy={oracleBusy}
              onVerify={() => oracleAction("verify")}
              onConfirm={(o) => oracleAction("confirm", o)}
            />
          )}

          {market.mint && <MintReceiptCard mint={market.mint} />}

          {isAdmin && (
            <div className="card p-6 border-brand/40">
              <h3 className="font-semibold flex items-center gap-2 mb-3">
                <ShieldCheck size={16} className="text-brand2" /> Admin controls
              </h3>
              <div className="space-y-2">
                {market.status === "pending" && (
                  <button onClick={() => adminAction("status", { status: "open" })} className="btn-ghost w-full">
                    Approve &amp; open market
                  </button>
                )}
                {market.status === "open" && (
                  <button onClick={() => adminAction("status", { status: "closed" })} className="btn-ghost w-full">
                    Close trading
                  </button>
                )}
                {market.status !== "resolved" && market.status !== "pending" && (
                  <div className="pt-1">
                    <p className="text-xs text-muted mb-2">
                      {market.status === "open" ? (
                        <>Close trading before settling — holders are still buying at live prices.</>
                      ) : (
                        <>
                          Manual override (bypasses{" "}
                          {market.resolutionMode === "oracle" ? "oracle" : "the vote"}; the standing
                          tally is recorded in the receipt):
                        </>
                      )}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => adminAction("resolve", { resolution: "YES" })}
                        disabled={market.status === "open"}
                        className="btn bg-yes text-white"
                      >
                        <CheckCircle2 size={15} /> Mint YES
                      </button>
                      <button
                        onClick={() => adminAction("resolve", { resolution: "NO" })}
                        disabled={market.status === "open"}
                        className="btn bg-no text-white"
                      >
                        <CheckCircle2 size={15} /> Mint NO
                      </button>
                    </div>
                  </div>
                )}
                {market.status === "resolved" && (
                  <p className="text-sm text-muted">Resolved as <b className="text-white">{market.resolution}</b>. Payouts settled.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {checkout && quote && (
        <SquareCheckout
          amount={quote.total}
          summary={[
            { label: "Position", value: `${quote.shares.toFixed(2)} ${outcome} shares` },
            { label: "Base cost", value: usd(quote.baseCost) },
            { label: "Platform fee", value: usd(quote.fee) },
          ]}
          onCancel={() => setCheckout(false)}
          onPaid={doTrade}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 card px-4 py-3 text-sm border-brand/50 max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="bg-panel2/50 border border-line rounded-xl p-3">
      <div className="flex items-center gap-1.5 text-muted text-xs">{icon} {label}</div>
      <div className="font-semibold mt-1">{value}</div>
    </div>
  );
}

function Row({
  label,
  value,
  bold,
  accent,
  accentGood,
}: {
  label: string;
  value: string;
  bold?: boolean;
  accent?: boolean;
  accentGood?: boolean;
}) {
  // Exactly one colour class, so an accented row cannot end up with both
  // `text-amber-400` and `text-gray-200` and have the stylesheet order decide.
  const color = accentGood ? "text-emerald-400" : accent ? "text-amber-400" : "text-gray-200";
  return (
    <div className="flex justify-between">
      <span className="text-muted">{label}</span>
      <span className={`${bold ? "font-semibold" : ""} ${color}`}>{value}</span>
    </div>
  );
}
