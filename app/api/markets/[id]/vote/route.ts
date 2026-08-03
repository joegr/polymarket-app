import { NextRequest, NextResponse } from "next/server";
import { guardResponse, requireSelf } from "@/lib/auth";
import { castVote } from "@/lib/voting-service";

// Cast (or change) a quadratic resolution vote on a voting market's outcome.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { userId, outcome } = body ?? {};
  if (outcome !== "YES" && outcome !== "NO") {
    return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
  }

  const guard = requireSelf(req, userId);
  if (!guard.ok) return guardResponse(guard);

  const result = await castVote(params.id, guard.user.id, outcome);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
