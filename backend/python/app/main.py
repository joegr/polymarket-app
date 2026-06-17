"""Predixion oracle + coordinator service (FastAPI).

Responsibilities:
  - Deterministic outcome verification against Apple Sports / FIFA (`/oracle/*`).
  - Orchestrating minting by delegating PQ crypto to the Rust service (`/mint`).

This service never decides voting markets; it only handles externally-verified
deterministic outcomes and proxies minting to the post-quantum backend.
"""

from __future__ import annotations

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from . import coordinator, oracle

app = FastAPI(title="Predixion Oracle & Coordinator", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "service": "predixion-oracle"}


@app.get("/oracle/sources")
async def sources() -> dict:
    return {
        "providers": [
            {"id": "apple-sports", "label": "Apple Sports", "url": oracle.PROVIDER_SOURCES["apple-sports"]},
            {"id": "fifa", "label": "FIFA", "url": oracle.PROVIDER_SOURCES["fifa"]},
            {"id": "custom", "label": "Custom endpoint", "url": oracle.PROVIDER_SOURCES["custom"]},
        ]
    }


@app.post("/oracle/verify", response_model=oracle.OracleResult)
async def verify(q: oracle.OracleQuery) -> oracle.OracleResult:
    return await oracle.verify(q)


@app.post("/mint")
async def mint(req: coordinator.MintRequest) -> dict:
    try:
        return await coordinator.mint(req)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Mint backend error: {exc}") from exc


@app.post("/oracle/verify-and-mint")
async def verify_and_mint(q: oracle.OracleQuery) -> dict:
    """Convenience: verify a deterministic outcome and mint it in one call."""
    result = await oracle.verify(q)
    payload = result.model_dump_json()
    mint_req = coordinator.MintRequest(
        marketId=q.query,
        outcome=result.derivedOutcome,
        resolutionMode="oracle",
        payload=payload,
        mintedBy="oracle-coordinator",
    )
    try:
        block = await coordinator.mint(mint_req)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Mint backend error: {exc}") from exc
    return {"verification": result.model_dump(), "block": block}


@app.get("/chain")
async def chain() -> object:
    try:
        return await coordinator.chain()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Mint backend error: {exc}") from exc


@app.get("/verify")
async def verify_chain() -> object:
    try:
        return await coordinator.verify_chain()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Mint backend error: {exc}") from exc
