export type Role = "participant" | "admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  balance: number; // in USD cents are avoided; we use dollars as float for demo
}

// The shape of a user that is safe to hand to any client. `/api/users` powers
// the demo identity switcher, so it must not leak email addresses or the
// balances of other participants.
export interface PublicUser {
  id: string;
  name: string;
  role: Role;
}

export interface PricePoint {
  t: number; // timestamp ms
  prob: number; // YES probability 0..1
}

export type MarketStatus = "pending" | "open" | "closed" | "voting" | "resolved";
export type Outcome = "YES" | "NO";

// How a market's truth is decided once trading closes.
//  - "voting": quadratic, share-derived vote of holders (see voting-service).
//  - "oracle": deterministic external API check confirmed by an admin.
export type ResolutionMode = "voting" | "oracle";

// How a holder's shares translate into voting power.
//  - "quadratic": power = sqrt(shares). Cost of influence grows with its
//    square, so a holder with 100x the stake gets 10x the voice. This is the
//    standard quadratic-voting property: it prices intensity of preference
//    without letting the largest holder unilaterally decide the outcome.
//  - "linear": power = shares. One-share-one-vote; kept for comparison and
//    for markets that deliberately want stake-proportional control.
export type VotingScheme = "quadratic" | "linear";

export type OracleProvider = "apple-sports" | "fifa" | "custom";

// Which ledger a receipt belongs to. Local and remote receipts form separate
// hash chains and are verified independently.
export type ChainOrigin = "rust-pq" | "ts-fallback";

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
  live: boolean; // true when a real provider answered, false for the stub
  confirmedBy?: string; // admin user id who accepted the result
  confirmedAt?: number;
}

// A holder's ballot on what a voting market's true outcome is. Weight is not
// stored: it is derived from the holder's position at tally time so a ballot
// can never carry stale voting power (see voting-service.ts).
export interface Vote {
  id: string;
  marketId: string;
  userId: string;
  outcome: Outcome;
  createdAt: number;
}

// A single holder's contribution to the tally.
export interface VoterWeight {
  userId: string;
  shares: number; // raw shares held (YES + NO)
  power: number; // voting power after the scheme transform
  outcome: Outcome;
}

// Snapshot of the current standing of a voting market.
export interface VoteTally {
  scheme: VotingScheme;
  yesWeight: number; // voting power cast for YES
  noWeight: number;
  totalWeight: number; // total enfranchised voting power in the market
  castWeight: number; // voting power that has actually voted
  turnout: number; // castWeight / totalWeight
  quorum: number; // required turnout before a result can mint (0..1)
  quorumMet: boolean;
  yesPct: number; // fraction of cast power voting YES
  noPct: number;
  leader: Outcome | null;
  leaderPct: number; // leader's fraction of TOTAL enfranchised power
  threshold: number; // required supermajority (0..1)
  thresholdMet: boolean;
  // True only when the market may actually be settled by this tally.
  decisive: boolean;
  voters: number;
  // Gini-style concentration of voting power (0 = perfectly equal, 1 = one
  // holder controls everything). Surfaced so the effect of the quadratic
  // transform on whale dominance is visible rather than merely asserted.
  concentration: number;
}

// Immutable, hash-chained, signed record produced when a market's result is
// "minted" to the ledger.
export interface MintReceipt {
  blockIndex: number;
  marketId: string;
  outcome: Outcome;
  resolutionMode: ResolutionMode;
  hashScheme: string; // e.g. "SHA3-256"
  resultHash: string; // hash of the canonical result payload
  prevHash: string; // previous block hash on this origin's chain
  blockHash: string; // hash over the FULL block header (incl. ciphertext)
  ciphertext: string; // KEM-encapsulated, AEAD-sealed result payload
  kemScheme: string; // e.g. "ML-KEM-768 ..." or the classical fallback
  signature: string; // signature over the block hash
  signatureScheme: string; // e.g. "ML-DSA-65 (Dilithium3)" or "Ed25519 ..."
  publicKey: string; // signer's public key (base64) — verifiable by anyone
  backend: ChainOrigin;
  mintedBy: string;
  mintedAt: number;
}

// Evidence bundled into the signed result payload explaining *why* a market
// settled the way it did.
export interface ResultEvidence {
  resolutionMode: ResolutionMode;
  // For voting markets: the final tally. For oracle markets: the check detail.
  summary: string;
  detail?: unknown;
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
  votingScheme?: VotingScheme; // per-market override of CONFIG.votingScheme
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
  resolvedAt?: number;
  mint?: MintReceipt; // ledger receipt produced at mint time
  payoutsTotal?: number; // total $ distributed to winners at settlement
  history: PricePoint[];
}

export interface Position {
  id: string;
  userId: string;
  marketId: string;
  yesShares: number;
  noShares: number;
  costBasis: number; // net $ spent (incl fees)
  // Set at settlement. Once settled the position no longer carries live market
  // exposure, and paying it out again is a no-op.
  settledAt?: number;
  realizedPnl?: number; // net payout - cost basis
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
