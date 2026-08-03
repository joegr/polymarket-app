import crypto from "node:crypto";
import { db } from "./store";
import { ChainOrigin, Market, MintReceipt, Outcome, ResultEvidence } from "./types";

// ---------------------------------------------------------------------------
// Crypto + blockchain layer for "minting" market results.
//
// The authoritative implementation lives in the Rust service (`backend/rust`)
// which performs real post-quantum cryptography (ML-DSA/Dilithium3 signatures
// and ML-KEM/Kyber768 encapsulation) and maintains the canonical hash-chained
// ledger. When `MINT_SERVICE_URL` is configured the app delegates to it.
//
// To keep the web app fully functional standalone (e.g. on serverless
// platforms where the Rust service is not reachable), this module implements
// the SAME construction with classical primitives that ship with Node:
//
//   KEM       ephemeral X25519 -> static recipient key   (Rust: ML-KEM-768)
//   KDF       SHA3-256 over a length-prefixed transcript (identical in Rust)
//   AEAD      AES-256-GCM, AAD-bound to the block header (identical in Rust)
//   Signature Ed25519 over the block hash                (Rust: ML-DSA-65)
//
// Only the KEM and signature primitives differ; the framing, key schedule,
// domain separation, and what is bound into each hash are byte-for-byte the
// same design. The fallback is therefore a real, verifiable cryptosystem — it
// is simply *classical*, not post-quantum, and every receipt says so via
// `backend: "ts-fallback"` and the scheme labels.
// ---------------------------------------------------------------------------

// Domain separation tags. Every hash/KDF/signature input is prefixed with the
// tag for its purpose so a value can never be replayed in another context.
const DOMAIN_BLOCK = "predixion.block.v1";
const DOMAIN_SIG = "predixion.sig.v1";
const DOMAIN_AAD = "predixion.aad.v1";
const DOMAIN_KEM = "predixion.kem.v1";
const DOMAIN_KEY = "predixion.identity.v1";

// Wire-format version for the ciphertext envelope produced by `seal`.
const ENVELOPE_VERSION = 0x02;

const GENESIS_HASH = "0".repeat(64);

export const SIGNATURE_SCHEME = "Ed25519 (classical fallback; ML-DSA-65 in mint service)";
export const KEM_SCHEME = "X25519+SHA3-256+AES-256-GCM (classical fallback; ML-KEM-768 in mint service)";

// ---------------------------------------------------------------------------
// Canonical encodings
// ---------------------------------------------------------------------------

