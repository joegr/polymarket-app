"""Coordinator that forwards minting requests to the Rust post-quantum service.

Keeps the canonical PQ signing/hashing in one place (Rust) while letting the
Python service act as the orchestration/oracle layer.
"""

from __future__ import annotations

import os
from typing import Any, Optional

import httpx
from pydantic import BaseModel

MINT_SERVICE_URL = os.getenv("MINT_SERVICE_URL", "http://localhost:8080")


class MintRequest(BaseModel):
    marketId: str
    outcome: str
    resolutionMode: str
    payload: str
    mintedBy: Optional[str] = "python-coordinator"


async def mint(req: MintRequest) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            f"{MINT_SERVICE_URL.rstrip('/')}/mint", json=req.model_dump()
        )
        resp.raise_for_status()
        return resp.json()


async def chain() -> Any:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(f"{MINT_SERVICE_URL.rstrip('/')}/chain")
        resp.raise_for_status()
        return resp.json()


async def verify_chain() -> Any:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(f"{MINT_SERVICE_URL.rstrip('/')}/verify")
        resp.raise_for_status()
        return resp.json()
