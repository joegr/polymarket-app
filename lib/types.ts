export type Role = "participant" | "admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  balance: number; // in USD cents are avoided; we use dollars as float for demo
}

export interface PricePoint {
  t: number; // timestamp ms
  prob: number; // YES probability 0..1
}

export type MarketStatus = "pending" | "open" | "closed" | "voting" | "resolved";
export type Outcome = "YES" | "NO";

// How a market's truth is decided once trading closes.
//  - "voting": share-weighted supermajority of holders (CONFIG.supermajority).
//  - "oracle": deterministic external API check confirmed by an admin.
export type ResolutionMode = "voting" | "oracle";

export type OracleProvider = "apple-sports" | "fifa" | "custom";

// Configuration for a deterministic, externally-verified market.
export interface OracleConfig {
  provider: OracleProvider;
  // Free-form selector for the external source (e.g. match id, team, event).
  query: string;
  // Optional explicit endpoint override for the verification call.
  endpoint?: string;
  // Optional human-readable expected condition used to map the API result.
  expected?: string;
}

// The result of running an oracle verification against an external source.
export interface OracleCheck {
  ranAt: number;
  provider: OracleProvider;
  source: string; // resolved URL / source label
  derivedOutcome: Outcome; // outcome the external source implies
  detail: string; // human-readable explanation
  raw: unknown; // raw payload returned by the source
  confirmedBy?: string; // admin user id who accepted the result
  confirmedAt?: number;
}

// A share-weighted vote on what a voting market's true outcome is.
export interface Vote {
  id: string;
  marketId: string;
  userId: string;
  outcome: Outcome;
  weight: number; // voting power = total shares held by the user in the market
  createdAt: number;
}

// Snapshot of the current standing of a voting market.
export interface VoteTally {
  yesWeight: number;
  noWeight: number;
  totalWeight: number; // total enfranchised share weight in the market
  castWeight: number; // weight that has actually voted
  yesPct: number; // fraction of cast weight voting YES
  noPct: number;
  leader: Outcome | null;
  leaderPct: number; // leader's fraction of TOTAL enfranchised weight
  threshold: number; // required supermajority (0..1)
  thresholdMet: boolean;
  voters: number;
}

// Immutable, hash-chained, post-quantum-signed record produced when a
// market's result is "minted" to the ledger.
export interface MintReceipt {
  blockIndex: number;
  marketId: string;
  outcome: Outcome;
  resolutionMode: ResolutionMode;
  hashScheme: string; // e.g. "SHA3-256"
  resultHash: string; // hash of the canonical result payload
  prevHash: string; // previous block hash (chain linkage)
  blockHash: string; // hash over (index, prevHash, resultHash, timestamp)
  ciphertext: string; // PQ-encrypted result payload (KEM + AEAD)
  kemScheme: string; // e.g. "Kyber768" or "simulated-kem"
  signature: string; // PQ signature over the block hash
  signatureScheme: string; // e.g. "Dilithium3" or "simulated-dilithium"
  publicKey: string; // signer public key (truncated/encoded)
  backend: "rust-pq" | "ts-fallback";
  mintedBy: string;
  mintedAt: number;
}

export interface Market {
  id: string;
  title: string;
  description: string;
  category: string;
  eventType: string; // arbitrary event class, free-form
  imageColor: string;
  createdBy: string; // user id
  createdAt: number;
  closeAt: number; // ISO ms when betting closes
  status: MarketStatus;
  resolutionMode: ResolutionMode;
  oracle?: OracleConfig; // present when resolutionMode === "oracle"
  oracleCheck?: OracleCheck; // last oracle verification result
  // LMSR state
  b: number; // liquidity parameter
  qYes: number; // outstanding YES shares
  qNo: number; // outstanding NO shares
  // accounting
  volume: number; // total $ traded (gross cost)
  feesCollected: number;
  liquiditySubsidy: number; // max LMSR loss = b*ln(2)
  resolution?: Outcome; // set when resolved
  mint?: MintReceipt; // ledger receipt produced at mint time
  history: PricePoint[];
}

export interface Position {
  id: string;
  userId: string;
  marketId: string;
  yesShares: number;
  noShares: number;
  costBasis: number; // net $ spent (incl fees)
}

export interface Trade {
  id: string;
  userId: string;
  marketId: string;
  outcome: Outcome;
  side: "buy" | "sell";
  shares: number;
  baseCost: number; // LMSR cost (can be negative on sell)
  fee: number;
  total: number; // baseCost + fee charged to user
  probBefore: number;
  probAfter: number;
  paymentId: string; // mock Square payment id
  createdAt: number;
}
