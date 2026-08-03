//! Append-only, hash-chained ledger of minted market results.

use crate::crypto::{preimage, sha3_256_hex, verify_with_key, Field, Signer, DOMAIN_AAD, DOMAIN_BLOCK};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub const GENESIS_HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Block {
    #[serde(rename = "blockIndex")]
    pub block_index: u64,
    #[serde(rename = "marketId")]
    pub market_id: String,
    pub outcome: String,
    #[serde(rename = "resolutionMode")]
    pub resolution_mode: String,
    #[serde(rename = "hashScheme")]
    pub hash_scheme: String,
    #[serde(rename = "resultHash")]
    pub result_hash: String,
    #[serde(rename = "prevHash")]
    pub prev_hash: String,
    #[serde(rename = "blockHash")]
    pub block_hash: String,
    pub ciphertext: String,
    #[serde(rename = "kemScheme")]
    pub kem_scheme: String,
    pub signature: String,
    #[serde(rename = "signatureScheme")]
    pub signature_scheme: String,
    /// Base64 of the full Dilithium public key that signed this block.
    #[serde(rename = "publicKey")]
    pub public_key: String,
    /// SHA3-256 fingerprint of `public_key`, for display.
    #[serde(rename = "publicKeyFingerprint")]
    pub public_key_fingerprint: String,
    pub backend: String,
    #[serde(rename = "mintedBy")]
    pub minted_by: String,
    #[serde(rename = "mintedAt")]
    pub minted_at: u64,
}

pub struct Ledger {
    blocks: Mutex<Vec<Block>>,
    path: PathBuf,
}

#[derive(Debug)]
pub struct MintInput {
    pub market_id: String,
    pub outcome: String,
    pub resolution_mode: String,
    pub payload: String,
    pub minted_by: String,
}

/// The fields a block commits to *before* its ciphertext exists. Used as AEAD
/// associated data so the sealed payload is pinned to this chain position.
fn aad_for(
    index: u64,
    prev: &str,
    result_hash: &str,
    market_id: &str,
    outcome: &str,
    resolution_mode: &str,
    minted_at: u64,
) -> Vec<u8> {
    preimage(
        DOMAIN_AAD,
        &[
            Field::Num(index),
            Field::Str(prev),
            Field::Str(result_hash),
            Field::Str(market_id),
            Field::Str(outcome),
            Field::Str(resolution_mode),
            Field::Num(minted_at),
        ],
    )
}

impl Ledger {
    pub fn load(path: PathBuf) -> Self {
        let blocks = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<Block>>(&s).ok())
            .unwrap_or_default();
        Ledger { blocks: Mutex::new(blocks), path }
    }

    pub fn all(&self) -> Vec<Block> {
        self.blocks.lock().unwrap().clone()
    }

    /// Commitment over the FULL block header.
    ///
    /// Everything a verifier is asked to trust is inside this hash: the result
    /// hash, the chain linkage, the *ciphertext*, the schemes, the signing key,
    /// and who minted it. The previous version hashed only index/prev/result/
    /// market/outcome/time, so a block's ciphertext or signer key could be
    /// swapped for another and every check still passed.
    #[allow(clippy::too_many_arguments)]
    fn block_hash(
        index: u64,
        prev: &str,
        result_hash: &str,
        ciphertext: &str,
        market_id: &str,
        outcome: &str,
        resolution_mode: &str,
        kem_scheme: &str,
        signature_scheme: &str,
        public_key: &str,
        minted_by: &str,
        minted_at: u64,
    ) -> String {
        sha3_256_hex(&preimage(
            DOMAIN_BLOCK,
            &[
                Field::Num(index),
                Field::Str(prev),
                Field::Str(result_hash),
                Field::Str(&sha3_256_hex(ciphertext.as_bytes())),
                Field::Str(market_id),
                Field::Str(outcome),
                Field::Str(resolution_mode),
                Field::Str(kem_scheme),
                Field::Str(signature_scheme),
                Field::Str(public_key),
                Field::Str(minted_by),
                Field::Num(minted_at),
            ],
        ))
    }

    /// Recompute the header commitment for an existing block.
    fn rehash(b: &Block) -> String {
        Self::block_hash(
            b.block_index,
            &b.prev_hash,
            &b.result_hash,
            &b.ciphertext,
            &b.market_id,
            &b.outcome,
            &b.resolution_mode,
            &b.kem_scheme,
            &b.signature_scheme,
            &b.public_key,
            &b.minted_by,
            b.minted_at,
        )
    }

    /// Hash, encrypt, sign, and append a new minted-result block.
    pub fn mint(&self, signer: &Signer, input: MintInput, minted_at: u64) -> Block {
        let mut blocks = self.blocks.lock().unwrap();
        let index = blocks.len() as u64;
        let prev_hash = blocks
            .last()
            .map(|b| b.block_hash.clone())
            .unwrap_or_else(|| GENESIS_HASH.to_string());

        let result_hash = sha3_256_hex(input.payload.as_bytes());
        let aad = aad_for(
            index,
            &prev_hash,
            &result_hash,
            &input.market_id,
            &input.outcome,
            &input.resolution_mode,
            minted_at,
        );
        let ciphertext = signer.encrypt(input.payload.as_bytes(), &aad);
        let public_key = signer.public_key_b64();

        let block_hash = Self::block_hash(
            index,
            &prev_hash,
            &result_hash,
            &ciphertext,
            &input.market_id,
            &input.outcome,
            &input.resolution_mode,
            signer.kem_scheme(),
            signer.signature_scheme(),
            &public_key,
            &input.minted_by,
            minted_at,
        );

        let block = Block {
            block_index: index,
            market_id: input.market_id,
            outcome: input.outcome,
            resolution_mode: input.resolution_mode,
            hash_scheme: "SHA3-256".to_string(),
            result_hash,
            prev_hash,
            signature: signer.sign(&block_hash),
            block_hash,
            ciphertext,
            kem_scheme: signer.kem_scheme().to_string(),
            signature_scheme: signer.signature_scheme().to_string(),
            public_key_fingerprint: signer.public_key_fingerprint(),
            public_key,
            backend: "rust-pq".to_string(),
            minted_by: input.minted_by,
            minted_at,
        };

        blocks.push(block.clone());
        Self::persist(&self.path, &blocks);
        block
    }

    /// Write the ledger through a temp file + rename, so a crash mid-write
    /// cannot leave a truncated `ledger.json` that fails to parse on restart
    /// (which would silently reset the chain to empty).
    fn persist(path: &PathBuf, blocks: &[Block]) {
        let Ok(json) = serde_json::to_string_pretty(blocks) else { return };
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }

    /// Verify hash linkage, the header commitment, and every Dilithium
    /// signature — each against the public key carried in its own block.
    pub fn verify(&self) -> VerifyResult {
        let blocks = self.blocks.lock().unwrap();
        let mut prev = GENESIS_HASH.to_string();
        for (i, b) in blocks.iter().enumerate() {
            let broken = |reason: &str| VerifyResult {
                valid: false,
                length: blocks.len(),
                broken_at: Some(i),
                reason: Some(reason.to_string()),
            };
            if b.block_index != i as u64 {
                return broken("block index out of sequence");
            }
            if b.prev_hash != prev {
                return broken("chain linkage broken");
            }
            if Self::rehash(b) != b.block_hash {
                return broken("block header does not match its hash");
            }
            if !verify_with_key(&b.block_hash, &b.signature, &b.public_key) {
                return broken("invalid signature");
            }
            prev = b.block_hash.clone();
        }
        VerifyResult { valid: true, length: blocks.len(), broken_at: None, reason: None }
    }
}

