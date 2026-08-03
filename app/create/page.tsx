"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlusCircle, Info } from "lucide-react";
import { useUser } from "@/components/UserProvider";

const CATEGORIES = ["Crypto", "Politics", "Tech", "Sports", "Economics", "Culture", "Science"];
// Mirrors CONFIG.minB / CONFIG.maxB. The server clamps regardless; this keeps
// the form from proposing a value it knows will be adjusted.
const MIN_B = 20;
const MAX_B = 5000;
const PROVIDERS = [
  { value: "apple-sports", label: "Apple Sports" },
  { value: "fifa", label: "FIFA" },
  { value: "custom", label: "Custom endpoint" },
];

export default function CreatePage() {
  const router = useRouter();
  const { current, actorHeaders } = useUser();
  const [form, setForm] = useState({
    title: "",
    description: "",
    category: "Crypto",
    eventType: "",
    closeAt: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16),
    b: 120,
    initialProb: 50,
    resolutionMode: "voting" as "voting" | "oracle",
    oracleProvider: "apple-sports",
    oracleQuery: "",
    oracleExpected: "",
    oracleEndpoint: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    const res = await fetch("/api/markets", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...actorHeaders() },
      body: JSON.stringify({
        title: form.title,
        description: form.description,
        category: form.category,
        eventType: form.eventType || form.category,
        closeAt: form.closeAt,
        b: form.b,
        initialProb: form.initialProb / 100,
        resolutionMode: form.resolutionMode,
        oracle:
          form.resolutionMode === "oracle"
            ? {
                provider: form.oracleProvider,
                query: form.oracleQuery,
                expected: form.oracleExpected,
                endpoint: form.oracleEndpoint || undefined,
              }
            : undefined,
        createdBy: current?.id,
      }),
    });
    setSubmitting(false);
    if (!res.ok) {
      // A rejected submission used to leave the form silently unchanged.
      const body = await res.json().catch(() => ({}));
      setError(body.error || "Could not submit this market.");
      return;
    }
    const m = await res.json();
    setDone(true);
    setTimeout(() => router.push(`/market/${m.id}`), 1200);
  };

  const issues: string[] = [];
  if (form.title.trim().length <= 8) issues.push("Question must be at least 9 characters.");
  if (form.description.trim().length <= 10)
    issues.push("Resolution criteria must be at least 11 characters.");
  if (form.resolutionMode === "oracle" && form.oracleQuery.trim().length === 0)
    issues.push("Oracle markets need a query / selector.");
  if (form.resolutionMode === "oracle" && form.oracleProvider === "custom" && !form.oracleEndpoint.trim())
    issues.push("Custom oracle markets need an endpoint URL.");
  if (new Date(form.closeAt).getTime() - Date.now() < 5 * 60_000)
    issues.push("Close time must be at least 5 minutes from now.");
  if (!current) issues.push("Select an identity in the header to submit.");
  const valid = issues.length === 0;

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <PlusCircle size={22} className="text-brand2" /> Submit an event
        </h1>
        <p className="text-muted mt-1 text-sm">
          Propose any yes/no question. It enters a <b>pending</b> queue and goes live once an admin
          approves it.
        </p>
      </div>

      <div className="card p-6 space-y-4">
        <div>
          <label className="label">Question</label>
          <input
            className="input"
            placeholder="Will ... happen by ...?"
            value={form.title}
            onChange={(e) => update("title", e.target.value)}
          />
        </div>

        <div>
          <label className="label">Resolution criteria</label>
          <textarea
            className="input min-h-[100px]"
            placeholder="Describe exactly how this market resolves YES, and the trusted source."
            value={form.description}
            onChange={(e) => update("description", e.target.value)}
          />
        </div>

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="label">Category</label>
            <select className="input" value={form.category} onChange={(e) => update("category", e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Event type</label>
            <input
              className="input"
              placeholder="e.g. match-result"
              value={form.eventType}
              onChange={(e) => update("eventType", e.target.value)}
            />
          </div>
          <div>
            <label className="label">Closes at</label>
            <input
              type="datetime-local"
              className="input"
              value={form.closeAt}
              onChange={(e) => update("closeAt", e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="label">Resolution method</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => update("resolutionMode", "voting")}
              className={`btn text-left flex-col items-start h-auto py-2.5 ${form.resolutionMode === "voting" ? "bg-panel2 border border-brand" : "border border-line text-muted"}`}
            >
              <span className="font-semibold text-white text-sm">Supermajority vote</span>
              <span className="text-xs text-muted">Holders ratify the result with 60% of voting shares.</span>
            </button>
            <button
              type="button"
              onClick={() => update("resolutionMode", "oracle")}
              className={`btn text-left flex-col items-start h-auto py-2.5 ${form.resolutionMode === "oracle" ? "bg-panel2 border border-brand" : "border border-line text-muted"}`}
            >
              <span className="font-semibold text-white text-sm">Deterministic oracle</span>
              <span className="text-xs text-muted">Verified via Apple Sports / FIFA + admin confirm.</span>
            </button>
          </div>
        </div>

        {form.resolutionMode === "oracle" && (
          <div className="grid sm:grid-cols-3 gap-4 border border-line rounded-xl p-3 bg-panel2/40">
            <div>
              <label className="label">Provider</label>
              <select className="input" value={form.oracleProvider} onChange={(e) => update("oracleProvider", e.target.value)}>
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Query / selector</label>
              <input
                className="input"
                placeholder="e.g. ARG, LAL, match id"
                value={form.oracleQuery}
                onChange={(e) => update("oracleQuery", e.target.value)}
              />
            </div>
            <div>
              <label className="label">Expected condition</label>
              <input
                className="input"
                placeholder="e.g. Argentina win / draw / do not lose"
                value={form.oracleExpected}
                onChange={(e) => update("oracleExpected", e.target.value)}
              />
            </div>
            {form.oracleProvider === "custom" && (
              <div className="sm:col-span-3">
                <label className="label">Endpoint URL</label>
                <input
                  className="input"
                  placeholder="https://example.com/results"
                  value={form.oracleEndpoint}
                  onChange={(e) => update("oracleEndpoint", e.target.value)}
                />
              </div>
            )}
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Starting probability: {form.initialProb}%</label>
            <input
              type="range"
              min={5}
              max={95}
              value={form.initialProb}
              onChange={(e) => update("initialProb", Number(e.target.value))}
              className="w-full accent-brand"
            />
          </div>
          <div>
            <label className="label">Liquidity (b) — higher = deeper book</label>
            <input
              type="number"
              min={MIN_B}
              max={MAX_B}
              className="input"
              value={form.b}
              onChange={(e) => update("b", Number(e.target.value))}
            />
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs text-muted bg-panel2/50 border border-line rounded-xl p-3">
          <Info size={14} className="mt-0.5 shrink-0" />
          <span>
            The LMSR market maker seeds the book at your starting probability. Max platform exposure
            (liquidity subsidy) for this market is <b>${(form.b * Math.log(2)).toFixed(2)}</b>.
          </span>
        </div>

        {!valid && (
          <ul className="text-xs text-amber-400 space-y-1 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
            {issues.map((i) => (
              <li key={i}>• {i}</li>
            ))}
          </ul>
        )}

        {error && (
          <p className="text-xs text-no bg-no/10 border border-no/30 rounded-xl p-3">{error}</p>
        )}

        <button onClick={submit} disabled={!valid || submitting || done} className="btn-brand w-full">
          {done ? "Submitted! Redirecting..." : submitting ? "Submitting..." : "Submit for review"}
        </button>
      </div>
    </div>
  );
}
