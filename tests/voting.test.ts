import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { CONFIG, db, ensurePosition, getMarket, resetDb } from "../lib/store";
import {
  castVote,
  computeTally,
  concentration,
  powerOf,
  totalEnfranchised,
  votingPower,
} from "../lib/voting-service";
import type { Market } from "../lib/types";

// A closed voting market with a whale and four small holders. Under linear
// weighting the whale alone clears a 60% supermajority; under quadratic
// weighting they do not.
function scenario(whaleShares = 900, smallShares = 100): Market {
  resetDb();
  delete process.env.MINT_SERVICE_URL;
  const market = getMarket("m_btc")!;
  market.status = "closed";
  market.closeAt = Date.now() - 1_000;

  const whale = ensurePosition("u_whale", market.id);
  whale.yesShares = whaleShares;
  whale.costBasis = whaleShares;
  db.users.push({ id: "u_whale", name: "Whale", email: "w@x", role: "participant", balance: 0 });

  for (let i = 0; i < 4; i++) {
    const id = `u_small${i}`;
    db.users.push({ id, name: id, email: `${id}@x`, role: "participant", balance: 0 });
    const pos = ensurePosition(id, market.id);
    pos.noShares = smallShares;
    pos.costBasis = smallShares;
  }
  return market;
}

describe("quadratic voting power", () => {
  it("is the square root of shares", () => {
    assert.equal(powerOf(100, "quadratic"), 10);
    assert.equal(powerOf(0, "quadratic"), 0);
    assert.equal(powerOf(-5, "quadratic"), 0);
    assert.equal(powerOf(100, "linear"), 100);
  });

  it("prices influence quadratically: 10x the voice costs 100x the stake", () => {
    const cheap = powerOf(100, "quadratic");
    const loud = powerOf(10_000, "quadratic");
    assert.equal(loud / cheap, 10);
  });

  it("flattens a whale-dominated electorate", () => {
    scenario();
    const linear = concentration([900, 100, 100, 100, 100]);
    const quadratic = concentration([900, 100, 100, 100, 100].map((s) => Math.sqrt(s)));
    assert.ok(quadratic < linear, `quadratic=${quadratic} linear=${linear}`);
  });
});

describe("a whale cannot unilaterally settle a quadratic market", () => {
  beforeEach(() => {
    CONFIG.votingScheme = "quadratic";
  });

  it("denies a lone whale the supermajority", async () => {
    const market = scenario(); // whale 900 shares vs 4 x 100
    // Whale power = 30; total = 30 + 4*10 = 70. 30/70 = 43% < 60%.
    assert.equal(votingPower(market.id, "u_whale"), 30);
    assert.ok(Math.abs(totalEnfranchised(market) - 70) < 1e-9);

    const result = await castVote(market.id, "u_whale", "YES");
    assert.ok(result.ok, result.error);
    assert.equal(result.minted, false);
    assert.equal(getMarket(market.id)!.status, "voting");
    assert.ok(result.tally!.leaderPct < CONFIG.supermajority);
  });

  it("but the same whale settles it alone under linear weighting", async () => {
    CONFIG.votingScheme = "linear";
    const market = scenario();
    // Whale power = 900; total = 1300. 900/1300 = 69% >= 60%.
    const result = await castVote(market.id, "u_whale", "YES");
    assert.ok(result.ok, result.error);
    assert.equal(result.minted, true);
    assert.equal(getMarket(market.id)!.resolution, "YES");
  });

  it("settles when the small holders agree with each other", async () => {
    const market = scenario();
    // Four small holders = 40 of 70 power = 57%, still short.
    for (let i = 0; i < 4; i++) {
      const r = await castVote(market.id, `u_small${i}`, "NO");
      assert.ok(r.ok, r.error);
    }
    assert.equal(getMarket(market.id)!.status, "voting");

    // The whale joining them clears it: 70/70.
    const final = await castVote(market.id, "u_whale", "NO");
    assert.equal(final.minted, true);
    assert.equal(getMarket(market.id)!.resolution, "NO");
  });
});

describe("the electorate is frozen before it decides", () => {
  beforeEach(() => {
    CONFIG.votingScheme = "quadratic";
  });

  it("refuses ballots while trading is still open", async () => {
    const market = scenario();
    market.status = "open";
    market.closeAt = Date.now() + 60_000;
    const result = await castVote(market.id, "u_whale", "YES");
    assert.equal(result.ok, false);
    assert.match(result.error!, /trading closes/i);
  });

  it("auto-closes a market whose deadline has passed, then accepts ballots", async () => {
    const market = scenario();
    market.status = "open";
    market.closeAt = Date.now() - 1;
    const result = await castVote(market.id, "u_whale", "YES");
    assert.ok(result.ok, result.error);
  });

  it("refuses ballots after the voting window expires", async () => {
    const market = scenario();
    market.closeAt = Date.now() - CONFIG.votingWindowMs - 1;
    const result = await castVote(market.id, "u_whale", "YES");
    assert.equal(result.ok, false);
    assert.match(result.error!, /window has expired/i);
  });

  it("requires a position to vote", async () => {
    const market = scenario();
    const result = await castVote(market.id, "u_demo", "YES");
    assert.equal(result.ok, false);
    assert.match(result.error!, /hold shares/i);
  });
});

describe("ballots carry no stale weight", () => {
  it("re-derives power from the holder's live position at tally time", async () => {
    CONFIG.votingScheme = "quadratic";
    const market = scenario();
    await castVote(market.id, "u_whale", "YES");
    assert.equal(computeTally(market).yesWeight, 30);

    // Shrink the whale's position after the ballot was cast. The old
    // implementation stored `weight` on the vote and kept counting 30.
    db.positions.find((p) => p.userId === "u_whale")!.yesShares = 100;
    assert.equal(computeTally(market).yesWeight, 10);
  });

  it("drops ballots from holders who have fully exited", async () => {
    CONFIG.votingScheme = "quadratic";
    const market = scenario();
    await castVote(market.id, "u_whale", "YES");
    db.positions.find((p) => p.userId === "u_whale")!.yesShares = 0;
    const tally = computeTally(market);
    assert.equal(tally.yesWeight, 0);
    assert.equal(tally.voters, 0);
  });

  it("replaces rather than duplicates a re-cast ballot", async () => {
    CONFIG.votingScheme = "quadratic";
    const market = scenario();
    await castVote(market.id, "u_whale", "YES");
    await castVote(market.id, "u_whale", "NO");
    const tally = computeTally(market);
    assert.equal(tally.voters, 1);
    assert.equal(tally.yesWeight, 0);
    assert.equal(tally.noWeight, 30);
  });
});

describe("tally reporting", () => {
  it("measures the supermajority against total power, so abstention raises the bar", async () => {
    CONFIG.votingScheme = "quadratic";
    const market = scenario();
    await castVote(market.id, "u_small0", "YES");
    const tally = computeTally(market);
    // 100% of ballots cast are YES, but only 10/70 of the electorate voted.
    assert.equal(tally.yesPct, 1);
    assert.ok(Math.abs(tally.leaderPct - 10 / 70) < 1e-9);
    assert.equal(tally.thresholdMet, false);
    assert.equal(tally.quorumMet, false);
    assert.equal(tally.decisive, false);
  });
});