#[derive(Debug, Serialize)]
pub struct VerifyResult {
    pub valid: bool,
    pub length: usize,
    #[serde(rename = "brokenAt", skip_serializing_if = "Option::is_none")]
    pub broken_at: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ledger() -> Ledger {
        Ledger::load(std::env::temp_dir().join(format!(
            "predixion-test-ledger-{}.json",
            std::process::id() as u64 * 1_000 + rand::random::<u16>() as u64
        )))
    }

    fn input(market: &str) -> MintInput {
        MintInput {
            market_id: market.into(),
            outcome: "YES".into(),
            resolution_mode: "voting".into(),
            payload: format!("{{\"market\":\"{market}\"}}"),
            minted_by: "tester".into(),
        }
    }

    #[test]
    fn mints_a_verifiable_chain() {
        let signer = Signer::generate();
        let ledger = ledger();
        ledger.mint(&signer, input("m_a"), 1_000);
        ledger.mint(&signer, input("m_b"), 2_000);

        let result = ledger.verify();
        assert!(result.valid, "{:?}", result.reason);
        assert_eq!(result.length, 2);

        let blocks = ledger.all();
        assert_eq!(blocks[0].prev_hash, GENESIS_HASH);
        assert_eq!(blocks[1].prev_hash, blocks[0].block_hash);
        let _ = fs::remove_file(&ledger.path);
    }

    #[test]
    fn payload_round_trips_through_the_sealed_ciphertext() {
        let signer = Signer::generate();
        let ledger = ledger();
        let block = ledger.mint(&signer, input("m_a"), 1_000);
        let aad = aad_for(
            block.block_index,
            &block.prev_hash,
            &block.result_hash,
            &block.market_id,
            &block.outcome,
            &block.resolution_mode,
            block.minted_at,
        );
        let opened = signer.decrypt(&block.ciphertext, &aad).expect("decrypts");
        assert_eq!(String::from_utf8(opened).unwrap(), "{\"market\":\"m_a\"}");
        let _ = fs::remove_file(&ledger.path);
    }

    #[test]
    fn swapping_a_ciphertext_breaks_verification() {
        // The header commitment now covers the ciphertext, so re-sealing a
        // block's payload — previously invisible to `verify` — is detected.
        let signer = Signer::generate();
        let ledger = ledger();
        ledger.mint(&signer, input("m_a"), 1_000);
        ledger.blocks.lock().unwrap()[0].ciphertext = signer.encrypt(b"a different result", b"x");

        let result = ledger.verify();
        assert!(!result.valid);
        assert_eq!(result.broken_at, Some(0));
        let _ = fs::remove_file(&ledger.path);
    }

    #[test]
    fn tampering_with_the_outcome_breaks_verification() {
        let signer = Signer::generate();
        let ledger = ledger();
        ledger.mint(&signer, input("m_a"), 1_000);
        ledger.blocks.lock().unwrap()[0].outcome = "NO".into();
        assert!(!ledger.verify().valid);
        let _ = fs::remove_file(&ledger.path);
    }
}
