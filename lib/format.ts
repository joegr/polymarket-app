export const usd = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);

export const pct = (n: number, digits = 0) => `${(n * 100).toFixed(digits)}%`;

export const cents = (n: number) => `${Math.round(n * 100)}\u00A2`;

export function timeUntil(ms: number): string {
  const diff = ms - Date.now();
  if (diff <= 0) return "closed";
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  if (d > 0) return `${d}d ${h}h`;
  const m = Math.floor((diff % 3_600_000) / 60_000);
  return `${h}h ${m}m`;
}

export const shortTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
