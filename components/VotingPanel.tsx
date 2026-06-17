"use client";
import { Vote as VoteIcon, Users, CheckCircle2 } from "lucide-react";

interface Tally {
  yesWeight: number;
  noWeight: number;
  totalWeight: number;
  castWeight: number;
  yesPct: number;
  noPct: number;
  leader: "YES" | "NO" | null;
  leaderPct: number;
  threshold: number;
  thresholdMet: boolean;
  voters: number;
}

export default function VotingPanel({
  market,
  tally,
  myVote,
  myVotingPower,
  canVote,
  onVote,
}: {
  market: any;
  tally: Tally | null;
  myVote: { outcome: "YES" | "NO" } | null;
  myVotingPower: number;
  canVote: boolean;
  onVote: (o: "YES" | "NO") => void;
}) {
  if (!tally) return null;
  const resolved = market.status === "resolved";
  const yesShare = tally.totalWeight > 0 ? tally.yesWeight / tally.totalWeight : 0;
  const noShare = tally.totalWeight > 0 ? tally.noWeight / tally.totalWeight : 0;
  const thresholdPct = `${(tally.threshold * 100).toFixed(0)}%`;

  return (
    <div className="card p-6">
      <h3 className="font-semibold flex items-center gap-2 mb-1">
        <VoteIcon size={16} className="text-brand2" /> Share-weighted resolution
      </h3>
      <p className="text-muted text-xs mb-4">
        Holders vote the true outcome with voting power equal to their shares. A{" "}
        <b className="text-white">{thresholdPct} supermajority of all enfranchised shares</b> mints
        the result to the ledger and distributes payouts.
      </p>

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
        <span>{tally.yesWeight.toFixed(1)} shares</span>
        <span className="text-amber-400">{thresholdPct} to mint</span>
        <span>{tally.noWeight.toFixed(1)} shares</span>
      </div>

      <div className="grid grid-cols-3 gap-2 mt-4 text-center text-xs">
        <Stat label="Leader" value={tally.leader ? `${tally.leader} ${(tally.leaderPct * 100).toFixed(0)}%` : "—"} />
        <Stat label="Turnout" value={`${tally.totalWeight > 0 ? ((tally.castWeight / tally.totalWeight) * 100).toFixed(0) : 0}%`} />
        <Stat label="Voters" value={String(tally.voters)} icon={<Users size={11} />} />
      </div>

      {resolved ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-emerald-400">
          <CheckCircle2 size={16} /> Minted as <b>{market.resolution}</b> by supermajority.
        </div>
      ) : (
        <div className="mt-4">
          {canVote && myVotingPower > 0 ? (
            <>
              <div className="text-xs text-muted mb-2">
                Your voting power: <b className="text-white">{myVotingPower.toFixed(2)} shares</b>
                {myVote && <> · current ballot: <b className="text-white">{myVote.outcome}</b></>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => onVote("YES")}
                  className={`btn ${myVote?.outcome === "YES" ? "bg-yes text-white" : "border border-line text-muted"}`}
                >
                  Vote YES
                </button>
                <button
                  onClick={() => onVote("NO")}
                  className={`btn ${myVote?.outcome === "NO" ? "bg-no text-white" : "border border-line text-muted"}`}
                >
                  Vote NO
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs text-amber-400">
              You must hold shares in this market to cast a resolution vote.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="bg-panel2/50 border border-line rounded-lg p-2">
      <div className="text-muted flex items-center justify-center gap-1">{icon} {label}</div>
      <div className="font-semibold mt-0.5">{value}</div>
    </div>
  );
}
