//! Append-only, hash-chained ledger of minted market results.

use crate::crypto::{sha3_256_hex, Signer};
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
    #[serde(rename = "publicKey")]
    pub public_key: String,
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

    /// Compute a block's linkage hash deterministically from its core fields.
    fn block_hash(index: u64, prev: &str, result_hash: &str, market_id: &str, outcome: &str, minted_at: u64) -> String {
        let preimage = format!("{index}|{prev}|{result_hash}|{market_id}|{outcome}|{minted_at}");
        sha3_256_hex(preimage.as_bytes())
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
        let block_hash = Self::block_hash(
            index,
            &prev_hash,
            &result_hash,
            &input.market_id,
            &input.outcome,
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
            block_hash: block_hash.clone(),
            ciphertext: signer.encrypt(input.payload.as_bytes()),
            kem_scheme: signer.kem_scheme().to_string(),
            signature: signer.sign(block_hash.as_bytes()),
            signature_scheme: signer.signature_scheme().to_string(),
            public_key: signer.public_key_fingerprint(),
            backend: "rust-pq".to_string(),
            minted_by: input.minted_by,
            minted_at,
        };

        blocks.push(block.clone());
        let _ = fs::write(&self.path, serde_json::to_string_pretty(&*blocks).unwrap());
        block
    }

    /// Verify hash linkage and every Dilithium signature.
    pub fn verify(&self, signer: &Signer) -> VerifyResult {
        let blocks = self.blocks.lock().unwrap();
        let mut prev = GENESIS_HASH.to_string();
        for (i, b) in blocks.iter().enumerate() {
            if b.prev_hash != prev {
                return VerifyResult { valid: false, length: blocks.len(), broken_at: Some(i) };
            }
            let expected = Self::block_hash(
                b.block_index,
                &b.prev_hash,
                &b.result_hash,
                &b.market_id,
                &b.outcome,
                b.minted_at,
            );
            if expected != b.block_hash || !signer.verify(b.block_hash.as_bytes(), &b.signature) {
                return VerifyResult { valid: false, length: blocks.len(), broken_at: Some(i) };
            }
            prev = b.block_hash.clone();
        }
        VerifyResult { valid: true, length: blocks.len(), broken_at: None }
    }
}

#[derive(Debug, Serialize)]
pub struct VerifyResult {
    pub valid: bool,
    pub length: usize,
    #[serde(rename = "brokenAt", skip_serializing_if = "Option::is_none")]
    pub broken_at: Option<usize>,
}
