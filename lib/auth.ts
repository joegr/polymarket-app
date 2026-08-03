import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getUser } from "./store";
import { User } from "./types";

// ---------------------------------------------------------------------------
// Actor resolution and privilege checks.
//
// This app has no session layer — the header identity switcher is a demo
// affordance, and every privileged route previously trusted an `actorId` that
// the client simply put in the request body. That is not a check; it is a
// suggestion. Anyone could POST `{"actorId":"u_admin"}` and approve markets,
// override oracle outcomes, or mint an arbitrary resolution.
//
// Two things are fixed here without pretending to ship real authentication:
//
//   1. Every privileged route funnels through one guard, so the rule is
//      defined once instead of copy-pasted into six route handlers.
//   2. `ADMIN_API_KEY` gates admin actions when it is set, and setting it is
//      *mandatory* in production — the demo trust-the-body behaviour is only
//      available in development. A deployment therefore fails closed rather
//      than shipping an open admin surface.
//
// Real sign-in (OAuth/OIDC, sessions, per-user keys) still belongs here; this
// is the seam to put it behind.
// ---------------------------------------------------------------------------

const ADMIN_KEY_HEADER = "x-predixion-admin-key";
const ACTOR_HEADER = "x-predixion-actor";

export type Guard = { ok: true; user: User } | { ok: false; status: number; error: string };

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// Identify the acting user from the request. The header wins over the body so
// a future auth middleware can set it authoritatively.
export function resolveActor(req: NextRequest, bodyActorId?: unknown): User | undefined {
  const id = req.headers.get(ACTOR_HEADER) || (typeof bodyActorId === "string" ? bodyActorId : "");
  return id ? getUser(id) : undefined;
}

// Guard for participant-scoped routes: the actor must exist and must be the
// user whose data is being acted on.
export function requireSelf(req: NextRequest, bodyUserId: unknown): Guard {
  const actor = resolveActor(req, bodyUserId);
  if (!actor) return { ok: false, status: 401, error: "Unknown or missing actor" };
  if (typeof bodyUserId === "string" && bodyUserId !== actor.id) {
    return { ok: false, status: 403, error: "Cannot act on behalf of another user" };
  }
  return { ok: true, user: actor };
}

// Guard for admin routes.
export function requireAdmin(req: NextRequest, bodyActorId?: unknown): Guard {
  const configuredKey = process.env.ADMIN_API_KEY;

  if (configuredKey) {
    const presented = req.headers.get(ADMIN_KEY_HEADER);
    if (!presented || !timingSafeEqual(presented, configuredKey)) {
      return { ok: false, status: 401, error: "Valid admin API key required" };
    }
  } else if (isProduction()) {
    // Fail closed: in production an unset key must not silently fall back to
    // "whatever the client claims to be".
    return {
      ok: false,
      status: 503,
      error: "Admin actions are disabled: ADMIN_API_KEY is not configured",
    };
  }

  const actor = resolveActor(req, bodyActorId);
  if (!actor) return { ok: false, status: 401, error: "Unknown or missing actor" };
  if (actor.role !== "admin") return { ok: false, status: 403, error: "Admin privileges required" };
  return { ok: true, user: actor };
}

export function guardResponse(guard: Extract<Guard, { ok: false }>): NextResponse {
  return NextResponse.json({ error: guard.error }, { status: guard.status });
}
