import { NextRequest, NextResponse } from "next/server";
import { castVote } from "@/lib/voting-service";

// Cast (or change) a share-weighted vote on a voting market's outcome.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { userId, outcome } = await req.json();
  if (!["YES", "NO"].includes(outcome)) {
    return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
  }
  const result = await castVote(params.id, userId, outcome);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
