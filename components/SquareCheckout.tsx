"use client";
import { useState } from "react";
import { CreditCard, Lock, X, Loader2 } from "lucide-react";
import { usd } from "@/lib/format";

interface Props {
  amount: number;
  summary: { label: string; value: string }[];
  onCancel: () => void;
  onPaid: (sourceId: string) => Promise<void>;
}

// Emulates Square's Web Payments SDK card form. The "tokenized" sourceId
// is what would be returned by `await card.tokenize()` in production.
export default function SquareCheckout({ amount, summary, onCancel, onPaid }: Props) {
  const [card, setCard] = useState("4111 1111 1111 1111");
  const [exp, setExp] = useState("12/27");
  const [cvv, setCvv] = useState("123");
  const [processing, setProcessing] = useState(false);
  const [fail, setFail] = useState(false);

  const pay = async () => {
    setProcessing(true);
    // Mock tokenization: a failing card triggers the fail nonce path.
    const sourceId = fail
      ? "cnon:card-nonce-fail"
      : `cnon:card-nonce-${Math.random().toString(36).slice(2, 12)}`;
    try {
      await onPaid(sourceId);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm p-4">
      <div className="card w-full max-w-md p-6 relative">
        <button onClick={onCancel} className="absolute right-4 top-4 text-muted hover:text-white">
          <X size={18} />
        </button>
        <div className="flex items-center gap-2 mb-1">
          <CreditCard size={18} className="text-brand2" />
          <h3 className="font-semibold">Checkout</h3>
          <span className="chip ml-auto">Square Sandbox</span>
        </div>
        <p className="text-xs text-muted mb-4">
          Powered by Square (mock). No real card is charged.
        </p>

        <div className="space-y-3">
          <div>
            <label className="label">Card number</label>
            <input className="input font-mono" value={card} onChange={(e) => setCard(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Expiry</label>
              <input className="input font-mono" value={exp} onChange={(e) => setExp(e.target.value)} />
            </div>
            <div>
              <label className="label">CVV</label>
              <input className="input font-mono" value={cvv} onChange={(e) => setCvv(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="mt-4 border-t border-line pt-4 space-y-1.5 text-sm">
          {summary.map((s) => (
            <div key={s.label} className="flex justify-between text-muted">
              <span>{s.label}</span>
              <span className="text-gray-200">{s.value}</span>
            </div>
          ))}
          <div className="flex justify-between font-semibold text-base pt-1">
            <span>Total charge</span>
            <span>{usd(amount)}</span>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-muted mt-3 cursor-pointer">
          <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
          Simulate a declined card
        </label>

        <button onClick={pay} disabled={processing} className="btn-brand w-full mt-4">
          {processing ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Processing...
            </>
          ) : (
            <>
              <Lock size={15} /> Pay {usd(amount)}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
