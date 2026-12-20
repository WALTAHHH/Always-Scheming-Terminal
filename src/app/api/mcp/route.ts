import { NextRequest, NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { requireApiKey } from "@/lib/api-auth";
import { isDemoKeyOwner } from "@/lib/api-keys-shared";
import { BRIEF_MODEL, briefSources, retrieveBriefArticles, synthesizeBrief } from "@/lib/brief";
import { companyNotFound, resolveCompany, rowsTaggedWith } from "@/lib/company-lookup";
import { loadOwnership } from "@/lib/ownership-server";
import { findSavedFilter, listSavedFilters, runSavedFilter } from "@/lib/saved-filters-server";
import { userIdFromKeyOwner } from "@/lib/api-keys";
import { SIGNAL_TYPES } from "@/lib/signal-prompt";
import { KNOWN_THEMES } from "@/lib/tagger";
import { z } from "zod";
import { shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function makeSupabase() {
  return createClient<Database>(supabaseUrl, supabaseKey, {
    auth: { persistSession: false },
  });
}

const DEMO_KEY_BRIEF_ERROR =
  "The demo key cannot run briefs. Sign in and create your own key under Profile, Plan & API.";

const NO_ACCOUNT_NOTE =
  "This key belongs to no user account (the public demo key or an admin-made key), so it has no saved filters. A key the user makes on their AST profile sees their saved filters.";

const SIGNAL_TYPE_ENUM = z.enum(SIGNAL_TYPES);
const THEME_ENUM = z.enum(KNOWN_THEMES as [string, ...string[]]);

/** Sent to clients on initialize; tells the model which tool answers which question. */
const SERVER_INSTRUCTIONS = `Always Scheming Terminal (AST) covers the gaming industry for investors: news, investment signals and about 75 tracked companies.
- One company ("what's going on with Tencent?"): call ast_get_company with its name, alias or ticker. It returns the profile, who owns it, what it owns, and its recent signals.
- Deals, earnings, layoffs and other events across the industry: ast_get_signals, filtered by signal_type, company or since.
- Raw news items: ast_get_items, filtered by company, dates, importance or theme. Frontier tech (world models, smart glasses, voice AI and the like) has no signals by design; find it with ast_get_items and a theme such as world-models.
- A written answer with citations: ast_brief (costs more; not available to the public demo key).
- The user's own saved feed filters ("my Tencent filter", "what's new in my saved searches?"): ast_get_saved_filters lists them; ast_run_saved_filter returns the newest items one matches, the same items the user sees in their feed.
Scores run 0 to 1; 0.5 and above is notable. Dates are ISO 8601. Each signal and item carries a source URL to cite.`;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function errorResult(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

// ── Build MCP server with tools ───────────────────────────────────────────────

function buildMcpServer(keyOwner: string) {
  // Saved filters belong to an account; only a key a user made has one.
  const ownerUserId = userIdFromKeyOwner(keyOwner);
  const server = new McpServer({ name: "ast", version: "1.2.0" }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    "ast_get_signals",
    {
      title: "Investment signals",
      description:
        "Get recent investment signals (M&A, fundraising, earnings, layoffs, leadership…) extracted from gaming industry news. Each signal has a relevance score (0-1) with a one-sentence reasoning and the ratings it is computed from (listed_impact 0-3, scale 0-3, certainty 0-2, format), the tagged companies, a source URL, and report_count for how many reports of the same story were merged into it. Ordered newest first by publish date.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().describe("Max stories to return, after same-story merging (default 10)"),
        min_score: z.number().min(0).max(1).optional().describe("Min investment relevance 0-1 (default 0.3)"),
        signal_type: SIGNAL_TYPE_ENUM.optional().describe("Filter to one signal type"),
        company: z.string().optional().describe("Company name, alias or ticker, e.g. 'Take-Two' or 'TTWO'"),
        since: z
          .string()
          .refine((v) => !Number.isNaN(Date.parse(v)), { message: "since must be an ISO date, e.g. 2026-12-01" })
          .optional()
          .describe("Only stories published on or after this ISO date, e.g. 2026-12-01"),
      },
      annotations: { title: "Investment signals", ...READ_ONLY },
    },
    async ({ limit = 10, min_score = 0.3, signal_type, company, since }) => {
      const sb = makeSupabase();
      let entityId: string | null = null;
      if (company) {
        const found = await resolveCompany(sb, company);
        if (!found) return errorResult(companyNotFound(company));
        entityId = found.id;
      }
      const filtered = Boolean(entityId || since);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q = (sb as any)
        .from("signals")
        .select(SIGNAL_SELECT)
        .gte("investment_relevance_score", min_score)
        .order("created_at", { ascending: false })
        // Read extra rows: same-story merging folds several into one, and
        // company and date filters apply after the read.
        .limit(filtered ? 500 : Math.min(limit * 3, 150));
      if (signal_type) q = q.eq("signal_type", signal_type);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      let rows = (data ?? []) as RawSignalRow[];
      if (entityId) rows = rowsTaggedWith(rows, entityId);
      // Same fields and same-story merging as /api/v1/signals.
      return textResult(shapeSignals(rows, { since }).slice(0, limit));
    }
  );

  server.registerTool(
    "ast_get_items",
    {
      title: "News items",
      description:
        "Get recent gaming industry news items with source URL, publish date, a body excerpt from the feed (up to 1,000 characters, may be null), tags (company, platform, category, theme), importance score and origin_cluster_id, newest first. Items that share an origin_cluster_id report the same story; count distinct values to count independent origins. Filter by theme for frontier topics, e.g. world-models, voice-ai, smart-glasses, xr-input, ai-dev-tools, ai-game-creation, generative-npcs, patents.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe("Max items (default 20)"),
        date_from: z.string().optional().describe("ISO date, e.g. 2026-08-01"),
        date_to: z.string().optional().describe("ISO date"),
        entity: z.string().optional().describe("Company name, alias or ticker, e.g. 'Roblox' or 'RBLX'"),
        min_importance: z.number().min(0).max(1).optional().describe("Min importance score (0.4+ for high-signal only)"),
        theme: THEME_ENUM.optional().describe("Only items tagged with this theme, e.g. 'world-models'"),
      },
      annotations: { title: "News items", ...READ_ONLY },
    },
    async ({ limit = 20, date_from, date_to, min_importance, entity, theme }) => {
      const sb = makeSupabase();
      let entityId: string | null = null;
      if (entity) {
        const found = await resolveCompany(sb, entity);
        if (!found) return errorResult(companyNotFound(entity));
        entityId = found.id;
      }
      // With a company, a second, inner-joined embed of the tags keeps only
      // items tagged with it. The filter runs in the database, so the newest
      // items come back however much coverage the company has.
      // A theme works the same way, through its own inner-joined embed.
      const select = [
        "id, title, url, body, published_at, importance_score, origin_cluster_id, content_tags(dimension, value)",
        entityId ? "company_tag:content_tags!inner(entity_id)" : "",
        theme ? "theme_tag:content_tags!inner(dimension, value)" : "",
      ]
        .filter(Boolean)
        .join(", ");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q = (sb as any)
        .from("content")
        .select(select)
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (entityId) q = q.eq("company_tag.entity_id", entityId);
      if (theme) q = q.eq("theme_tag.dimension", "theme").eq("theme_tag.value", theme);
      if (date_from) q = q.gte("published_at", date_from);
      if (date_to) q = q.lte("published_at", date_to);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (min_importance != null) q = (q as any).gte("importance_score", min_importance);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const items = ((data ?? []) as Array<Record<string, unknown>>).map(({ company_tag, theme_tag, ...item }) => ({
        ...item,
        // An item that repeats no earlier story is its own origin.
        origin_cluster_id: item.origin_cluster_id ?? item.id,
      }));
      return textResult(items);
    }
  );

  server.registerTool(
    "ast_get_entities",
    {
      title: "Tracked companies",
      description:
        "List the gaming companies AST tracks: canonical name, ticker, exchange, segment, market cap (billions USD) and whether it is public. Use ast_get_company for one company in depth.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe("Max entities (default 100)"),
        entity_type: z.string().optional().describe("Filter by type, e.g. 'company'"),
        segment: z.string().optional().describe("Filter by segment, e.g. 'mobile' or 'platform'"),
      },
      annotations: { title: "Tracked companies", ...READ_ONLY },
    },
    async ({ limit = 100, entity_type, segment }) => {
      const sb = makeSupabase();
      let q = sb
        .from("entities")
        .select("id, canonical_name, entity_type, ticker, exchange, segment, market_cap_b, is_public")
        .order("canonical_name", { ascending: true })
        .limit(limit);
      if (entity_type) q = q.eq("entity_type", entity_type);
      if (segment) q = q.eq("segment", segment);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return textResult(data ?? []);
    }
  );

  server.registerTool(
    "ast_get_company",
    {
      title: "Company profile",
      description:
        "Everything AST knows about one gaming company in one call: profile (ticker, exchange, segment, market cap, description, aliases), who owns it and what it owns (with stakes), and its recent investment signals. Accepts a name, alias or ticker.",
      inputSchema: {
        company: z.string().min(1).describe("Company name, alias or ticker, e.g. 'Tencent', 'EA' or 'TTWO'"),
        signals_limit: z.number().int().min(0).max(20).optional().describe("Recent signals to include (default 5)"),
      },
      annotations: { title: "Company profile", ...READ_ONLY },
    },
    async ({ company, signals_limit = 5 }) => {
      const sb = makeSupabase();
      const found = await resolveCompany(sb, company);
      if (!found) return errorResult(companyNotFound(company));

      const ownership = await loadOwnership(sb, found.id);
      let signals: ReturnType<typeof shapeSignals> = [];
      if (signals_limit > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (sb as any)
          .from("signals")
          .select(SIGNAL_SELECT)
          .order("created_at", { ascending: false })
          .limit(500);
        if (error) throw new Error(error.message);
        signals = shapeSignals(rowsTaggedWith((data ?? []) as RawSignalRow[], found.id)).slice(0, signals_limit);
      }

      const { entity_aliases, ...profile } = found;
      return textResult({
        ...profile,
        aliases: (entity_aliases ?? []).map((a) => a.alias),
        owners: ownership.owners,
        holdings: ownership.holdings,
        recent_signals: signals,
      });
    }
  );

  server.registerTool(
    "ast_brief",
    {
      title: "Research brief",
      description:
        "Get a synthesized brief answering a natural-language question about gaming industry news, with numbered citations into the source items it used. Retrieval-augmented over AST's item database. Best for questions like 'What happened with Roblox in the last 30 days?' or 'Summarize recent M&A activity.' Not available to the public demo key.",
      inputSchema: {
        query: z.string().min(1).describe("Natural language question about gaming industry news"),
        limit: z.number().int().min(1).max(20).optional().describe("Source items to retrieve (default 5)"),
        date_from: z.string().optional().describe("ISO date to restrict source items"),
        entity: z.string().optional().describe("Company name as AST tags it, e.g. 'Roblox'"),
      },
      annotations: { title: "Research brief", ...READ_ONLY, idempotentHint: false },
    },
    async ({ query, limit = 5, date_from, entity }) => {
      // Same rule as /api/v1/brief: the public demo key covers the free read
      // tools, not briefs, which spend on embeddings and Gemini.
      if (isDemoKeyOwner(keyOwner)) return errorResult(DEMO_KEY_BRIEF_ERROR);
      const sb = makeSupabase();
      const articles = await retrieveBriefArticles(sb, { query, k: Math.min(limit, 20), date_from, entity });
      const synthesis = await synthesizeBrief(query, articles);
      if (!synthesis.ok) return errorResult(synthesis.error);
      return textResult({ brief: synthesis.text, sources: briefSources(articles), model: BRIEF_MODEL });
    }
  );

  server.registerTool(
    "ast_get_saved_filters",
    {
      title: "Saved filters",
      description:
        "List the feed filter sets the user saved in AST: each has an id, a name, its filters (sources, categories, platforms, themes, companies, segments, search text, and whether items must match any or all of them) and a one-line description. Run one with ast_run_saved_filter. The user saves and deletes sets in AST's filter drawer; this tool only reads them.",
      inputSchema: {},
      annotations: { title: "Saved filters", ...READ_ONLY },
    },
    async () => {
      if (!ownerUserId) {
        return textResult({ saved_filters: [], note: NO_ACCOUNT_NOTE });
      }
      const saved = await listSavedFilters(makeSupabase(), ownerUserId);
      return textResult({
        saved_filters: saved,
        ...(saved.length === 0 ? { note: "The user has not saved any filters yet. They save them from the Filter drawer on the AST feed." } : {}),
      });
    }
  );

  server.registerTool(
    "ast_run_saved_filter",
    {
      title: "Run a saved filter",
      description:
        "Get the newest news items that match one of the user's saved filter sets, by the same rule as the AST feed, newest first. Each item has its title, source URL, source name, publish date, importance score and tags. The answer also says how many items were read (scanned), how far back (scanned_back_to) and whether that covered the whole date range (scan_complete).",
      inputSchema: {
        filter: z.string().min(1).describe("The saved filter's name (any case) or id, from ast_get_saved_filters"),
        limit: z.number().int().min(1).max(100).optional().describe("Max items (default 20)"),
        date_from: z
          .string()
          .refine((v) => !Number.isNaN(Date.parse(v)), { message: "date_from must be an ISO date, e.g. 2026-12-01" })
          .optional()
          .describe("Only items published on or after this ISO date"),
        date_to: z
          .string()
          .refine((v) => !Number.isNaN(Date.parse(v)), { message: "date_to must be an ISO date, e.g. 2026-12-01" })
          .optional()
          .describe("Only items published on or before this ISO date"),
      },
      annotations: { title: "Run a saved filter", ...READ_ONLY },
    },
    async ({ filter, limit = 20, date_from, date_to }) => {
      if (!ownerUserId) return errorResult(NO_ACCOUNT_NOTE);
      const sb = makeSupabase();
      const saved = await findSavedFilter(sb, ownerUserId, filter);
      if (!saved) {
        const names = (await listSavedFilters(sb, ownerUserId)).map((f) => f.name);
        return errorResult(
          names.length > 0
            ? `No saved filter "${filter}". The user's saved filters: ${names.join(", ")}.`
            : `No saved filter "${filter}". The user has not saved any filters yet.`
        );
      }
      const result = await runSavedFilter(sb, saved.filters, { limit, dateFrom: date_from, dateTo: date_to });
      return textResult({ saved_filter: { id: saved.id, name: saved.name, description: saved.description }, ...result });
    }
  );

  return server;
}

// ── Request handler ───────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  // Auth — same api_keys table as /api/v1/*
  const authResult = await requireApiKey(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const server = buildMcpServer(authResult.owner);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true,      // return plain JSON, not SSE stream
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    await server.close();
    return response;
  } catch (err) {
    console.error("[mcp] error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "internal error" },
      { status: 500 }
    );
  }
}

// MCP spec requires GET to return 405 for stateless servers
export async function GET() {
  return NextResponse.json(
    { error: "MCP server is stateless — use POST" },
    { status: 405 }
  );
}
