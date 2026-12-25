import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { withApiAnalytics } from "@/lib/analytics-server";
import { requireApiKey } from "@/lib/api-auth";
import { isDemoKeyOwner } from "@/lib/api-keys-shared";
import { hiddenRange, recentOnlyNotice, recentStart } from "@/lib/api-limits";
import { parseIsoDate, parseLimit, parseScore, parseSignalType } from "@/lib/api-params";
import { resolveCompany, unknownCompanyParam } from "@/lib/company-lookup";
import {
  encodeItemsCursor,
  itemsCursorFilter,
  parseItemsCursor,
  parseTheme,
  unknownItemsParam,
} from "@/lib/items-api";
import { getActiveTaxonomy, themeNames } from "@/lib/custom-tags";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export const GET = withApiAnalytics("items", handleGet);

async function handleGet(request: Request) {
  const auth = await requireApiKey(request);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(request.url);

  // A parameter this route does not know (offset, a typo) would otherwise be
  // ignored silently, and a caller would page through the same rows.
  const unknown = unknownItemsParam(searchParams);
  if (unknown) return badRequest(unknown);

  const sourceId = searchParams.get("source_id");
  const limitParam = parseLimit(searchParams.get("limit"), 50, 100);
  if (!limitParam.ok) return badRequest(limitParam.error);
  const typeParam = parseSignalType(searchParams.get("signal_type"));
  if (!typeParam.ok) return badRequest(typeParam.error);
  const importanceParam = parseScore("min_importance", searchParams.get("min_importance"));
  if (!importanceParam.ok) return badRequest(importanceParam.error);
  const rawTheme = searchParams.get("theme");
  // Admin > Tags changes (decisions 040, 043) are read only when a theme was asked for.
  const names = rawTheme
    ? themeNames(await getActiveTaxonomy(createClient<Database>(supabaseUrl, supabaseKey, { auth: { persistSession: false } })))
    : { extra: [], hidden: [] };
  const themeParam = parseTheme(rawTheme, names.extra, names.hidden);
  if (!themeParam.ok) return badRequest(themeParam.error);
  const cursorParam = parseItemsCursor(searchParams.get("cursor"));
  if (!cursorParam.ok) return badRequest(cursorParam.error);
  const fromParam = parseIsoDate("date_from", searchParams.get("date_from"));
  if (!fromParam.ok) return badRequest(fromParam.error);
  const toParam = parseIsoDate("date_to", searchParams.get("date_to"));
  if (!toParam.ok) return badRequest(toParam.error);
  const limit = limitParam.value;
  const signalType = typeParam.value;
  const minImportance = importanceParam.value;
  const cursor = cursorParam.value;
  const theme = themeParam.value;
  const recentOnly = isDemoKeyOwner(auth.owner);
  const dateFrom = recentOnly ? recentStart(fromParam.value) : fromParam.value;
  const dateTo = toParam.value;

  const supabase = createClient<Database>(supabaseUrl, supabaseKey);

  const companyName = searchParams.get("company");
  const company = companyName ? await resolveCompany(supabase, companyName) : null;
  if (companyName && !company) return badRequest(unknownCompanyParam(companyName));

  // With a signal_type filter the signals embed is an inner join, so only
  // items that carry a signal of that type come back. A plain embed would
  // filter the embedded signals but still return every item.
  const signalsEmbed = signalType ? "signals!inner" : "signals";

  const select = `
      id,
      title,
      url,
      body,
      author,
      published_at,
      ingested_at,
      importance_score,
      origin_cluster_id,
      source_id,
      sources (name, url, source_type),
      content_tags (dimension, value, entity_id),
      ${signalsEmbed} (id, signal_type, summary, investment_relevance_score, created_at)
      ${theme ? ", theme_tag:content_tags!inner(dimension, value)" : ""}
      ${company ? ", company_tag:content_tags!inner(entity_id)" : ""}
    `;

  // The filters every page shares. `total` counts them without the cursor,
  // so it is the same on every page of one listing.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyFilters = (query: any, from: string | null = dateFrom) => {
    if (sourceId) query = query.eq("source_id", sourceId);
    if (from) query = query.gte("published_at", from);
    if (dateTo) query = query.lte("published_at", dateTo);
    if (signalType) query = query.eq("signals.signal_type", signalType);
    if (minImportance !== null) query = query.gte("importance_score", minImportance);
    // A second, inner-joined embed of the tags keeps only items with the theme.
    if (theme) query = query.eq("theme_tag.dimension", "theme").eq("theme_tag.value", theme);
    if (company) query = query.eq("company_tag.entity_id", company.id);
    return query;
  };

  let pageQuery = applyFilters(
    supabase
      .from("content")
      .select(select)
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(limit)
  );
  if (cursor && "legacyPublishedAt" in cursor) {
    pageQuery = pageQuery.lt("published_at", cursor.legacyPublishedAt);
  } else if (cursor) {
    pageQuery = pageQuery.or(itemsCursorFilter(cursor));
  }

  const countQuery = () =>
    supabase
      .from("content")
      .select(
        [
          "id",
          signalType ? "signals!inner(signal_type)" : "",
          theme ? "theme_tag:content_tags!inner(dimension, value)" : "",
          company ? "company_tag:content_tags!inner(entity_id)" : "",
        ]
          .filter(Boolean)
          .join(", "),
        { count: "exact", head: true }
      );
  // What the demo key cannot see: counted for the notice, never returned.
  const hidden = recentOnly ? hiddenRange(fromParam.value) : null;
  const hiddenQuery = hidden ? applyFilters(countQuery(), hidden.from).lt("published_at", hidden.before) : null;

  const [page, totalResult, hiddenResult] = await Promise.all([pageQuery, applyFilters(countQuery()), hiddenQuery]);

  if (page.error) {
    return NextResponse.json({ error: page.error.message }, { status: 500 });
  }
  if (totalResult.error) {
    return NextResponse.json({ error: totalResult.error.message }, { status: 500 });
  }

  // The theme and company embeds only filter; they are not part of the item. An item that
  // repeats no earlier story is its own origin.
  const data = (
    (page.data ?? []) as Array<{
      id: string;
      published_at: string | null;
      origin_cluster_id?: string | null;
      theme_tag?: unknown;
      company_tag?: unknown;
    }>
  ).map(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    ({ theme_tag, company_tag, ...item }) => ({ ...item, origin_cluster_id: item.origin_cluster_id ?? item.id })
  );
  const last = data[data.length - 1];
  const nextCursor =
    data.length === limit && last ? encodeItemsCursor({ publishedAt: last.published_at, id: last.id }) : null;

  return NextResponse.json({
    data,
    // Rows on this page. `total` is every row that matches the filters.
    count: data.length,
    total: totalResult.count ?? 0,
    next_cursor: nextCursor,
    ...(recentOnly ? { notice: recentOnlyNotice(hiddenResult?.count ?? 0) } : {}),
  });
}
