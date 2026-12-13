import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { rateLimit, getClientIP } from "@/lib/rate-limit";

export const runtime = "nodejs";

const EMAIL_RE = /^[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}$/;
const REQUEST_LIMIT = { windowMs: 60_000, maxRequests: 5 };

/**
 * Public "request access" form. Records the request for an admin to review.
 *
 * This must never write to `allowed_emails`: that table is the signup
 * allowlist, and only an admin (via /api/admin/invites) may add to it.
 */
export async function POST(request: Request) {
  const limited = rateLimit(`request-access:${getClientIP(request)}`, REQUEST_LIMIT);
  if (!limited.success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let email: unknown;
  try {
    ({ email } = await request.json());
  } catch {
    return NextResponse.json({ error: "Valid email required" }, { status: 400 });
  }
  if (typeof email !== "string" || email.length > 254 || !EMAIL_RE.test(email.trim())) {
    return NextResponse.json({ error: "Valid email required" }, { status: 400 });
  }

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
    const { error } = await supabase
      .from("access_requests")
      .upsert(
        { email: email.trim().toLowerCase() },
        { onConflict: "email", ignoreDuplicates: true }
      );
    if (error) {
      console.warn("[request-access] could not record request:", error.message);
    }
  } catch (err) {
    console.warn("[request-access] endpoint error:", err);
  }

  // Same response whether or not the request was stored, so the form gives no
  // signal about which addresses are already known.
  return NextResponse.json({ ok: true });
}
