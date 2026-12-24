import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createServerClient } from "@/lib/supabase";
import { BUILTIN_TAGS, getActiveTaxonomy, loadCustomTags, clearTaxonomyCache, type CustomTagDimension } from "@/lib/custom-tags";
import { buildSuggestPrompt, loadSuggestInput, parseSuggestions, requestSuggestions } from "@/lib/tag-suggestions";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST: propose new tags from the last 30 days of items (decision 033).
 * Admin only. One Gemini call; it writes nothing. Accepting a proposal is a
 * separate call to /api/admin/custom-tags.
 */
export async function POST() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "GOOGLE_AI_API_KEY is not set on the server" }, { status: 503 });

  const db = createServerClient();
  const { tags, error } = await loadCustomTags(db);
  if (error) return NextResponse.json({ error: "Could not read the added tags" }, { status: 500 });
  clearTaxonomyCache();
  const custom = await getActiveTaxonomy(db);

  let input;
  try {
    input = await loadSuggestInput(db);
  } catch (err) {
    console.error("[tag-suggestions]", err);
    return NextResponse.json({ error: "Could not read recent items" }, { status: 500 });
  }

  const dismissed = tags.filter((t) => t.status === "dismissed").map((t) => t.slug);
  const taken: Record<CustomTagDimension, Set<string>> = {
    theme: new Set([...BUILTIN_TAGS.theme, ...tags.filter((t) => t.dimension === "theme").map((t) => t.slug)]),
    category: new Set([...BUILTIN_TAGS.category, ...tags.filter((t) => t.dimension === "category").map((t) => t.slug)]),
  };

  const reply = await requestSuggestions(buildSuggestPrompt(input.untagged, input.tagged, custom, dismissed), apiKey);
  if ("error" in reply) return NextResponse.json({ error: reply.error }, { status: 502 });
  const suggestions = parseSuggestions(reply.text, input.untagged, input.tagged, taken);
  if (!suggestions) return NextResponse.json({ error: "Unreadable reply" }, { status: 502 });

  return NextResponse.json({
    suggestions,
    considered: { untagged: input.untagged.length, tagged: input.tagged.length },
  });
}
