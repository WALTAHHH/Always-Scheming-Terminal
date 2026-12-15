import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createServerClient } from "@/lib/supabase";
import { runScorePreview } from "@/lib/signal-score-preview";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST: re-score the 50 most recent signals with the v2 rubric prompt and
 * return old and new scores side by side. Admin only. Read-only: it writes
 * nothing. Uses the server's GOOGLE_AI_API_KEY (about 50 short Gemini calls).
 */
export async function POST() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "GOOGLE_AI_API_KEY is not set on the server" }, { status: 503 });
  }

  try {
    const { rows, warning } = await runScorePreview(createServerClient(), apiKey);
    return NextResponse.json({ ok: true, rows, warning });
  } catch {
    return NextResponse.json({ error: "Could not run the preview" }, { status: 500 });
  }
}
