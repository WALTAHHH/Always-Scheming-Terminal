import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { hasValidCronSecret, chainDepth, chainHeaders, shouldChain } from "@/lib/cron-auth";
import { fanOutAlerts, sendWeeklyDigests, type WeeklyDigestResult } from "@/lib/alerts";

export const runtime = "nodejs";
export const maxDuration = 300;

const VALID_SIGNAL_TYPES = new Set([
  "acquisition", "fundraising", "earnings", "layoffs", "leadership",
  "product_launch", "regulatory", "platform_change", "macro",
]);

function inferLikelySignalTypes(categories: string[]): string[] {
  const mapping: Record<string, string[]> = {
    "fundraising": ["fundraising"],
    "m-and-a": ["acquisition"],
    "earnings": ["earnings"],
    "layoffs": ["layoffs"],
  };
  const result: string[] = [];
  for (const cat of categories) {
    const mapped = mapping[cat];
    if (mapped) {
      result.push(...mapped);
    }
  }
  return Array.from(new Set(result)); // dedupe
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\s+/).filter(w => w.length > 3));
  const setB = new Set(b.toLowerCase().split(/\s+/).filter(w => w.length > 3));
  const intersection = Array.from(setA).filter(x => setB.has(x)).length;
  const unionSize = setA.size + setB.size - intersection;
  return unionSize === 0 ? 0 : intersection / unionSize;
}

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

