"use client";
import Link from "next/link";
import { Boxes, Lock, KeyRound, Hash, ShieldCheck } from "lucide-react";
import { shortTime } from "@/lib/format";

const trunc = (s: string, n = 18) => (s && s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

export default function MintReceiptCard({ mint }: { mint: any }) {
  if (!mint) return null;
  const classical = mint.backend === "ts-fallback";
  return (
    <div className="card p-6 border-emerald-500/30">
      <h3 className="font-semibold flex items-center gap-2 mb-1">
        <Boxes size={16} className="text-emerald-400" /> Minted to ledger · block #{mint.blockIndex}
      </h3>
      <p className="text-muted text-xs mb-4">
        Result <b className="text-white">{mint.outcome}</b> hashed, encrypted, and signed at{" "}
        {shortTime(mint.mintedAt)}.{" "}
        <span className={classical ? "text-amber-400" : "text-emerald-400"}>
          {classical
            ? "Classical fallback (X25519 + Ed25519) — verifiable, but not post-quantum"
            : "Rust post-quantum backend (ML-KEM-768 + ML-DSA-65)"}
        </span>
      </p>

      <div className="space-y-2 text-xs font-mono">
        <Field icon={<Hash size={12} />} label={`Result hash (${mint.hashScheme})`} value={trunc(mint.resultHash)} full={mint.resultHash} />
        <Field icon={<Boxes size={12} />} label="Block hash" value={trunc(mint.blockHash)} full={mint.blockHash} />
        <Field icon={<Boxes size={12} />} label="Prev hash" value={trunc(mint.prevHash)} full={mint.prevHash} />
        <Field icon={<ShieldCheck size={12} />} label={`Signature · ${mint.signatureScheme}`} value={trunc(mint.signature)} full={mint.signature} />
        <Field icon={<KeyRound size={12} />} label="Signer key" value={trunc(mint.publicKey)} full={mint.publicKey} />
        <Field icon={<Lock size={12} />} label={`Ciphertext · ${mint.kemScheme}`} value={trunc(mint.ciphertext)} full={mint.ciphertext} />
      </div>

      <Link href="/chain" className="btn-ghost w-full mt-4 text-sm">
        View on ledger explorer
      </Link>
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
