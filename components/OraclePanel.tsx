"use client";
import { Satellite, RefreshCw, ShieldCheck, CheckCircle2 } from "lucide-react";

const PROVIDER_LABEL: Record<string, string> = {
  "apple-sports": "Apple Sports",
  fifa: "FIFA",
  custom: "Custom endpoint",
};

export default function OraclePanel({
  market,
  isAdmin,
  busy,
  onVerify,
  onConfirm,
}: {
  market: any;
  isAdmin: boolean;
  busy: boolean;
  onVerify: () => void;
  onConfirm: (outcome?: "YES" | "NO") => void;
}) {
  const oracle = market.oracle;
  const check = market.oracleCheck;
  const resolved = market.status === "resolved";
  // Confirming while people are still trading would settle the market out from
  // under the last buyer, so the server refuses it — reflect that here rather
  // than offering a button that always errors.
  const stillTrading = market.status === "open" || market.status === "pending";

  return (
    <div className="card p-6 border-brand/30">
      <h3 className="font-semibold flex items-center gap-2 mb-1">
        <Satellite size={16} className="text-brand2" /> Deterministic oracle
      </h3>
      <p className="text-muted text-xs mb-4">
        No voting. Resolves on a concrete external fact verified against{" "}
        <b className="text-white">{PROVIDER_LABEL[oracle?.provider] || oracle?.provider}</b>, then
        confirmed by an admin.
      </p>

      <div className="space-y-1.5 text-sm border border-line rounded-xl p-3 bg-panel2/50">
        <Row label="Provider" value={PROVIDER_LABEL[oracle?.provider] || oracle?.provider} />
        <Row label="Query" value={oracle?.query} />
        {oracle?.expected && <Row label="Condition" value={oracle.expected} />}
      </div>

      {check && (
        <div className="mt-3 space-y-1.5 text-sm border border-line rounded-xl p-3 bg-panel2/50">
          <Row label="Source" value={check.source} />
          <Row
            label="Derived outcome"
            value={check.derivedOutcome}
            accent={check.derivedOutcome === "YES" ? "good" : "bad"}
          />
          <Row
            label="Source type"
            value={check.live ? "live provider" : "offline stub"}
            accent={check.live ? "good" : "bad"}
          />
          <p className="text-xs text-muted pt-1">{check.detail}</p>
          {check.confirmedBy && (
            <p className="text-xs text-emerald-400 pt-1 flex items-center gap-1">
              <CheckCircle2 size={12} /> Confirmed by admin
            </p>
          )}
        </div>
      )}

      {resolved ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-emerald-400">
          <CheckCircle2 size={16} /> Minted as <b>{market.resolution}</b> via oracle.
        </div>
      ) : isAdmin ? (
        <div className="mt-4 space-y-2">
          <button onClick={onVerify} disabled={busy} className="btn-ghost w-full">
            <RefreshCw size={15} className={busy ? "animate-spin" : ""} /> Run verification
          </button>
          {stillTrading && (
            <p className="text-xs text-amber-400">
              Close trading before confirming — settling an open market would hand the last buyer a
              decided outcome at a live price.
            </p>
          )}
          {check && (
            <>
              <button
                onClick={() => onConfirm()}
                disabled={busy || stillTrading}
                className="btn-brand w-full"
              >
                <ShieldCheck size={15} /> Confirm &amp; mint {check.derivedOutcome}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => onConfirm("YES")}
                  disabled={busy || stillTrading}
                  className="btn bg-yes text-white text-xs"
                >
                  Override YES
                </button>
                <button
                  onClick={() => onConfirm("NO")}
                  disabled={busy || stillTrading}
                  className="btn bg-no text-white text-xs"
                >
                  Override NO
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted mt-4">
          Awaiting admin verification &amp; confirmation from the external source.
        </p>
      )}
    </div>
  );
}

function Row({ label, value, accent }: { label: string; value: string; accent?: "good" | "bad" }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted shrink-0">{label}</span>
      <span className={`text-right ${accent === "good" ? "text-emerald-400" : accent === "bad" ? "text-no" : "text-gray-200"}`}>
        {value}
      </span>
    </div>
  );
}
