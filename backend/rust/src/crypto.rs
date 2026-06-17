//! Post-quantum cryptography + secure hashing primitives.
//!
//! - Hashing:    SHA3-256 (Keccak family) over the canonical result payload.
//! - Signatures: Dilithium3 (ML-DSA) detached signatures over each block hash.
//! - Encryption: Kyber768 (ML-KEM) key encapsulation -> AES-256-GCM AEAD of the
//!               result payload, so minted results are encrypted at rest.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use pqcrypto_dilithium::dilithium3;
use pqcrypto_kyber::kyber768;
use pqcrypto_traits::kem::{Ciphertext as _, PublicKey as _, SecretKey as _, SharedSecret as _};
use pqcrypto_traits::sign::{
    DetachedSignature as _, PublicKey as _, SecretKey as _,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};
use std::path::Path;

/// Long-lived signing + encryption identity for this minting node.
pub struct Signer {
    sig_pk: dilithium3::PublicKey,
    sig_sk: dilithium3::SecretKey,
    kem_pk: kyber768::PublicKey,
    kem_sk: kyber768::SecretKey,
}

#[derive(Serialize, Deserialize)]
struct KeyFile {
    scheme_sig: String,
    scheme_kem: String,
    sig_pk: String,
    sig_sk: String,
    kem_pk: String,
    kem_sk: String,
}

impl Signer {
    /// Generate fresh Dilithium + Kyber keypairs for the node.
    pub fn generate() -> Self {
        let (sig_pk, sig_sk) = dilithium3::keypair();
        let (kem_pk, kem_sk) = kyber768::keypair();
        Self { sig_pk, sig_sk, kem_pk, kem_sk }
    }

    /// Load the node identity from `path`, or generate + persist a fresh one.
    ///
    /// Persisting the keypair is essential for a decoupled deployment: if the
    /// mint service restarts with new keys, every previously-signed block would
    /// fail verification. The key file is written with `0600` permissions.
    pub fn load_or_persist(path: &Path) -> Self {
        if let Some(signer) = Self::try_load(path) {
            return signer;
        }
        let signer = Self::generate();
        signer.persist(path);
        signer
    }

    fn try_load(path: &Path) -> Option<Self> {
        let raw = std::fs::read_to_string(path).ok()?;
        let kf: KeyFile = serde_json::from_str(&raw).ok()?;
        Some(Self {
            sig_pk: dilithium3::PublicKey::from_bytes(&B64.decode(kf.sig_pk).ok()?).ok()?,
            sig_sk: dilithium3::SecretKey::from_bytes(&B64.decode(kf.sig_sk).ok()?).ok()?,
            kem_pk: kyber768::PublicKey::from_bytes(&B64.decode(kf.kem_pk).ok()?).ok()?,
            kem_sk: kyber768::SecretKey::from_bytes(&B64.decode(kf.kem_sk).ok()?).ok()?,
        })
    }

    fn persist(&self, path: &Path) {
        let kf = KeyFile {
            scheme_sig: "Dilithium3".into(),
            scheme_kem: "Kyber768".into(),
            sig_pk: B64.encode(self.sig_pk.as_bytes()),
            sig_sk: B64.encode(self.sig_sk.as_bytes()),
            kem_pk: B64.encode(self.kem_pk.as_bytes()),
            kem_sk: B64.encode(self.kem_sk.as_bytes()),
        };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string_pretty(&kf) {
            if std::fs::write(path, json).is_ok() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
                }
            }
        }
    }

    pub fn signature_scheme(&self) -> &'static str {
        "Dilithium3"
    }

    pub fn kem_scheme(&self) -> &'static str {
        "Kyber768"
    }

    /// Hex-encoded SHA3-256 fingerprint of the Dilithium public key.
    pub fn public_key_fingerprint(&self) -> String {
        sha3_256_hex(self.sig_pk.as_bytes())
    }

    /// Base64 of the full Dilithium public key (for external verification).
    pub fn public_key_b64(&self) -> String {
        B64.encode(self.sig_pk.as_bytes())
    }

    /// Detached Dilithium signature over `msg`, base64-encoded.
    pub fn sign(&self, msg: &[u8]) -> String {
        let sig = dilithium3::detached_sign(msg, &self.sig_sk);
        B64.encode(sig.as_bytes())
    }

    /// Verify a base64 detached signature against `msg`.
    pub fn verify(&self, msg: &[u8], sig_b64: &str) -> bool {
        let Ok(bytes) = B64.decode(sig_b64) else { return false };
        let Ok(sig) = dilithium3::DetachedSignature::from_bytes(&bytes) else {
            return false;
        };
        dilithium3::verify_detached_signature(&sig, msg, &self.sig_pk).is_ok()
    }

    /// Kyber-encapsulate to this node's KEM key, derive an AES-256 key from the
    /// shared secret, and AES-256-GCM encrypt `plaintext`.
    ///
    /// Wire format (base64): [kem_ct_len: u32 BE][kem_ct][nonce: 12][aead_ct].
    pub fn encrypt(&self, plaintext: &[u8]) -> String {
        let (shared, kem_ct) = kyber768::encapsulate(&self.kem_pk);
        let key = Sha3_256::digest(shared.as_bytes());
        let cipher = Aes256Gcm::new_from_slice(&key).expect("valid key length");

        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let aead_ct = cipher.encrypt(nonce, plaintext).expect("encryption succeeds");

        let kem_bytes = kem_ct.as_bytes();
        let mut out = Vec::with_capacity(4 + kem_bytes.len() + 12 + aead_ct.len());
        out.extend_from_slice(&(kem_bytes.len() as u32).to_be_bytes());
        out.extend_from_slice(kem_bytes);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&aead_ct);
        B64.encode(out)
    }

    /// Decrypt a payload produced by [`Signer::encrypt`]. Exposed as a library
    /// API for off-line audit/recovery of minted results.
    #[allow(dead_code)]
    pub fn decrypt(&self, ciphertext_b64: &str) -> Option<Vec<u8>> {
        let raw = B64.decode(ciphertext_b64).ok()?;
        if raw.len() < 4 {
            return None;
        }
        let kem_len = u32::from_be_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
        let rest = &raw[4..];
        if rest.len() < kem_len + 12 {
            return None;
        }
        let kem_ct = kyber768::Ciphertext::from_bytes(&rest[..kem_len]).ok()?;
        let nonce_bytes = &rest[kem_len..kem_len + 12];
        let aead_ct = &rest[kem_len + 12..];

        let shared = kyber768::decapsulate(&kem_ct, &self.kem_sk);
        let key = Sha3_256::digest(shared.as_bytes());
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        cipher.decrypt(Nonce::from_slice(nonce_bytes), aead_ct).ok()
    }
}

/// Hex-encoded SHA3-256 digest.
pub fn sha3_256_hex(data: &[u8]) -> String {
    hex::encode(Sha3_256::digest(data))
}
