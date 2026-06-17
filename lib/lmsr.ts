// Logarithmic Market Scoring Rule (LMSR) — binary market (YES/NO)
//
// Cost function: C(qYes, qNo) = b * ln( e^(qYes/b) + e^(qNo/b) )
// Instantaneous price (probability) of YES:
//   p_yes = e^(qYes/b) / ( e^(qYes/b) + e^(qNo/b) )
// Cost to move from state q to q': C(q') - C(q)

export interface LmsrState {
  b: number;
  qYes: number;
  qNo: number;
}

// Numerically stable cost function.
export function cost(s: LmsrState): number {
  const a = s.qYes / s.b;
  const c = s.qNo / s.b;
  const m = Math.max(a, c);
  return s.b * (m + Math.log(Math.exp(a - m) + Math.exp(c - m)));
}

// YES probability in [0,1].
export function priceYes(s: LmsrState): number {
  const a = s.qYes / s.b;
  const c = s.qNo / s.b;
  const m = Math.max(a, c);
  const ea = Math.exp(a - m);
  const ec = Math.exp(c - m);
  return ea / (ea + ec);
}

export function priceNo(s: LmsrState): number {
  return 1 - priceYes(s);
}

// Cost (can be negative for a sell) to buy `shares` of `outcome`.
// `shares` may be negative to represent a sell.
export function tradeCost(
  s: LmsrState,
  outcome: "YES" | "NO",
  shares: number
): number {
  const before = cost(s);
  const next: LmsrState = {
    b: s.b,
    qYes: s.qYes + (outcome === "YES" ? shares : 0),
    qNo: s.qNo + (outcome === "NO" ? shares : 0),
  };
  return cost(next) - before;
}

// Given a USD budget, solve for the number of shares of `outcome` that the
// budget buys (excluding fees) via binary search on the convex cost function.
export function sharesForBudget(
  s: LmsrState,
  outcome: "YES" | "NO",
  budget: number
): number {
  if (budget <= 0) return 0;
  let lo = 0;
  let hi = 1;
  // expand hi until cost exceeds budget
  while (tradeCost(s, outcome, hi) < budget && hi < 1e9) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (tradeCost(s, outcome, mid) < budget) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Maximum loss the market maker can sustain = b * ln(2) for a binary market.
export function liquiditySubsidy(b: number): number {
  return b * Math.log(2);
}
