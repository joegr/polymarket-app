"use client";
import { Vote as VoteIcon, Users, CheckCircle2, Info, Lock } from "lucide-react";
import type { VoteTally } from "@/lib/types";
import { shortTime } from "@/lib/format";

export interface VotingWindow {
  open: boolean;
  reason?: string;
  deadline: number;
}

export default function VotingPanel({
  market,
  tally,
  myVote,
  myVotingPower,
  myShares,
  window,
  canVote,
  onVote,
}: {
  market: any;
  tally: VoteTally | null;
  myVote: { outcome: "YES" | "NO" } | null;
  myVotingPower: number;
  myShares: number;
  window: VotingWindow | null;
  canVote: boolean;
  onVote: (o: "YES" | "NO") => void;
}) {
  if (!tally) return null;
  const resolved = market.status === "resolved";
  const quadratic = tally.scheme === "quadratic";
  const yesShare = tally.totalWeight > 0 ? tally.yesWeight / tally.totalWeight : 0;
  const noShare = tally.totalWeight > 0 ? tally.noWeight / tally.totalWeight : 0;
  const thresholdPct = `${(tally.threshold * 100).toFixed(0)}%`;
  const votingOpen = window?.open ?? false;

  return (
    <div className="card p-6">
      <h3 className="font-semibold flex items-center gap-2 mb-1">
        <VoteIcon size={16} className="text-brand2" />
        {quadratic ? "Quadratic resolution vote" : "Share-weighted resolution"}
      </h3>
      <p className="text-muted text-xs mb-4">
        {quadratic ? (
          <>
            Holders vote the true outcome with power equal to the{" "}
            <b className="text-white">square root of their shares</b>, so ten times the voice costs a
            hundred times the stake. A <b className="text-white">{thresholdPct} supermajority of all
            enfranchised power</b> mints the result to the ledger and distributes payouts.
          </>
        ) : (
          <>
            Holders vote the true outcome with power equal to their shares. A{" "}
            <b className="text-white">{thresholdPct} supermajority of all enfranchised shares</b>{" "}
            mints the result to the ledger and distributes payouts.
          </>
        )}
      </p>

      {/* Once settled the electorate has been paid out and its positions
          cleared, so a live tally would read 0/0 and imply nobody voted.
          Show the outcome instead of a bar that no longer means anything. */}
      {resolved ? (
        <div className="flex items-center gap-2 text-sm text-emerald-400">
          <CheckCircle2 size={16} /> Minted as <b>{market.resolution}</b> and paid out.
        </div>
      ) : (
        <>
      {/* Stacked weight bar with the supermajority marker */}
      <div className="relative h-7 rounded-lg overflow-hidden bg-panel2 border border-line">
        <div className="absolute inset-y-0 left-0 bg-yes/70" style={{ width: `${yesShare * 100}%` }} />
        <div className="absolute inset-y-0 right-0 bg-no/70" style={{ width: `${noShare * 100}%` }} />
        <div
          className="absolute inset-y-0 w-0.5 bg-amber-400"
          style={{ left: `${tally.threshold * 100}%` }}
          title={`${thresholdPct} threshold`}
        />
        <div className="absolute inset-0 flex items-center justify-between px-2 text-[11px] font-medium">
          <span className="text-white">YES {(yesShare * 100).toFixed(0)}%</span>
          <span className="text-white">NO {(noShare * 100).toFixed(0)}%</span>
        </div>
      </div>
      <div className="flex justify-between text-[11px] text-muted mt-1">
        <span>{tally.yesWeight.toFixed(1)} power</span>
        <span className="text-amber-400">{thresholdPct} to mint</span>
        <span>{tally.noWeight.toFixed(1)} power</span>
      </div>

      <div className="grid grid-cols-4 gap-2 mt-4 text-center text-xs">
        <Stat label="Leader" value={tally.leader ? `${tally.leader} ${(tally.leaderPct * 100).toFixed(0)}%` : "—"} />
        <Stat
          label="Turnout"
          value={`${(tally.turnout * 100).toFixed(0)}%`}
          tone={tally.quorumMet ? "good" : undefined}
        />
        <Stat label="Voters" value={String(tally.voters)} icon={<Users size={11} />} />
        {/* Gini of the power distribution: how far the electorate is from
            one-holder-decides. The quadratic transform pulls this down. */}
        <Stat label="Concentration" value={tally.concentration.toFixed(2)} />
      </div>

        <div className="mt-4 space-y-2">
          {!votingOpen && window?.reason && (
            <p className="text-xs text-amber-400 flex items-start gap-1.5">
              <Lock size={12} className="mt-0.5 shrink-0" /> {window.reason}
            </p>
          )}
          {votingOpen && window && (
            <p className="text-[11px] text-muted flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" />
              Voting closes {shortTime(window.deadline)}. If no outcome reaches {thresholdPct}, an
              admin settles the market.
            </p>
          )}

          {canVote && myVotingPower > 0 ? (
            <>
              <div className="text-xs text-muted">
                Your voting power:{" "}
                <b className="text-white">{myVotingPower.toFixed(2)}</b>
                {quadratic && <> (√{myShares.toFixed(1)} shares)</>}
                {myVote && (
                  <>
                    {" "}
                    · current ballot: <b className="text-white">{myVote.outcome}</b>
                  </>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => onVote("YES")}
                  disabled={!votingOpen}
                  className={`btn ${myVote?.outcome === "YES" ? "bg-yes text-white" : "border border-line text-muted"}`}
                >
                  Vote YES
                </button>
                <button
                  onClick={() => onVote("NO")}
                  disabled={!votingOpen}
                  className={`btn ${myVote?.outcome === "NO" ? "bg-no text-white" : "border border-line text-muted"}`}
                >
                  Vote NO
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">
              You must hold shares in this market to cast a resolution vote.
            </p>
          )}
        </div>
        </>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
  tone?: "good";
}) {
  return (
    <div className="bg-panel2/50 border border-line rounded-lg p-2">
      <div className="text-muted flex items-center justify-center gap-1">{icon} {label}</div>
      <div className={`font-semibold mt-0.5 ${tone === "good" ? "text-emerald-400" : ""}`}>{value}</div>
    </div>
  );
}
