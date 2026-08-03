"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Boxes, ShieldCheck, ShieldAlert, Lock, Hash, KeyRound, Link2 } from "lucide-react";
import { shortTime } from "@/lib/format";

const trunc = (s: string, n = 14) => (s && s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

export default function ChainPage() {
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/chain", { cache: "no-store" });
    setData(await res.json());
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  if (!data) return <p className="text-muted">Loading ledger…</p>;
  const { integrity, blocks } = data;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Boxes size={22} className="text-brand2" /> Result Ledger
          </h1>
          <p className="text-muted text-sm mt-1">
            Append-only, hash-chained record of every minted market result. Each block commits to
            its ciphertext, schemes, and signer, and is signed over that commitment.
          </p>
        </div>
        <div
          className={`chip ${integrity.valid ? "text-emerald-400 border-emerald-500/40" : "text-no border-no/40"}`}
        >
          {integrity.valid ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
          {integrity.valid
            ? "Chain verified"
            : `Broken at block ${integrity.brokenAt}: ${integrity.reason}`}{" "}
          · {integrity.length} blocks
        </div>
      </div>

      {/* Be explicit about what this page did and did not check. Dilithium
          signatures can only be verified by the Rust service, so claiming a
          blanket "verified" over remote blocks would be overstating it. */}
      <p className="text-xs text-muted">
        {integrity.verifiedLocal} block{integrity.verifiedLocal === 1 ? "" : "s"} re-derived and
        signature-checked in-process.
        {integrity.unverifiedRemote > 0 && (
          <>
            {" "}
            {integrity.unverifiedRemote} post-quantum block
            {integrity.unverifiedRemote === 1 ? "" : "s"} were minted by the Rust service — verify
            those with <code className="text-gray-300">GET /verify</code> on the mint service (or{" "}
            <code className="text-gray-300">make verify-chain</code>).
          </>
        )}
      </p>

      {blocks.length === 0 ? (
        <div className="card p-8 text-center text-muted">
          No results minted yet. Resolve a market by quadratic supermajority vote or oracle
          confirmation to append the first block.
        </div>
      ) : (
        <div className="space-y-3">
          {[...blocks].reverse().map((b: any) => (
            <div key={b.blockIndex} className="card p-5">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-9 h-9 rounded-lg bg-panel2 grid place-items-center font-bold text-brand2">
                    #{b.blockIndex}
                  </span>
                  <div>
                    <Link href={`/market/${b.marketId}`} className="font-semibold hover:text-brand2">
                      {b.marketTitle}
                    </Link>
                    <div className="text-xs text-muted">{shortTime(b.mintedAt)} · {b.resolutionMode}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`chip ${b.outcome === "YES" ? "text-emerald-400 border-emerald-500/40" : "text-no border-no/40"}`}>
                    {b.outcome}
                  </span>
                  <span
                    className={`chip ${b.backend === "rust-pq" ? "text-emerald-400 border-emerald-500/40" : "text-amber-400 border-amber-500/40"}`}
                    title={
                      b.backend === "rust-pq"
                        ? "ML-KEM-768 + ML-DSA-65 in the Rust mint service"
                        : "Classical X25519 + Ed25519 fallback — real cryptography, but not post-quantum"
                    }
                  >
                    {b.backend === "rust-pq" ? "post-quantum" : "classical fallback"}
                  </span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-2 text-xs font-mono">
                <Field icon={<Hash size={12} />} label={`Result (${b.hashScheme})`} value={trunc(b.resultHash)} full={b.resultHash} />
                <Field icon={<Boxes size={12} />} label="Block hash" value={trunc(b.blockHash)} full={b.blockHash} />
                <Field icon={<Link2 size={12} />} label="Prev hash" value={trunc(b.prevHash)} full={b.prevHash} />
                <Field icon={<ShieldCheck size={12} />} label={b.signatureScheme} value={trunc(b.signature)} full={b.signature} />
                <Field icon={<KeyRound size={12} />} label="Signer key" value={trunc(b.publicKey)} full={b.publicKey} />
                <Field icon={<Lock size={12} />} label={b.kemScheme} value={trunc(b.ciphertext)} full={b.ciphertext} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({ icon, label, value, full }: { icon: React.ReactNode; label: string; value: string; full?: string }) {
  return (
    <div className="border border-line rounded-lg p-2 bg-panel2/50">
      <div className="flex items-center gap-1 text-muted text-[10px] uppercase tracking-wide mb-0.5">
        {icon} {label}
      </div>
      <div className="text-gray-200 break-all" title={full}>{value}</div>
    </div>
  );
}