// Unambiguous, length-prefixed preimage builder:
//   domain ‖ 0x00 ‖ ( u32be(len) ‖ bytes ) *
// Length prefixes make concatenation injective, so no choice of field values
// can produce the same preimage as a different field list. Numbers are encoded
// as decimal strings, which the Rust implementation reproduces exactly.
export function preimage(domain: string, fields: Array<string | number | Buffer>): Buffer {
  const parts: Buffer[] = [Buffer.from(domain, "utf8"), Buffer.from([0])];
  for (const field of fields) {
    const bytes =
      Buffer.isBuffer(field) ? field : Buffer.from(typeof field === "number" ? String(field) : field, "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(bytes.length, 0);
    parts.push(len, bytes);
  }
  return Buffer.concat(parts);
}

// Recursively sort object keys for a deterministic string representation.
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function sha3_256(data: string | Buffer): string {
  return crypto.createHash("sha3-256").update(data).digest("hex");
}

function sha3_256Raw(data: Buffer): Buffer {
  return crypto.createHash("sha3-256").update(data).digest();
}

// Stable, canonical JSON serialization of the result so the hash is deterministic.
export function canonicalResultPayload(
  market: Market,
  outcome: Outcome,
  evidence: ResultEvidence
): string {
  return canonicalize({
    marketId: market.id,
    title: market.title,
    eventType: market.eventType,
    category: market.category,
    resolutionMode: evidence.resolutionMode,
    outcome,
    summary: evidence.summary,
    evidence: evidence.detail ?? null,
    closedAt: market.closeAt,
  });
}

// ---------------------------------------------------------------------------
// Node identity (deterministic from PREDIXION_SIGNING_SECRET)
// ---------------------------------------------------------------------------

// PKCS#8 DER prefixes for raw 32-byte Ed25519 / X25519 seeds. Node has no API
// for "build a key from this seed", but a PKCS#8 wrapper around the seed is
// exactly what it accepts, and the encoding for these two curves is fixed.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");

// Raw public key bytes live in the last 32 bytes of the SPKI encoding for both
// curves (12-byte header + 32-byte key).
function rawPublicKey(key: crypto.KeyObject): Buffer {
  return key.export({ type: "spki", format: "der" }).subarray(-32);
}

function seed(label: string): Buffer {
  const secret = process.env.PREDIXION_SIGNING_SECRET || "predixion-dev-signing-secret";
  return sha3_256Raw(preimage(DOMAIN_KEY, [label, secret]));
}

interface NodeIdentity {
  signPriv: crypto.KeyObject;
  signPubRaw: Buffer;
  kemPriv: crypto.KeyObject;
  kemPub: crypto.KeyObject;
  kemPubRaw: Buffer;
}

let identityCache: { secret: string | undefined; identity: NodeIdentity } | null = null;

// Derived lazily and memoised per signing secret, so tests can swap the secret.
function identity(): NodeIdentity {
  const secret = process.env.PREDIXION_SIGNING_SECRET;
  if (identityCache && identityCache.secret === secret) return identityCache.identity;

  const signPriv = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed("sign")]),
    format: "der",
    type: "pkcs8",
  });
  const kemPriv = crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, seed("kem")]),
    format: "der",
    type: "pkcs8",
  });
  const kemPub = crypto.createPublicKey(kemPriv);
  const built: NodeIdentity = {
    signPriv,
    signPubRaw: rawPublicKey(crypto.createPublicKey(signPriv)),
    kemPriv,
    kemPub,
    kemPubRaw: rawPublicKey(kemPub),
  };
  identityCache = { secret, identity: built };
  return built;
}

// Base64 of the raw Ed25519 verification key. Unlike the previous fallback
// (which published a hash of the *secret*), this is a genuine public key: any
// third party can verify a receipt's signature with it and nothing else.
export function signingPublicKey(): string {
  return identity().signPubRaw.toString("base64");
}

// ---------------------------------------------------------------------------
// AEAD envelope: ephemeral-static X25519 -> SHA3-256 KDF -> AES-256-GCM
// ---------------------------------------------------------------------------

// Key schedule. The AEAD key is bound to the full KEM transcript *and* the
// associated data, so a ciphertext resealed under a different block header
// derives a different key and cannot decrypt.
function deriveKey(ephPubRaw: Buffer, recipientPubRaw: Buffer, shared: Buffer, aad: Buffer): Buffer {
  return sha3_256Raw(preimage(DOMAIN_KEM, [ephPubRaw, recipientPubRaw, shared, aad]));
}

// Envelope: 0x02 ‖ u16be(kemLen) ‖ ephemeralPub ‖ nonce(12) ‖ ciphertext‖tag
export function seal(plaintext: string, aad: Buffer): string {
  const { kemPub, kemPubRaw } = identity();
  const eph = crypto.generateKeyPairSync("x25519");
  const ephPubRaw = rawPublicKey(eph.publicKey);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: kemPub });
  const key = deriveKey(ephPubRaw, kemPubRaw, shared, aad);

  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  const kemLen = Buffer.alloc(2);
  kemLen.writeUInt16BE(ephPubRaw.length, 0);
  return Buffer.concat([
    Buffer.from([ENVELOPE_VERSION]),
    kemLen,
    ephPubRaw,
    nonce,
    body,
    cipher.getAuthTag(),
  ]).toString("base64");
}

