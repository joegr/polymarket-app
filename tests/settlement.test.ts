import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { CONFIG, db, ensurePosition, getMarket, getUser, resetDb } from "../lib/store";
import { executeTrade, quote, settlePayouts, syncMarketStatus } from "../lib/market-service";
import { finalizeMarket } from "../lib/mint-service";

const evidence = { resolutionMode: "voting" as const, summary: "test" };

beforeEach(() => {
  resetDb();
  delete process.env.MINT_SERVICE_URL;
});

describe("trading", () => {
  it("fills a trade and debits the wallet by exactly the amount charged", async () => {
    const before = getUser("u_demo")!.balance;
    const result = await executeTrade({
      userId: "u_demo",
      marketId: "m_btc",
      outcome: "YES",
      budget: 50,
      sourceId: "cnon:ok",
    });
    assert.ok(result.ok, result.error);
    assert.ok(Math.abs(result.trade!.total - 50) < 1e-6);
    assert.ok(Math.abs(getUser("u_demo")!.balance - (before - result.trade!.total)) < 1e-6);
  });

  it("refuses a trade larger than the wallet balance", async () => {
    // Previously the balance was debited with no check, so any user could
    // trade an unlimited amount into a negative balance.
    const user = getUser("u_demo")!;
    user.balance = 10;
    const result = await executeTrade({
      userId: "u_demo",
      marketId: "m_btc",
      outcome: "YES",
      budget: 500,
      sourceId: "cnon:ok",
    });
    assert.equal(result.ok, false);
    assert.match(result.error!, /insufficient/i);
    assert.equal(user.balance, 10);
  });

  it("rejects non-finite and out-of-range budgets", async () => {
    for (const budget of [Number.NaN, 0, -5, CONFIG.maxTradeBudget + 1]) {
      const result = await executeTrade({
        userId: "u_demo",
        marketId: "m_btc",
        outcome: "YES",
        budget,
        sourceId: "cnon:ok",
      });
      assert.equal(result.ok, false, `budget=${budget}`);
    }
  });

  it("does not move the market when the card is declined", async () => {
    const market = getMarket("m_btc")!;
    const qBefore = market.qYes;
    const balanceBefore = getUser("u_demo")!.balance;
    const result = await executeTrade({
      userId: "u_demo",
      marketId: "m_btc",
      outcome: "YES",
      budget: 25,
      sourceId: "cnon:card-nonce-fail",
    });
    assert.equal(result.ok, false);
    assert.equal(market.qYes, qBefore);
    assert.equal(getUser("u_demo")!.balance, balanceBefore);
  });

  it("refuses trading after the close deadline, closing the market on the way", async () => {
    const market = getMarket("m_btc")!;
    market.closeAt = Date.now() - 1;
    const result = await executeTrade({
      userId: "u_demo",
      marketId: "m_btc",
      outcome: "YES",
      budget: 10,
      sourceId: "cnon:ok",
    });
    assert.equal(result.ok, false);
    syncMarketStatus(market);
    assert.equal(market.status, "closed");
  });

  it("quotes a zero fill for a non-finite budget rather than propagating NaN", () => {
    const q = quote(getMarket("m_btc")!, "YES", Number.NaN);
    assert.equal(q.shares, 0);
    assert.equal(q.total, 0);
    assert.ok(Number.isFinite(q.probAfter));
  });
});

describe("settlement", () => {
  function position(userId: string, yes: number, no: number, cost: number) {
    const pos = ensurePosition(userId, "m_btc");
    pos.yesShares = yes;
    pos.noShares = no;
    pos.costBasis = cost;
    return pos;
  }

  it("pays $1 per winning share, net of the winnings fee", () => {
    const market = getMarket("m_btc")!;
    position("u_demo", 100, 0, 60);
    const before = getUser("u_demo")!.balance;

    const payouts = settlePayouts(market, "YES");
    const expectedFee = (100 - 60) * CONFIG.winningsFeeRate;
    assert.equal(payouts.length, 1);
    assert.ok(Math.abs(payouts[0].fee - expectedFee) < 1e-9);
    assert.ok(Math.abs(getUser("u_demo")!.balance - (before + 100 - expectedFee)) < 1e-9);
  });

  it("pays nothing to the losing side and charges no fee on a loss", () => {
    const market = getMarket("m_btc")!;
    position("u_alice", 0, 50, 30);
    const before = getUser("u_alice")!.balance;
    const payouts = settlePayouts(market, "YES");
    assert.equal(payouts.length, 0);
    assert.equal(getUser("u_alice")!.balance, before);
  });

  it("clears positions so a second settlement cannot pay twice", () => {
    const market = getMarket("m_btc")!;
    const pos = position("u_demo", 100, 0, 60);
    settlePayouts(market, "YES");
    const afterFirst = getUser("u_demo")!.balance;

    assert.ok(pos.settledAt);
    assert.equal(pos.yesShares, 0);
    assert.deepEqual(settlePayouts(market, "YES"), []);
    assert.equal(getUser("u_demo")!.balance, afterFirst);
  });

  it("records realized P&L on the settled position", () => {
    const market = getMarket("m_btc")!;
    const pos = position("u_demo", 100, 0, 60);
    settlePayouts(market, "YES");
    const fee = (100 - 60) * CONFIG.winningsFeeRate;
    assert.ok(Math.abs(pos.realizedPnl! - (100 - fee - 60)) < 1e-9);
  });
});

describe("finalizeMarket", () => {
  it("mints, resolves, and pays out in one step", async () => {
    const market = getMarket("m_btc")!;
    market.status = "closed";
    ensurePosition("u_demo", market.id).yesShares = 10;

    const result = await finalizeMarket(market, "YES", evidence, "u_admin");
    assert.ok(result.ok, result.error);
    assert.equal(market.status, "resolved");
    assert.equal(market.resolution, "YES");
    assert.equal(db.chain.length, 1);
    assert.equal(result.payouts!.length, 1);
  });

  it("refuses to settle an already-resolved market", async () => {
    const market = getMarket("m_btc")!;
    await finalizeMarket(market, "YES", evidence, "u_admin");
    const second = await finalizeMarket(market, "NO", evidence, "u_admin");
    assert.equal(second.ok, false);
    assert.equal(db.chain.length, 1);
    assert.equal(market.resolution, "YES");
  });

  it("settles once when two requests race", async () => {
    // Minting is async, and the resolved-check used to happen only *before*
    // that await — so a decisive ballot and an admin override arriving together
    // both minted a block and both ran payouts.
    const market = getMarket("m_btc")!;
    market.status = "closed";
    ensurePosition("u_demo", market.id).yesShares = 10;
    const balanceBefore = getUser("u_demo")!.balance;

    const [a, b] = await Promise.all([
      finalizeMarket(market, "YES", evidence, "u_admin"),
      finalizeMarket(market, "NO", evidence, "u_admin"),
    ]);

    assert.equal([a.ok, b.ok].filter(Boolean).length, 1, "exactly one settlement should win");
    assert.equal(db.chain.length, 1);
    // Paid once: 10 winning shares less the winnings fee on the whole $10
    // (this position has a zero cost basis), not twice.
    const expected = balanceBefore + 10 - 10 * CONFIG.winningsFeeRate;
    assert.ok(Math.abs(getUser("u_demo")!.balance - expected) < 1e-9);
  });

  it("rejects an outcome that is not YES or NO", async () => {
    const market = getMarket("m_btc")!;
    const result = await finalizeMarket(market, "MAYBE" as any, evidence, "u_admin");
    assert.equal(result.ok, false);
    assert.equal(market.status !== "resolved", true);
  });
});
