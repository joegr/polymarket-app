//! Post-quantum cryptography + secure hashing primitives.
//!
//! - Hashing:    SHA3-256 (Keccak family) over length-prefixed, domain-separated
//!               preimages, so no two distinct field lists can collide.
//! - Signatures: Dilithium3 / ML-DSA-65 detached signatures over each block hash.
//! - Encryption: Kyber768 / ML-KEM-768 encapsulation -> AES-256-GCM AEAD of the
//!               result payload, with the block header supplied as associated
//!               data so a sealed payload is pinned to its position in the chain.
//!
//! The web app's standalone fallback (`lib/crypto-chain.ts`) implements the same
//! construction with classical primitives (X25519 + Ed25519). The framing, key
//! schedule, and domain-separation tags are identical; only the KEM and
//! signature primitives differ.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use pqcrypto_dilithium::dilithium3;
use pqcrypto_kyber::kyber768;
use pqcrypto_traits::kem::{Ciphertext as _, PublicKey as _, SecretKey as _, SharedSecret as _};
use pqcrypto_traits::sign::{DetachedSignature as _, PublicKey as _, SecretKey as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};
use std::path::Path;

/// Domain-separation tags. Must match `lib/crypto-chain.ts`.
pub const DOMAIN_BLOCK: &str = "predixion.block.v1";
pub const DOMAIN_SIG: &str = "predixion.sig.v1";
pub const DOMAIN_AAD: &str = "predixion.aad.v1";
pub const DOMAIN_KEM: &str = "predixion.kem.v1";

/// Wire-format version for the ciphertext envelope produced by [`Signer::encrypt`].
const ENVELOPE_VERSION: u8 = 0x02;

/// One field of a hash/KDF preimage. Numbers are encoded as decimal strings so
/// the encoding matches the TypeScript implementation byte for byte.
pub enum Field<'a> {
    Str(&'a str),
    Bytes(&'a [u8]),
    Num(u64),
}

/// Unambiguous, length-prefixed preimage: `domain ‖ 0x00 ‖ (u32be(len) ‖ bytes)*`.
///
/// Length prefixes make the concatenation injective: no choice of field values
/// can produce the preimage of a different field list. The naive `a|b|c` join
/// this replaces collides as soon as a field can contain the separator.
pub fn preimage(domain: &str, fields: &[Field<'_>]) -> Vec<u8> {
    let mut out = Vec::with_capacity(domain.len() + 1 + fields.len() * 16);
    out.extend_from_slice(domain.as_bytes());
    out.push(0);
    for field in fields {
        let owned;
        let bytes: &[u8] = match field {
            Field::Str(s) => s.as_bytes(),
            Field::Bytes(b) => b,
            Field::Num(n) => {
                owned = n.to_string();
                owned.as_bytes()
            }
        };
        out.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
        out.extend_from_slice(bytes);
    }
    out
}

/// Hex-encoded SHA3-256 digest.
pub fn sha3_256_hex(data: &[u8]) -> String {
    hex::encode(Sha3_256::digest(data))
}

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
    pub const SIGNATURE_SCHEME: &'static str = "ML-DSA-65 (Dilithium3)";
    pub const KEM_SCHEME: &'static str = "ML-KEM-768 (Kyber768) + AES-256-GCM";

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
            scheme_sig: Self::SIGNATURE_SCHEME.into(),
            scheme_kem: Self::KEM_SCHEME.into(),
            sig_pk: B64.encode(self.sig_pk.as_bytes()),
            sig_sk: B64.encode(self.sig_sk.as_bytes()),
            kem_pk: B64.encode(self.kem_pk.as_bytes()),
            kem_sk: B64.encode(self.kem_sk.as_bytes()),
        };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }

        // Create the key file with 0600 *before* the secret lands in it, rather
        // than tightening permissions afterwards and leaving a window in which
        // the node's private keys are world-readable.
        #[cfg(unix)]
        let created = {
            use std::os::unix::fs::OpenOptionsExt;
            std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .mode(0o600)
                .open(path)
        };
        #[cfg(not(unix))]
        let created = std::fs::File::create(path);

        if let (Ok(mut file), Ok(json)) = (created, serde_json::to_string_pretty(&kf)) {
            use std::io::Write;
            let _ = file.write_all(json.as_bytes());
        }
    }

    pub fn signature_scheme(&self) -> &'static str {
        Self::SIGNATURE_SCHEME
    }

    pub fn kem_scheme(&self) -> &'static str {
        Self::KEM_SCHEME
    }

    /// Hex-encoded SHA3-256 fingerprint of the Dilithium public key.
    pub fn public_key_fingerprint(&self) -> String {
        sha3_256_hex(self.sig_pk.as_bytes())
    }

    /// Base64 of the full Dilithium public key. This goes into every block, so a
    /// third party can verify a receipt with nothing but the receipt itself —
    /// a fingerprint alone (what blocks used to carry) is not verifiable.
    pub fn public_key_b64(&self) -> String {
        B64.encode(self.sig_pk.as_bytes())
    }

    /// Detached Dilithium signature over a domain-separated block hash.
    pub fn sign(&self, block_hash: &str) -> String {
        let msg = preimage(DOMAIN_SIG, &[Field::Str(block_hash)]);
        B64.encode(dilithium3::detached_sign(&msg, &self.sig_sk).as_bytes())
    }

    /// Kyber-encapsulate to this node's KEM key, derive an AES-256 key bound to
    /// the full transcript *and* `aad`, then AES-256-GCM seal `plaintext`.
    ///
    /// Wire format (base64):
    ///   `0x02 ‖ u16be(kem_ct_len) ‖ kem_ct ‖ nonce(12) ‖ aead_ct‖tag`
    pub fn encrypt(&self, plaintext: &[u8], aad: &[u8]) -> String {
        let (shared, kem_ct) = kyber768::encapsulate(&self.kem_pk);
        let kem_bytes = kem_ct.as_bytes();
        let key = derive_key(kem_bytes, self.kem_pk.as_bytes(), shared.as_bytes(), aad);
        let cipher = Aes256Gcm::new_from_slice(&key).expect("valid key length");

        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let aead_ct = cipher
            .encrypt(nonce, Payload { msg: plaintext, aad })
            .expect("encryption succeeds");

        let mut out = Vec::with_capacity(3 + kem_bytes.len() + 12 + aead_ct.len());
        out.push(ENVELOPE_VERSION);
        out.extend_from_slice(&(kem_bytes.len() as u16).to_be_bytes());
        out.extend_from_slice(kem_bytes);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&aead_ct);
        B64.encode(out)
    }

    /// Decrypt a payload produced by [`Signer::encrypt`]. Exposed as a library
    /// API for off-line audit/recovery of minted results, and exercised by the
    /// tests — an envelope nobody can open is a hash with extra steps.
    pub fn decrypt(&self, ciphertext_b64: &str, aad: &[u8]) -> Option<Vec<u8>> {
        let raw = B64.decode(ciphertext_b64).ok()?;
        if raw.len() < 3 || raw[0] != ENVELOPE_VERSION {
            return None;
        }
        let kem_len = u16::from_be_bytes([raw[1], raw[2]]) as usize;
        let rest = &raw[3..];
        if rest.len() < kem_len + 12 {
            return None;
        }
        let kem_bytes = &rest[..kem_len];
        let nonce_bytes = &rest[kem_len..kem_len + 12];
        let aead_ct = &rest[kem_len + 12..];

        let kem_ct = kyber768::Ciphertext::from_bytes(kem_bytes).ok()?;
        let shared = kyber768::decapsulate(&kem_ct, &self.kem_sk);
        let key = derive_key(kem_bytes, self.kem_pk.as_bytes(), shared.as_bytes(), aad);
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        cipher
            .decrypt(Nonce::from_slice(nonce_bytes), Payload { msg: aead_ct, aad })
            .ok()
    }
}

