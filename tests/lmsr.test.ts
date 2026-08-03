import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cost, liquiditySubsidy, priceYes, sharesForBudget, tradeCost } from "../lib/lmsr";

const state = (qYes: number, qNo: number, b = 120) => ({ b, qYes, qNo });

describe("LMSR", () => {
  it("prices a balanced book at 50/50", () => {
    assert.equal(priceYes(state(0, 0)), 0.5);
  });

  it("keeps probabilities in (0,1) at extreme inventories", () => {
    for (const q of [1e3, 1e6, 1e12]) {
      const up = priceYes(state(q, 0));
      const down = priceYes(state(0, q));
      assert.ok(up > 0 && up <= 1, `p=${up}`);
      assert.ok(down >= 0 && down < 1, `p=${down}`);
      assert.ok(Number.isFinite(up) && Number.isFinite(down));
    }
  });

  it("has a convex, strictly increasing cost in shares bought", () => {
    const s = state(10, -5);
    const c1 = tradeCost(s, "YES", 10);
    const c2 = tradeCost(s, "YES", 20);
    assert.ok(c2 > c1);
    // Convexity: the second 10 shares cost more than the first 10.
    assert.ok(c2 - c1 > c1);
  });

  it("inverts cost: sharesForBudget spends the budget it was given", () => {
    const s = state(40, -10);
    for (const budget of [1, 25, 500, 5000]) {
      const shares = sharesForBudget(s, "YES", budget);
      assert.ok(Math.abs(tradeCost(s, "YES", shares) - budget) < 1e-6, `budget=${budget}`);
    }
  });

  it("buys nothing for a non-positive or non-finite budget", () => {
    const s = state(0, 0);
    assert.equal(sharesForBudget(s, "YES", 0), 0);
    assert.equal(sharesForBudget(s, "YES", -10), 0);
    assert.equal(sharesForBudget(s, "YES", Number.NaN), 0);
  });

  it("bounds market-maker loss at b*ln(2)", () => {
    const b = 120;
    const s = state(0, 0, b);
    // Worst case: the market resolves YES after a very large YES purchase. The
    // maker pays out $1/share and keeps the cost paid in.
    const shares = 100_000;
    const paidIn = tradeCost(s, "YES", shares);
    const loss = shares - paidIn;
    assert.ok(loss <= liquiditySubsidy(b) + 1e-6, `loss=${loss} subsidy=${liquiditySubsidy(b)}`);
  });

  it("is numerically stable where a naive exp() would overflow", () => {
    // qYes/b = 1000 overflows Math.exp; the max-shifted form must not.
    assert.ok(Number.isFinite(cost(state(120_000, 0))));
    assert.ok(Number.isFinite(priceYes(state(120_000, 0))));
  });
});