// Inverse of `seal`. Exposed for off-line audit/recovery of minted results and
// exercised by the test suite — an envelope nobody can open is not encryption,
// it is a hash with extra steps.
export function open(envelopeB64: string, aad: Buffer): string | null {
  try {
    const raw = Buffer.from(envelopeB64, "base64");
    if (raw.length < 3 || raw[0] !== ENVELOPE_VERSION) return null;
    const kemLen = raw.readUInt16BE(1);
    if (raw.length < 3 + kemLen + 12 + 16) return null;

    const ephPubRaw = raw.subarray(3, 3 + kemLen);
    const nonce = raw.subarray(3 + kemLen, 3 + kemLen + 12);
    const body = raw.subarray(3 + kemLen + 12, raw.length - 16);
    const tag = raw.subarray(raw.length - 16);

    const { kemPriv, kemPubRaw } = identity();
    const ephPub = crypto.createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), ephPubRaw]),
      format: "der",
      type: "spki",
    });
    const shared = crypto.diffieHellman({ privateKey: kemPriv, publicKey: ephPub });
    const key = deriveKey(ephPubRaw, kemPubRaw, shared, aad);

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    // Any tampering surfaces as a GCM tag failure — report it as "cannot open"
    // rather than throwing, so audit tooling can flag the block and continue.
    return null;
  }
}

// ---------------------------------------------------------------------------
// Block binding
//
// Everything a verifier is asked to trust is inside the block hash: the result
// hash, the chain linkage, the *ciphertext*, the schemes, the signing key, and
// who minted it. The previous implementation hashed only a subset, so a block's
// ciphertext or signer key could be swapped without breaking verification.
// ---------------------------------------------------------------------------

// Header fields available before the ciphertext exists; used as AEAD associated
// data so the envelope is cryptographically pinned to this block position.
function aadFor(h: {
  blockIndex: number;
  prevHash: string;
  resultHash: string;
  marketId: string;
  outcome: Outcome;
  resolutionMode: string;
  mintedAt: number;
}): Buffer {
  return preimage(DOMAIN_AAD, [
    h.blockIndex,
    h.prevHash,
    h.resultHash,
    h.marketId,
    h.outcome,
    h.resolutionMode,
    h.mintedAt,
  ]);
}

// Full block-header commitment. Field order is part of the format and must
// match `backend/rust/src/chain.rs::block_hash`.
export function blockHashOf(b: Omit<MintReceipt, "blockHash" | "signature">): string {
  return sha3_256(
    preimage(DOMAIN_BLOCK, [
      b.blockIndex,
      b.prevHash,
      b.resultHash,
      sha3_256(b.ciphertext),
      b.marketId,
      b.outcome,
      b.resolutionMode,
      b.kemScheme,
      b.signatureScheme,
      b.publicKey,
      b.mintedBy,
      b.mintedAt,
    ])
  );
}

function signBlockHash(blockHash: string): string {
  return crypto
    .sign(null, preimage(DOMAIN_SIG, [blockHash]), identity().signPriv)
    .toString("base64");
}