/// AEAD key schedule. Binding the KEM transcript *and* the associated data into
/// the key means a ciphertext lifted onto a different block derives a different
/// key and simply will not open.
fn derive_key(kem_ct: &[u8], kem_pk: &[u8], shared: &[u8], aad: &[u8]) -> [u8; 32] {
    let digest = Sha3_256::digest(preimage(
        DOMAIN_KEM,
        &[
            Field::Bytes(kem_ct),
            Field::Bytes(kem_pk),
            Field::Bytes(shared),
            Field::Bytes(aad),
        ],
    ));
    let mut key = [0u8; 32];
    key.copy_from_slice(&digest);
    key
}

/// Verify a block signature against the public key carried *in the block*, so
/// historical blocks stay verifiable across a key rotation.
pub fn verify_with_key(block_hash: &str, sig_b64: &str, pk_b64: &str) -> bool {
    let (Ok(sig_bytes), Ok(pk_bytes)) = (B64.decode(sig_b64), B64.decode(pk_b64)) else {
        return false;
    };
    let Ok(sig) = dilithium3::DetachedSignature::from_bytes(&sig_bytes) else {
        return false;
    };
    let Ok(pk) = dilithium3::PublicKey::from_bytes(&pk_bytes) else {
        return false;
    };
    let msg = preimage(DOMAIN_SIG, &[Field::Str(block_hash)]);
    dilithium3::verify_detached_signature(&sig, &msg, &pk).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preimage_is_injective_across_field_boundaries() {
        // The old `format!("{a}|{b}")` scheme hashed ("a|b", "c") and
        // ("a", "b|c") identically. Length prefixing must not.
        let left = preimage("d", &[Field::Str("a|b"), Field::Str("c")]);
        let right = preimage("d", &[Field::Str("a"), Field::Str("b|c")]);
        assert_ne!(left, right);
    }

    #[test]
    fn seal_open_roundtrip() {
        let signer = Signer::generate();
        let aad = b"block-header";
        let sealed = signer.encrypt(b"the result payload", aad);
        assert_eq!(
            signer.decrypt(&sealed, aad).as_deref(),
            Some(&b"the result payload"[..])
        );
    }

    #[test]
    fn ciphertext_does_not_open_under_a_different_header() {
        let signer = Signer::generate();
        let sealed = signer.encrypt(b"payload", b"header-for-block-3");
        assert!(signer.decrypt(&sealed, b"header-for-block-9").is_none());
    }

    #[test]
    fn signature_verifies_against_the_published_key_only() {
        let signer = Signer::generate();
        let other = Signer::generate();
        let sig = signer.sign("deadbeef");
        assert!(verify_with_key("deadbeef", &sig, &signer.public_key_b64()));
        assert!(!verify_with_key("deadbeef", &sig, &other.public_key_b64()));
        assert!(!verify_with_key("deadbeee", &sig, &signer.public_key_b64()));
    }
}
