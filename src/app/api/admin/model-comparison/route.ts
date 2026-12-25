import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getActiveTaxonomy } from "@/lib/custom-tags";
import {
  COMPARE_MODELS,
  COMPARE_TASKS,
  runModelComparison,
  THINKING_LEVELS,
  type CompareModel,
  type CompareTask,
  type ThinkingLevel,
} from "@/lib/model-comparison";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST { task, model, before, thinking? }: run the live scoring, tagging or
 * brief prompt on one listed Gemini model, over stories from before `before`,
 * and return its answers with time and tokens. Admin only. At most 60 short
 * Gemini calls; it writes nothing.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = await req.json().catch(() => null);
  const { task, model, before, thinking = "minimal" } = (body ?? {}) as Record<string, unknown>;
  if (!COMPARE_TASKS.includes(task as CompareTask)) return NextResponse.json({ error: "Unknown task" }, { status: 400 });
  if (!COMPARE_MODELS.includes(model as CompareModel)) return NextResponse.json({ error: "Unknown model" }, { status: 400 });
  if (!THINKING_LEVELS.includes(thinking as ThinkingLevel)) return NextResponse.json({ error: "Unknown thinking level" }, { status: 400 });
  if (typeof before !== "string" || !(Date.parse(before) <= Date.now())) {
    return NextResponse.json({ error: "before must be a date that has passed" }, { status: 400 });
  }

  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "GOOGLE_AI_API_KEY is not set on the server" }, { status: 503 });

  const db = createServerClient();
  try {
    const result = await runModelComparison(db, {
      task: task as CompareTask,
      model: model as CompareModel,
      thinking: thinking as ThinkingLevel,
      before: new Date(before).toISOString(),
      apiKey,
      custom: task === "tags" ? await getActiveTaxonomy(db) : undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[model-comparison]", err);
    return NextResponse.json({ error: "Could not run the comparison" }, { status: 500 });
  }
}