// Verify an Ed25519 receipt signature against the key carried *in the receipt*
// (not the current node key), so historical blocks stay verifiable after a key
// rotation as long as the published key list still contains the signer.
export function verifySignature(receipt: MintReceipt): boolean {
  if (receipt.backend !== "ts-fallback") return false;
  try {
    const pubRaw = Buffer.from(receipt.publicKey, "base64");
    if (pubRaw.length !== 32) return false;
    const pub = crypto.createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pubRaw]),
      format: "der",
      type: "spki",
    });
    return crypto.verify(
      null,
      preimage(DOMAIN_SIG, [receipt.blockHash]),
      pub,
      Buffer.from(receipt.signature, "base64")
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Minting
// ---------------------------------------------------------------------------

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

// The local ledger and the Rust ledger are independent chains. Local blocks
// must therefore link to the previous *local* block, not to whichever block
// happens to be last overall — otherwise toggling MINT_SERVICE_URL on and off
// permanently breaks linkage verification.
function lastBlockOf(origin: ChainOrigin): MintReceipt | undefined {
  for (let i = db.chain.length - 1; i >= 0; i--) {
    if (db.chain[i].backend === origin) return db.chain[i];
  }
  return undefined;
}

function localMint(params: MintParams): MintReceipt {
  const { market, outcome, evidence, mintedBy } = params;
  const payload = canonicalResultPayload(market, outcome, evidence);
  const resultHash = sha3_256(payload);

  const previous = lastBlockOf("ts-fallback");
  const prevHash = previous ? previous.blockHash : GENESIS_HASH;
  const blockIndex = previous ? previous.blockIndex + 1 : 0;
  const mintedAt = Date.now();

  const aad = aadFor({
    blockIndex,
    prevHash,
    resultHash,
    marketId: market.id,
    outcome,
    resolutionMode: evidence.resolutionMode,
    mintedAt,
  });

  const header = {
    blockIndex,
    marketId: market.id,
    outcome,
    resolutionMode: evidence.resolutionMode,
    hashScheme: "SHA3-256",
    resultHash,
    prevHash,
    ciphertext: seal(payload, aad),
    kemScheme: KEM_SCHEME,
    signatureScheme: SIGNATURE_SCHEME,
    publicKey: signingPublicKey(),
    backend: "ts-fallback" as const,
    mintedBy,
    mintedAt,
  };

  const blockHash = blockHashOf(header);
  return { ...header, blockHash, signature: signBlockHash(blockHash) };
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
    // The mint service is the source of truth for its own chain coordinates;
    // reject a malformed response rather than fabricating a half-valid block.
    if (typeof r?.blockIndex !== "number" || typeof r?.blockHash !== "string" || !r?.resultHash) {
      return null;
    }
    if (r.resultHash !== sha3_256(payload)) {
      // The backend hashed something other than what we sent — do not accept it.
      return null;
    }
    return {
      blockIndex: r.blockIndex,
      marketId: market.id,
      outcome,
      resolutionMode: evidence.resolutionMode,
      hashScheme: r.hashScheme ?? "SHA3-256",
      resultHash: r.resultHash,
      prevHash: r.prevHash,
      blockHash: r.blockHash,
      ciphertext: r.ciphertext ?? "",
      kemScheme: r.kemScheme ?? "ML-KEM-768 (Kyber768) + AES-256-GCM",
      signature: r.signature ?? "",
      signatureScheme: r.signatureScheme ?? "ML-DSA-65 (Dilithium3)",
      publicKey: r.publicKey ?? "",
      backend: "rust-pq",
      mintedBy,
      mintedAt: typeof r.mintedAt === "number" ? r.mintedAt : Date.now(),
    };
  } catch {
    // Backend unreachable — fall back to local minting.
    return null;
  }
}

// ---------------------------------------------------------------------------
// Chain verification
// ---------------------------------------------------------------------------

export interface ChainIntegrity {
  valid: boolean;
  length: number;
  brokenAt?: number;
  reason?: string;
  // Locally-minted blocks are fully re-derived and signature-checked here.
  verifiedLocal: number;
  // Dilithium blocks can only be verified by the Rust service (`GET /verify`);
  // this count is surfaced so the UI never implies more assurance than it has.
  unverifiedRemote: number;
}

// Verify hash linkage, header binding, and signatures. Local and remote blocks
// form separate chains, so linkage is checked per origin.
export function verifyChain(chain: MintReceipt[] = db.chain): ChainIntegrity {
  const prevByOrigin: Record<string, string> = {};
  let verifiedLocal = 0;
  let unverifiedRemote = 0;

  const fail = (i: number, reason: string): ChainIntegrity => ({
    valid: false,
    length: chain.length,
    brokenAt: i,
    reason,
    verifiedLocal,
    unverifiedRemote,
  });

  for (let i = 0; i < chain.length; i++) {
    const b = chain[i];
    const prev = prevByOrigin[b.backend] ?? GENESIS_HASH;
    if (b.prevHash !== prev) return fail(i, "chain linkage broken");

    if (b.backend === "ts-fallback") {
      if (blockHashOf(b) !== b.blockHash) return fail(i, "block header does not match its hash");
      if (!verifySignature(b)) return fail(i, "invalid signature");
      verifiedLocal++;
    } else {
      unverifiedRemote++;
    }

    prevByOrigin[b.backend] = b.blockHash;
  }

  return { valid: true, length: chain.length, verifiedLocal, unverifiedRemote };
}

// Decrypt a locally-minted receipt back to its canonical result payload. Used
// by tests and audit tooling; returns null for remote (Kyber) receipts, which
// only the Rust service holds the decapsulation key for.
export function openReceipt(receipt: MintReceipt): string | null {
  if (receipt.backend !== "ts-fallback") return null;
  return open(receipt.ciphertext, aadFor(receipt));
}
