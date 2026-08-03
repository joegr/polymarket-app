//! Predixion post-quantum minting service.
//!
//! Exposes an HTTP API that hashes (SHA3-256), encrypts (Kyber768 + AES-GCM),
//! and signs (Dilithium3) market results, appending each one as a block to an
//! append-only hash-chained ledger. The Next.js app calls `POST /mint` (via the
//! Python coordinator or directly) whenever a market is settled.

mod chain;
mod crypto;

use axum::{
    extract::State,
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use chain::{Ledger, MintInput};
use crypto::Signer;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tower_http::cors::{Any, CorsLayer};

struct AppState {
    signer: Signer,
    ledger: Ledger,
}

#[derive(Deserialize)]
struct MintRequest {
    #[serde(rename = "marketId")]
    market_id: String,
    outcome: String,
    #[serde(rename = "resolutionMode")]
    resolution_mode: String,
    payload: String,
    #[serde(rename = "mintedBy", default)]
    minted_by: String,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    signature_scheme: &'static str,
    kem_scheme: &'static str,
    hash_scheme: &'static str,
    blocks: usize,
}

#[tokio::main]
async fn main() {
    let path = std::env::var("LEDGER_PATH").unwrap_or_else(|_| "ledger.json".to_string());
    let key_path = std::env::var("KEY_PATH").unwrap_or_else(|_| "node-keys.json".to_string());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".to_string());

    let signer = Signer::load_or_persist(std::path::Path::new(&key_path));
    println!(
        "node identity loaded: {} fingerprint={}",
        signer.signature_scheme(),
        signer.public_key_fingerprint()
    );

    let state = Arc::new(AppState {
        signer,
        ledger: Ledger::load(path.into()),
    });

    let cors = CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any);

    let app = Router::new()
        .route("/health", get(health))
        .route("/pubkey", get(pubkey))
        .route("/mint", post(mint))
        .route("/chain", get(chain_handler))
        .route("/verify", get(verify_handler))
        .layer(cors)
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    println!("predixion-mint (PQ) listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    axum::serve(listener, app).await.expect("serve");
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

async fn health(State(state): State<Arc<AppState>>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        signature_scheme: state.signer.signature_scheme(),
        kem_scheme: state.signer.kem_scheme(),
        hash_scheme: "SHA3-256",
        blocks: state.ledger.all().len(),
    })
}

async fn pubkey(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "fingerprint": state.signer.public_key_fingerprint(),
        "publicKey": state.signer.public_key_b64(),
        "scheme": state.signer.signature_scheme(),
    }))
}

async fn mint(
    State(state): State<Arc<AppState>>,
    Json(req): Json<MintRequest>,
) -> Result<Json<chain::Block>, (StatusCode, String)> {
    if req.payload.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "payload required".to_string()));
    }
    if req.market_id.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "marketId required".to_string()));
    }
    // The outcome is signed into an immutable ledger entry; refuse anything
    // that isn't one of the two settleable values rather than notarising it.
    if req.outcome != "YES" && req.outcome != "NO" {
        return Err((StatusCode::BAD_REQUEST, "outcome must be YES or NO".to_string()));
    }
    if req.resolution_mode != "voting" && req.resolution_mode != "oracle" {
        return Err((
            StatusCode::BAD_REQUEST,
            "resolutionMode must be voting or oracle".to_string(),
        ));
    }
    let block = state.ledger.mint(
        &state.signer,
        MintInput {
            market_id: req.market_id,
            outcome: req.outcome,
            resolution_mode: req.resolution_mode,
            payload: req.payload,
            minted_by: if req.minted_by.is_empty() { "unknown".into() } else { req.minted_by },
        },
        now_ms(),
    );
    Ok(Json(block))
}

async fn chain_handler(State(state): State<Arc<AppState>>) -> Json<Vec<chain::Block>> {
    Json(state.ledger.all())
}

async fn verify_handler(State(state): State<Arc<AppState>>) -> Json<chain::VerifyResult> {
    // Verification uses the key recorded in each block, not the node's current
    // key, so a rotated identity doesn't invalidate history.
    Json(state.ledger.verify())
}
