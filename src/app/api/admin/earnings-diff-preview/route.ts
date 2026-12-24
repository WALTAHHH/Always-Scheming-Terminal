import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  compareEarningsDocuments,
  EARNINGS_DIFF_MODELS,
  MAX_DOCUMENT_CHARS,
  type EarningsDiffModel,
} from "@/lib/earnings-diff";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST { earlier, later, model }: compare two pasted earnings documents with
 * Gemini and return the changes that pass the quote and number checks, plus
 * the rejected ones. Admin only. One Gemini call; it writes nothing.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = await req.json().catch(() => null);
  const { earlier, later, model } = (body ?? {}) as Record<string, unknown>;
  for (const doc of [earlier, later]) {
    if (typeof doc !== "string" || !doc.trim() || doc.length > MAX_DOCUMENT_CHARS) {
      return NextResponse.json(
        { error: `Paste both documents, each up to ${MAX_DOCUMENT_CHARS.toLocaleString("en-US")} characters` },
        { status: 400 }
      );
    }
  }
  if (!EARNINGS_DIFF_MODELS.includes(model as EarningsDiffModel)) {
    return NextResponse.json({ error: "Unknown model" }, { status: 400 });
  }

  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "GOOGLE_AI_API_KEY is not set on the server" }, { status: 503 });
  }

  const result = await compareEarningsDocuments(earlier as string, later as string, model as EarningsDiffModel, apiKey);
  if ("error" in result) return NextResponse.json(result, { status: 502 });
  return NextResponse.json(result);
}
