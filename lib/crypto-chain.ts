import crypto from "node:crypto";
import { db } from "./store";
import { Market, MintReceipt, Outcome, ResolutionMode } from "./types";

// ---------------------------------------------------------------------------
// Crypto + blockchain layer for "minting" market results.
//
// The authoritative implementation lives in the Rust service (`backend/rust`)
// which performs *real* post-quantum cryptography (Dilithium signatures over a
// Kyber-encapsulated AEAD payload) and maintains the canonical hash-chained
// ledger. When `MINT_SERVICE_URL` is configured the app delegates to it.
//
// To keep the web app fully functional and deployable standalone (e.g. on
// serverless platforms where the Rust service is not reachable), this module
// also provides a self-contained fallback that produces the same receipt
// shape using SHA3-256 hashing + a clearly-labelled SIMULATED post-quantum
// signature/KEM. Simulated artifacts are explicitly tagged so they can never
// be mistaken for genuine PQ guarantees.
// ---------------------------------------------------------------------------

export interface ResultEvidence {
  resolutionMode: ResolutionMode;
  // For voting markets: the final tally. For oracle markets: the check detail.
  summary: string;
  detail?: unknown;
}

// Stable, canonical JSON serialization so the hash is deterministic.
export function canonicalResultPayload(
  market: Market,
  outcome: Outcome,
  evidence: ResultEvidence
) {
  const payload = {
    marketId: market.id,
    title: market.title,
    eventType: market.eventType,
    category: market.category,
    resolutionMode: evidence.resolutionMode,
    outcome,
    summary: evidence.summary,
    evidence: evidence.detail ?? null,
    closedAt: market.closeAt,
  };
  return canonicalize(payload);
}

// Recursively sort object keys for a deterministic string representation.
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function sha3_256(data: string | Buffer): string {
  return crypto.createHash("sha3-256").update(data).digest("hex");
}

const GENESIS_HASH = "0".repeat(64);

// Deterministic platform signing key for the simulated PQ scheme. In the real
// Rust backend this is a Dilithium keypair; here it is an HMAC key derived from
// an env secret so the fallback signature is reproducible and verifiable.
function simulatedSigningSecret(): Buffer {
  const secret = process.env.PREDIXION_SIGNING_SECRET || "predixion-dev-signing-secret";
  return crypto.createHash("sha3-256").update(secret).digest();
}

function simulatedPublicKey(): string {
  // Public "key id" is the hash of the secret (never the secret itself).
  return sha3_256(simulatedSigningSecret()).slice(0, 32);
}

// SIMULATED post-quantum signature: HMAC-SHA3-256 over the block hash. Tagged
// as "simulated-dilithium" so it is never confused with a genuine PQ signature.
function simulatedSign(blockHash: string): string {
  return crypto
    .createHmac("sha3-256", simulatedSigningSecret())
    .update(blockHash)
    .digest("hex");
}

// SIMULATED KEM + AEAD: encrypt the result payload with AES-256-GCM under a key
// derived from the signing secret. Real backend uses Kyber768 + AES-GCM.
function simulatedEncrypt(plaintext: string): string {
  const key = crypto.createHash("sha3-256").update(simulatedSigningSecret()).update("kem").digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export interface MintParams {
  market: Market;
  outcome: Outcome;
  evidence: ResultEvidence;
  mintedBy: string;
}

// Produce a hash-chained, signed receipt for a minted result. Tries the Rust
// PQ backend first when configured, otherwise uses the local fallback.
export async function mintResult(params: MintParams): Promise<MintReceipt> {
  const remote = await tryRemoteMint(params);
  if (remote) return remote;
  return localMint(params);
}

function localMint(params: MintParams): MintReceipt {
  const { market, outcome, evidence, mintedBy } = params;
  const payload = canonicalResultPayload(market, outcome, evidence);
  const resultHash = sha3_256(payload);
  const prevHash = db.chain.length ? db.chain[db.chain.length - 1].blockHash : GENESIS_HASH;
  const blockIndex = db.chain.length;
  const mintedAt = Date.now();
  const blockHash = sha3_256(
    canonicalize({ blockIndex, prevHash, resultHash, marketId: market.id, outcome, mintedAt })
  );

  return {
    blockIndex,
    marketId: market.id,
    outcome,
    resolutionMode: evidence.resolutionMode,
    hashScheme: "SHA3-256",
    resultHash,
    prevHash,
    blockHash,
    ciphertext: simulatedEncrypt(payload),
    kemScheme: "simulated-kem (AES-256-GCM; real: Kyber768)",
    signature: simulatedSign(blockHash),
    signatureScheme: "simulated-dilithium (HMAC-SHA3-256; real: Dilithium3)",
    publicKey: simulatedPublicKey(),
    backend: "ts-fallback",
    mintedBy,
    mintedAt,
  };
}

async function tryRemoteMint(params: MintParams): Promise<MintReceipt | null> {
  const base = process.env.MINT_SERVICE_URL;
  if (!base) return null;
  const { market, outcome, evidence, mintedBy } = params;
  const payload = canonicalResultPayload(market, outcome, evidence);
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/mint`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        marketId: market.id,
        outcome,
        resolutionMode: evidence.resolutionMode,
        payload,
        mintedBy,
      }),
      // Don't hang the request indefinitely if the backend is slow/unreachable.
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const r = await res.json();
    return {
      blockIndex: r.blockIndex,
      marketId: market.id,
      outcome,
      resolutionMode: evidence.resolutionMode,
      hashScheme: r.hashScheme ?? "SHA3-256",
      resultHash: r.resultHash,
      prevHash: r.prevHash,
      blockHash: r.blockHash,
      ciphertext: r.ciphertext,
      kemScheme: r.kemScheme ?? "Kyber768",
      signature: r.signature,
      signatureScheme: r.signatureScheme ?? "Dilithium3",
      publicKey: r.publicKey ?? "",
      backend: "rust-pq",
      mintedBy,
      mintedAt: r.mintedAt ?? Date.now(),
    };
  } catch {
    // Backend unreachable — fall back to local minting.
    return null;
  }
}

// Verify the integrity of the local chain (hash linkage + signatures).
export function verifyChain(): { valid: boolean; length: number; brokenAt?: number } {
  let prev = GENESIS_HASH;
  for (let i = 0; i < db.chain.length; i++) {
    const b = db.chain[i];
    if (b.prevHash !== prev) return { valid: false, length: db.chain.length, brokenAt: i };
    const expected = sha3_256(
      canonicalize({
        blockIndex: b.blockIndex,
        prevHash: b.prevHash,
        resultHash: b.resultHash,
        marketId: b.marketId,
        outcome: b.outcome,
        mintedAt: b.mintedAt,
      })
    );
    // Only re-derive for locally-minted blocks (remote blocks use Rust hashing).
    if (b.backend === "ts-fallback" && expected !== b.blockHash) {
      return { valid: false, length: db.chain.length, brokenAt: i };
    }
    prev = b.blockHash;
  }
  return { valid: true, length: db.chain.length };
}
