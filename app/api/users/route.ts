import { NextResponse } from "next/server";
import { db, publicUser } from "@/lib/store";

export const dynamic = "force-dynamic";

// Powers the demo identity switcher. Only non-sensitive fields are returned:
// this endpoint is unauthenticated and previously handed every caller the full
// user records, including email addresses and wallet balances.
export async function GET() {
  return NextResponse.json(db.users.map(publicUser));
}
