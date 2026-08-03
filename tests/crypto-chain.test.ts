import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  blockHashOf,
  canonicalize,
  mintResult,
  open,
  openReceipt,
  preimage,
  seal,
  signingPublicKey,
  verifyChain,
  verifySignature,
} from "../lib/crypto-chain";
import { db, resetDb } from "../lib/store";
import type { Market, MintReceipt } from "../lib/types";

const market = (id = "m_test"): Market => ({
  id,
  title: "Will it resolve?",
  description: "test",
  category: "Test",
  eventType: "test",
  imageColor: "#000",
  createdBy: "u_demo",
  createdAt: 0,
  closeAt: 1_000,
  status: "closed",
  resolutionMode: "voting",
  b: 120,
  qYes: 0,
  qNo: 0,
  volume: 0,
  feesCollected: 0,
  liquiditySubsidy: 1,
  history: [],
});

const evidence = { resolutionMode: "voting" as const, summary: "test", detail: { a: 1 } };

async function mint(id = "m_test"): Promise<MintReceipt> {
  const receipt = await mintResult({ market: market(id), outcome: "YES", evidence, mintedBy: "u_admin" });
  db.chain.push(receipt);
  return receipt;
}

describe("canonical encodings", () => {
  it("serializes objects independently of key order", () => {
    assert.equal(canonicalize({ b: 1, a: [2, { d: 3, c: 4 }] }), canonicalize({ a: [2, { c: 4, d: 3 }] , b: 1 }));
  });

  it("builds injective preimages across field boundaries", () => {
    // A naive "a|b|c" join hashes ("a|b","c") and ("a","b|c") identically.
    assert.notDeepEqual(preimage("d", ["a|b", "c"]), preimage("d", ["a", "b|c"]));
  });

  it("distinguishes domains", () => {
    assert.notDeepEqual(preimage("one", ["x"]), preimage("two", ["x"]));
  });
});

describe("sealed result payloads", () => {
  it("round-trips through seal/open", () => {
    const aad = Buffer.from("header");
    assert.equal(open(seal("the payload", aad), aad), "the payload");
  });

  it("will not open under a different block header", () => {
    const sealed = seal("the payload", Buffer.from("header-for-block-3"));
    assert.equal(open(sealed, Buffer.from("header-for-block-9")), null);
  });

  it("produces a different ciphertext each time (fresh ephemeral key + nonce)", () => {
    const aad = Buffer.from("header");
    assert.notEqual(seal("same", aad), seal("same", aad));
  });
});

describe("minting", () => {
  beforeEach(() => {
    resetDb();
    delete process.env.MINT_SERVICE_URL;
  });

  it("mints a receipt whose payload can be recovered", async () => {
    const receipt = await mint();
    const payload = openReceipt(receipt);
    assert.ok(payload, "receipt should decrypt");
    assert.equal(JSON.parse(payload!).outcome, "YES");
  });

  it("publishes a real verification key, not a hash of the secret", async () => {
    const receipt = await mint();
    assert.equal(receipt.publicKey, signingPublicKey());
    assert.equal(Buffer.from(receipt.publicKey, "base64").length, 32);
    assert.ok(verifySignature(receipt));
  });

  it("chains blocks and verifies the whole ledger", async () => {
    await mint("m_a");
    await mint("m_b");
    const integrity = verifyChain();
    assert.ok(integrity.valid, integrity.reason);
    assert.equal(integrity.length, 2);
    assert.equal(integrity.verifiedLocal, 2);
    assert.equal(db.chain[1].prevHash, db.chain[0].blockHash);
  });

  it("detects a swapped ciphertext", async () => {
    // The old block hash covered only index/prev/result/market/outcome/time,
    // so re-sealing a block's payload was invisible to verification.
    await mint();
    db.chain[0].ciphertext = seal("a different result", Buffer.from("x"));
    const integrity = verifyChain();
    assert.equal(integrity.valid, false);
    assert.equal(integrity.brokenAt, 0);
  });

  it("detects a swapped signer key", async () => {
    await mint();
    db.chain[0].publicKey = Buffer.alloc(32, 7).toString("base64");
    assert.equal(verifyChain().valid, false);
  });

  it("detects a tampered outcome", async () => {
    await mint();
    db.chain[0].outcome = "NO";
    assert.equal(verifyChain().valid, false);
  });

  it("detects a forged signature", async () => {
    const receipt = await mint();
    db.chain[0].signature = Buffer.alloc(64, 1).toString("base64");
    assert.equal(verifySignature(db.chain[0]), false);
    assert.equal(verifyChain().valid, false);
    assert.equal(receipt.backend, "ts-fallback");
  });

  it("keeps local and remote chains linked independently", () => {
    // Toggling MINT_SERVICE_URL on and off interleaves two ledgers. Linking
    // local blocks to whichever block happened to be last used to break
    // verification permanently.
    const remote: MintReceipt = {
      ...({} as MintReceipt),
      blockIndex: 0,
      marketId: "m_remote",
      outcome: "YES",
      resolutionMode: "oracle",
      hashScheme: "SHA3-256",
      resultHash: "ff",
      prevHash: "0".repeat(64),
      blockHash: "abc",
      ciphertext: "",
      kemScheme: "ML-KEM-768",
      signature: "",
      signatureScheme: "ML-DSA-65",
      publicKey: "",
      backend: "rust-pq",
      mintedBy: "rust",
      mintedAt: 1,
    };
    resetDb();
    db.chain.push(remote);

    return mint("m_local").then(() => {
      const integrity = verifyChain();
      assert.ok(integrity.valid, integrity.reason);
      assert.equal(integrity.verifiedLocal, 1);
      assert.equal(integrity.unverifiedRemote, 1);
      // The local block links to genesis, not to the remote chain's tip.
      assert.equal(db.chain[1].prevHash, "0".repeat(64));
    });
  });

  it("commits every header field to the block hash", async () => {
    const receipt = await mint();
    for (const field of ["mintedBy", "kemScheme", "signatureScheme", "resolutionMode"] as const) {
      const mutated = { ...receipt, [field]: "tampered" };
      assert.notEqual(blockHashOf(mutated), receipt.blockHash, `${field} is not committed`);
    }
  });
});