async function callGemini(title: string, body: string, companies: string[], categories: string[]): Promise<{
  signal_type: string;
  summary: string;
  investment_relevance_score: number;
  reasoning: string;
} | { error: string }> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return { error: "GOOGLE_AI_API_KEY not set" };

  // Truncate body to first 1500 chars
  const truncatedBody = body ? body.slice(0, 1500) : "";

  const prompt = `You are a financial analyst specializing in the gaming industry. Extract a structured investment signal from this article.

Title: ${title}
Body: ${truncatedBody}
Companies: ${companies.join(", ") || "none"}
Categories: ${categories.join(", ") || "none"}

Return ONLY valid JSON, no markdown:
{"signal_type":"acquisition|fundraising|earnings|layoffs|leadership|product_launch|regulatory|platform_change|macro","summary":"ONE declarative sentence, max 100 chars. State the specific fact: company, action, number if known. BAD: 'Xbox is undergoing restructuring.' GOOD: 'Microsoft cuts 3,200 Xbox roles, closing Bethesda studios.'","investment_relevance_score":0.0-1.0,"reasoning":"1-2 sentences"}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 300 },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timeoutId);

    if (!res.ok) {
      const body = await res.text();
      return { error: `Gemini ${res.status}: ${body.slice(0, 200)}` };
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) return { error: "Empty Gemini response" };

    const clean = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(clean);

    if (!VALID_SIGNAL_TYPES.has(parsed.signal_type)) {
      return { error: `Invalid signal_type: "${parsed.signal_type}"` };
    }
    if (typeof parsed.investment_relevance_score !== "number") {
      return { error: `Invalid score: ${parsed.investment_relevance_score}` };
    }
    if (!parsed.summary) {
      return { error: "Missing summary" };
    }

    return parsed;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg.includes("abort") ? "Gemini timeout (10s)" : `Gemini error: ${msg}` };
  }
}

async function checkDuplicateSignal(
  supabase: ReturnType<typeof getServiceClient>,
  companies: string[],
  entityIds: string[],
  signalType: string
): Promise<boolean> {
  if (companies.length === 0) return false;

  // Get the last 48 hours timestamp
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Step 1: Find recent signals (last 7 days) with the same signal_type
  const { data: recentSignals, error } = await supabase
    .from("signals")
    .select("content_id")
    .eq("signal_type", signalType)
    .gte("created_at", sevenDaysAgo)

  if (error) {
    console.error("Deduplication query (step 1) failed:", error);
    return false;
  }

  if (!recentSignals || recentSignals.length === 0) {
    return false;
  }

  // Step 2: Get company content_tags for those content_ids
  const signalItemIds = recentSignals.map((s) => s.content_id);
  const { data: companyTags, error: tagsError } = await supabase
    .from("content_tags")
    .select("value, content_id, entity_id")
    .in("content_id", signalItemIds)
    .eq("dimension", "company");

  if (tagsError) {
    console.error("Deduplication query (step 2) failed:", tagsError);
    return false;
  }

  if (!companyTags || companyTags.length === 0) {
    return false;
  }

  // Step 3: Check for company overlap
  const newKeys = new Set([
    ...entityIds.map((id) => `eid:${id}`),
    ...companies.map((c) => `name:${c.toLowerCase()}`),
  ]);
  const existingKeys = new Set(
    companyTags.map((t: any) =>
      t.entity_id ? `eid:${t.entity_id}` : `name:${t.value.toLowerCase()}`
    )
  );
  for (const key of Array.from(newKeys)) {
    if (existingKeys.has(key)) return true;
  }
  return false;
}

async function checkDuplicateSummary(
  supabase: ReturnType<typeof getServiceClient>,
  signalType: string,
  summary: string
): Promise<boolean> {
  if (!summary) return false;
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentSignals, error } = await supabase
    .from("signals")
    .select("summary")
    .eq("signal_type", signalType)
    .gte("created_at", sevenDaysAgo)
    .limit(100); // Limit to avoid huge fetches
  if (error) {
    console.error("Summary deduplication query failed:", error);
    return false;
  }
  if (!recentSignals || recentSignals.length === 0) {
    return false;
  }
  for (const existing of recentSignals) {
    if (jaccardSimilarity(summary, existing.summary) >= 0.6) {
      return true;
    }
  }
  return false;
}

// Vercel cron invokes scheduled paths with GET. Only the shared secret is
// accepted here: a session cookie must never be enough to start a run from a
// plain link or navigation.
export async function GET(req: NextRequest) {
  if (!hasValidCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runExtraction(chainDepth(req));
}

export async function POST(req: NextRequest) {
  // Scheduled / chained calls carry the shared secret; the admin UI carries an
  // admin session.
  // The chain depth is only honoured on secret-authenticated (chained) calls.
  let depth = 0;
  if (hasValidCronSecret(req)) {
    depth = chainDepth(req);
  } else {
    const auth = await requireAdmin();
    if (auth instanceof NextResponse) return auth;
  }
  return runExtraction(depth);
}

async function runExtraction(depth: number) {
  const supabase = getServiceClient();

  // Change 2: Use signals_extracted_at flag instead of re-scanning all content
  const { data: items, error: fetchError } = await supabase
    .from("content")
    .select("id, title, body, tags")
    .is("signals_extracted_at", null) // Only items that haven't been processed
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(100); // Process up to 100 unprocessed items at a time

  if (fetchError) {
    return NextResponse.json({ error: fetchError.message }, { status: 500 });
  }

  const eligible = (items || []).filter((item) => {
    const tags = (item.tags as Record<string, string[]>) || {};
    return tags.company?.length > 0 && tags.category?.length > 0;
  });

  const results: { id: string; title: string; status: string; detail?: string }[] = [];
  // Ids of signals actually inserted this run — the alert fan-out input.
  const insertedSignalIds: string[] = [];

  for (const item of eligible) {
    const tags = (item.tags as Record<string, string[]>) || {};
    const companies = tags.company || [];
    const categories = tags.category || [];

    // Entity extraction for dedup
    const { data: itemTags } = await supabase
      .from("content_tags")
      .select("entity_id")
      .eq("content_id", item.id)
      .eq("dimension", "company")
      .not("entity_id", "is", null);
    const entityIds = (itemTags || []).map((t: any) => t.entity_id);

    // Pre-dedup: skip Gemini if company already has a recent signal of a likely type
    const likelyTypes = inferLikelySignalTypes(categories);
    if (likelyTypes.length > 0) {
      let preDeduped = false;
      for (const type of likelyTypes) {
        const preDedup = await checkDuplicateSignal(supabase, companies, entityIds, type);
        if (preDedup) {
          results.push({ id: item.id, title: item.title.slice(0, 60), status: "deduped", detail: `Pre-dedup: ${type}` });
          await supabase.from("content").update({ signals_extracted_at: new Date().toISOString() }).eq("id", item.id);
          preDeduped = true;
          break;
        }
      }
      if (preDeduped) continue;
    }

    const signal = await callGemini(item.title, item.body || "", companies, categories);

    if ("error" in signal) {
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "llm_error", detail: signal.error });
      // Still mark as processed to avoid retrying failed items
      await supabase
        .from("content")
        .update({ signals_extracted_at: new Date().toISOString() })
        .eq("id", item.id);
      continue;
    }

        // Deduplication based on actual signal_type (post-Gemini)
    const isDuplicate = await checkDuplicateSignal(supabase, companies, entityIds, signal.signal_type);
    if (isDuplicate) {
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "deduped", detail: `Duplicate for ${signal.signal_type}` });
      await supabase.from("content").update({ signals_extracted_at: new Date().toISOString() }).eq("id", item.id);
      continue;
    }

    // Summary similarity dedup
    const isSummaryDuplicate = await checkDuplicateSummary(supabase, signal.signal_type, signal.summary);
    if (isSummaryDuplicate) {
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "deduped", detail: `Summary duplicate for ${signal.signal_type}` });
      await supabase.from("content").update({ signals_extracted_at: new Date().toISOString() }).eq("id", item.id);
      continue;
    }

    // Score threshold
    if (signal.investment_relevance_score < 0.65) {
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "low_score", detail: `Score ${signal.investment_relevance_score.toFixed(2)} below threshold` });
      await supabase.from("content").update({ signals_extracted_at: new Date().toISOString() }).eq("id", item.id);
      continue;
    }

    const { data: insertedSignal, error: insertError } = await supabase
      .from("signals")
      .insert({
        content_id: item.id,
        signal_type: signal.signal_type,
        summary: signal.summary,
        investment_relevance_score: signal.investment_relevance_score,
        raw_llm_output: signal as any,
        model_used: "gemini-2.5-flash-lite",
      })
      .select("id");

    if (insertError) {
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "insert_error", detail: insertError.message });
    } else {
      const newId = insertedSignal?.[0]?.id;
      if (newId) insertedSignalIds.push(newId);
      results.push({ id: item.id, title: item.title.slice(0, 60), status: "ok", detail: `${signal.signal_type} (${signal.investment_relevance_score.toFixed(2)})` });
    }

    // Change 2: Set signals_extracted_at on every processed item
    await supabase
      .from("content")
      .update({ signals_extracted_at: new Date().toISOString() })
      .eq("id", item.id);
  }

  // Self-chain: if there are more unprocessed items, trigger next batch
  const { count: remaining } = await supabase
    .from("content")
    .select("id", { count: "exact", head: true })
    .is("signals_extracted_at", null);

  // Every eligible item is stamped above, so `eligible.length` is the number
  // of items this batch moved out of the queue. Items without company and
  // category tags are not stamped; a batch made only of those makes no
  // progress and must not chain (it would re-select the same rows forever).
  if (shouldChain(depth, eligible.length, remaining)) {
    const baseUrl = process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000";
    // Fire and forget — don't await
    fetch(`${baseUrl}/api/admin/extract-signals`, {
      method: "POST",
      headers: chainHeaders(depth),
    }).catch(() => {});
  }

  // ── Alert fan-out + weekly email digest (docs/specs/watchlists-alerts.md §3-4) ──
  // Both ride the tail of this existing cron so no third Vercel cron slot is
  // needed (Hobby caps at 2). Each degrades to a logged no-op when its config
  // is unset (fan-out: Supabase service role; digest: RESEND_API_KEY/DIGEST_FROM)
  // and neither may fail the cron, so both are wrapped.
  let alertsCreated = 0;
  try {
    const fanOut = await fanOutAlerts(insertedSignalIds);
    alertsCreated = fanOut.created;
  } catch (err) {
    console.error("[extract-signals] alert fan-out threw:", err);
  }

  // Weekly digest pass: itself gated to Monday UTC + >=6 days per user, so it
  // is a cheap no-op on every other invocation and idempotent on retries.
  let digest: WeeklyDigestResult | null = null;
  try {
    digest = await sendWeeklyDigests();
  } catch (err) {
    console.error("[extract-signals] weekly digest pass threw:", err);
  }

  const { count: totalSignals } = await supabase
    .from("signals")
    .select("*", { count: "exact", head: true });

  const extracted = results.filter((r) => r.status === "ok").length;
  const errors = results.filter((r) => r.status !== "ok" && r.status !== "deduped");
  const deduped = results.filter((r) => r.status === "deduped").length;

  return NextResponse.json({
    ok: true,
    summary: {
      eligible: eligible.length,
      processed: eligible.length,
      extracted,
      deduped,
      errors: errors.length,
      totalSignalsInDb: totalSignals,
      remaining,
      alertsCreated,
      digest,
    },
    deduped: deduped > 0 ? results.filter(r => r.status === "deduped").slice(0, 10) : undefined,
    errors: errors.length > 0 ? errors : undefined,
    results: results.slice(0, 20),
  });
}