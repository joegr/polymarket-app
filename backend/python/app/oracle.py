"""Deterministic-outcome verification against external sports data sources.

Markets that resolve deterministically (no voting) are settled by checking a
concrete external fact. This module knows how to query Apple Sports and FIFA.

Real integrations are pluggable via environment variables:
  APPLE_SPORTS_API_URL / APPLE_SPORTS_API_KEY
  FIFA_API_URL         / FIFA_API_KEY

When a provider has no configured endpoint (or the request fails), the verifier
falls back to a *deterministic stub* that derives a stable pseudo-result from
the query so the platform stays functional offline. Stub results are clearly
flagged in the response so they are never mistaken for live data.
"""

from __future__ import annotations

import hashlib
import os
from typing import Any, Optional

import httpx
from pydantic import BaseModel


class OracleQuery(BaseModel):
    provider: str  # "apple-sports" | "fifa" | "custom"
    query: str
    endpoint: Optional[str] = None
    expected: Optional[str] = None


class OracleResult(BaseModel):
    provider: str
    source: str
    derivedOutcome: str  # "YES" | "NO"
    detail: str
    live: bool
    raw: Any


PROVIDER_SOURCES = {
    "apple-sports": "https://sports.apple.com",
    "fifa": "https://www.fifa.com",
    "custom": "custom-endpoint",
}


def _stub(q: OracleQuery, reason: str) -> OracleResult:
    """Deterministic offline fallback derived from provider + query."""
    digest = hashlib.sha3_256(f"{q.provider}:{q.query}".encode()).digest()
    yes = digest[0] % 2 == 0
    a, b = digest[1] % 5, digest[2] % 5
    outcome = "YES" if yes else "NO"
    cond = f'Condition "{q.expected}" ' if q.expected else "Condition "
    return OracleResult(
        provider=q.provider,
        source=f"{PROVIDER_SOURCES.get(q.provider, 'unknown')} (deterministic stub)",
        derivedOutcome=outcome,
        detail=(
            f'Stub verification for "{q.query}": final {a}-{b}. {cond}'
            f"evaluated to {outcome}. ({reason})"
        ),
        live=False,
        raw={"provider": q.provider, "query": q.query, "score": f"{a}-{b}", "stub": True},
    )


def _outcome_from_scores(home: int, away: int, expected: Optional[str]) -> str:
    """Map a final score to YES/NO according to the market's stated condition.

    `expected` is the market's own resolution criterion ("Argentina win",
    "draw", "Lakers do not win", ...). Both branches of the previous version
    returned the same thing, so the condition was decorative: a "will they
    draw?" market resolved as if it asked "will they win?".

    Anything we cannot interpret is treated as the default win condition, and
    the caller reports the mapping in `detail` so a human can check it.
    """
    home_won = home > away
    drew = home == away
    text = (expected or "").lower()

    # Order matters: the compound phrases have to be tested before the simple
    # ones they contain ("not lose" contains "lose", "not win" contains "win").
    if any(k in text for k in ("not lose", "avoid defeat", "unbeaten", "avoid losing")):
        condition = home_won or drew
    elif any(k in text for k in ("not win", "fail to win", "n't win")):
        condition = not home_won
    elif any(k in text for k in ("draw", "tie")):
        condition = drew
    elif any(k in text for k in ("lose", "loss", "defeat")):
        condition = not home_won and not drew
    else:
        # Default, and the plain "... win" case: did the queried side win?
        condition = home_won

    return "YES" if condition else "NO"


async def _verify_apple_sports(q: OracleQuery) -> OracleResult:
    base = q.endpoint or os.getenv("APPLE_SPORTS_API_URL")
    if not base:
        return _stub(q, "APPLE_SPORTS_API_URL not configured")
    headers = {}
    key = os.getenv("APPLE_SPORTS_API_KEY")
    if key:
        headers["Authorization"] = f"Bearer {key}"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(base, params={"team": q.query}, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        # Expected shape: {"home_score": int, "away_score": int, ...}
        home = int(data.get("home_score", data.get("homeScore", 0)))
        away = int(data.get("away_score", data.get("awayScore", 0)))
        outcome = _outcome_from_scores(home, away, q.expected)
        return OracleResult(
            provider=q.provider,
            source=base,
            derivedOutcome=outcome,
            detail=(
                f"Apple Sports final {home}-{away} for '{q.query}'; condition "
                f"'{q.expected or 'wins outright'}' -> {outcome}."
            ),
            live=True,
            raw=data,
        )
    except Exception as exc:  # noqa: BLE001 - graceful fallback
        return _stub(q, f"Apple Sports request failed: {exc}")


async def _verify_fifa(q: OracleQuery) -> OracleResult:
    base = q.endpoint or os.getenv("FIFA_API_URL")
    if not base:
        return _stub(q, "FIFA_API_URL not configured")
    headers = {}
    key = os.getenv("FIFA_API_KEY")
    if key:
        headers["x-api-key"] = key
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(base, params={"team": q.query}, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        home = int(data.get("home_score", data.get("homeScore", 0)))
        away = int(data.get("away_score", data.get("awayScore", 0)))
        outcome = _outcome_from_scores(home, away, q.expected)
        return OracleResult(
            provider=q.provider,
            source=base,
            derivedOutcome=outcome,
            detail=(
                f"FIFA official result {home}-{away} for '{q.query}'; condition "
                f"'{q.expected or 'wins outright'}' -> {outcome}."
            ),
            live=True,
            raw=data,
        )
    except Exception as exc:  # noqa: BLE001
        return _stub(q, f"FIFA request failed: {exc}")


async def _verify_custom(q: OracleQuery) -> OracleResult:
    if not q.endpoint:
        return _stub(q, "no custom endpoint provided")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(q.endpoint, params={"q": q.query})
            resp.raise_for_status()
            data = resp.json()
        outcome = "YES" if str(data.get("outcome", "")).upper() == "YES" else "NO"
        return OracleResult(
            provider=q.provider,
            source=q.endpoint,
            derivedOutcome=outcome,
            detail=f"Custom endpoint resolved '{q.query}' -> {outcome}.",
            live=True,
            raw=data,
        )
    except Exception as exc:  # noqa: BLE001
        return _stub(q, f"custom endpoint failed: {exc}")


async def verify(q: OracleQuery) -> OracleResult:
    if q.provider == "apple-sports":
        return await _verify_apple_sports(q)
    if q.provider == "fifa":
        return await _verify_fifa(q)
    return await _verify_custom(q)
