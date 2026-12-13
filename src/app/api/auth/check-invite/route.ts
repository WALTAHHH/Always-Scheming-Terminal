import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimit, getClientIP } from "@/lib/rate-limit";

export const runtime = "nodejs";

const CHECK_LIMIT = { windowMs: 60_000, maxRequests: 10 };

/**
 * Signup preflight: is this email on the invite allowlist?
 *
 * The allowlist is readable by the service role only, so the login page asks
 * this route instead of querying the table from the browser. Returns a bare
 * boolean and is rate limited per client.
 */
export async function POST(request: Request) {
  const limited = rateLimit(`check-invite:${getClientIP(request)}`, CHECK_LIMIT);
  if (!limited.success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let email: unknown;
  try {
    ({ email } = await request.json());
  } catch {
    return NextResponse.json({ error: "Valid email required" }, { status: 400 });
  }
  if (typeof email !== "string" || !email.includes("@") || email.length > 254) {
    return NextResponse.json({ error: "Valid email required" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const { data, error } = await supabase
    .from("allowed_emails")
    .select("id")
    .eq("email", email.trim().toLowerCase())
    .maybeSingle();

  if (error) {
    console.error("[check-invite] lookup failed:", error.message);
    return NextResponse.json({ error: "Could not verify invite" }, { status: 500 });
  }

  return NextResponse.json({ allowed: !!data });
}
