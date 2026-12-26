import { NextRequest, NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { countMcpMessage } from "@/lib/analytics-server";
import { requireMcpAccess, type ApiAccess } from "@/lib/api-auth";
import { isDemoKeyOwner } from "@/lib/api-keys-shared";
import { RECENT_ONLY_NOTICE, SAVED_FILTERS_ERROR, briefLimitError, countBrief, hiddenRange, recentCutoff, recentOnlyNotice, recentStart } from "@/lib/api-limits";
import { answerBrief } from "@/lib/brief";
import { isIsoDate } from "@/lib/api-params";
import { listEntities } from "@/lib/entity-list";
import { companyNotFound, resolveCompany, rowsTaggedWith } from "@/lib/company-lookup";
import { loadOwnership } from "@/lib/ownership-server";
import { findSavedFilter, listSavedFilters, runSavedFilter } from "@/lib/saved-filters-server";
import { userIdFromKeyOwner } from "@/lib/api-keys";
import { MCP_SIGN_IN_STAGE } from "@/lib/mcp-oauth";
import { MCP_TOOLS, SERVER_INSTRUCTIONS, toolInfo } from "@/lib/mcp-tools";
import { SIGNAL_TYPES } from "@/lib/signal-prompt";
import { KNOWN_THEMES } from "@/lib/tagger";
import { parseTheme } from "@/lib/items-api";
import { getActiveTaxonomy, themeNames } from "@/lib/custom-tags";
import { DEFAULT_STORIES, MAX_STORIES, findNewStories, parseStart } from "@/lib/new-stories";
import { z } from "zod";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";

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
  "This key belongs to no user account (the public demo key or an admin-made key), so it has no saved filters. On Pro and API, a key the user makes on their AST profile sees their saved filters.";

const SIGNAL_TYPE_ENUM = z.enum(SIGNAL_TYPES);
// A free string, checked in the handler, so themes an admin adds in
// Admin > Tags (decision 040) work without a deploy.
const THEME_PARAM = z.string();

/**
 * A tool's input. Without this the SDK drops a name it does not know and runs
 * the tool unfiltered, and the agent cannot tell. The error lists the real names.
 */
function strictInput<T extends z.ZodRawShape>(shape: T) {
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `Unknown parameter ${issue.keys.map((k) => `"${k}"`).join(", ")}. Accepted: ${Object.keys(shape).join(", ")}`
        : undefined,
  });
}

const isoDate = (name: string, meaning: string) =>
  z
    .string()
    .refine(isIsoDate, { message: `${name} must be an ISO date, e.g. 2026-12-01` })
    .optional()
    .describe(meaning);

const COMPANY_INPUT = z.string().min(1).optional().describe("Company name, alias or ticker, e.g. 'Roblox' or 'RBLX'");
/** `company` was `entity` before Dec 2026; agents set up then still send it. */
const ENTITY_INPUT = z.string().min(1).optional().describe("Older name for company; use company");
const BOTH_NAMES_ERROR = "Send company or entity, not both. They mean the same.";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** `notice` goes in its own block, so the first one stays the plain JSON answer. */
function textResult(value: unknown, notice?: string) {
  const texts = [JSON.stringify(value, null, 2), ...(notice ? [notice] : [])];
  return { content: texts.map((text) => ({ type: "text" as const, text })) };
}

function errorResult(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

/** ChatGPT reads from each tool that it needs sign-in. */
function describeTool(name: Parameters<typeof toolInfo>[0]) {
  return {
    ...toolInfo(name),
    ...(MCP_SIGN_IN_STAGE !== "off" && {
      _meta: { securitySchemes: [{ type: "oauth2", scopes: ["ast:read"] }] },
    }),
  };
}

// ── Build MCP server with tools ───────────────────────────────────────────────

function buildMcpServer(key: ApiAccess) {
  const keyOwner = key.owner;
  // The public demo key, and a plan with that limit, read recent stories and signals only.
  const { recentOnly } = key.limits;
  const notice = recentOnly ? RECENT_ONLY_NOTICE : undefined;
  /** The notice for signals, counting the older ones among the rows read. */
  const signalsNotice = (rows: RawSignalRow[], asked?: string) => {
    if (!recentOnly) return undefined;
    const hidden = hiddenRange(asked);
    return recentOnlyNotice(hidden ? shapeSignals(rows, { since: hidden.from, until: hidden.before }).length : 0, true);
  };
  const startFrom = (asked?: string) => (recentOnly ? recentStart(asked) : asked);
  // Saved filters belong to an account; only a key a user made has one.
  const ownerUserId = userIdFromKeyOwner(keyOwner);
  const server = new McpServer({ name: "ast", version: "1.2.0" }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    "ast_get_signals",
    {
      ...describeTool("ast_get_signals"),
      inputSchema: strictInput({
        limit: z.number().int().min(1).max(50).optional().describe("Max stories to return, after same-story merging (default 10)"),
        min_score: z.number().min(0).max(1).optional().describe("Min investment relevance 0-1 (default 0.3)"),
        signal_type: SIGNAL_TYPE_ENUM.optional().describe("Filter to one signal type"),
        company: z.string().optional().describe("Company name, alias or ticker, e.g. 'Take-Two' or 'TTWO'"),
        since: isoDate("since", "Only stories published on or after this ISO date, e.g. 2026-12-01"),
      }),
      annotations: { title: "Investment signals", ...READ_ONLY },
    },
    async ({ limit = 10, min_score = 0.3, signal_type, company, since: askedSince }) => {
      const since = startFrom(askedSince);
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
      // Same fields, same-story merging and report counts as /api/v1/signals.
      const storySizes = await loadStorySizes(sb, rows);
      return textResult(shapeSignals(rows, { since, storySizes }).slice(0, limit), signalsNotice(rows, askedSince));
    }
  );

  server.registerTool(
    "ast_get_items",
    {
      ...describeTool("ast_get_items"),
      inputSchema: strictInput({
        limit: z.number().int().min(1).max(100).optional().describe("Max items (default 20)"),
        date_from: isoDate("date_from", "Only items published on or after this ISO date, e.g. 2026-12-01"),
        date_to: isoDate("date_to", "Only items published up to this ISO date or timestamp. A bare date means the start of that day"),
        company: COMPANY_INPUT,
        entity: ENTITY_INPUT,
        min_importance: z.number().min(0).max(1).optional().describe("Min importance score, 0 to 1 (default: no minimum)"),
        theme: THEME_PARAM.optional().describe(`Only items tagged with this theme, e.g. 'world-models'. Built-in themes: ${KNOWN_THEMES.join(", ")}; an unknown theme returns the full list, including themes added since.`),
      }),
      annotations: { title: "News items", ...READ_ONLY },
    },
    async ({ limit = 20, date_from: askedFrom, date_to, min_importance, company, entity, theme: askedTheme }) => {
      const date_from = startFrom(askedFrom);
      const sb = makeSupabase();
      let theme: string | null = null;
      if (askedTheme) {
        const names = themeNames(await getActiveTaxonomy(sb));
        const parsed = parseTheme(askedTheme, names.extra, names.hidden);
        if (!parsed.ok) return errorResult(parsed.error);
        theme = parsed.value;
      }
      if (company && entity) return errorResult(BOTH_NAMES_ERROR);
      const name = company ?? entity;
      let entityId: string | null = null;
      if (name) {
        const found = await resolveCompany(sb, name);
        if (!found) return errorResult(companyNotFound(name));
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
      const filtered = (q: any, from: string | null | undefined) => {
        if (entityId) q = q.eq("company_tag.entity_id", entityId);
        if (theme) q = q.eq("theme_tag.dimension", "theme").eq("theme_tag.value", theme);
        if (from) q = q.gte("published_at", from);
        if (date_to) q = q.lte("published_at", date_to);
        if (min_importance != null) q = q.gte("importance_score", min_importance);
        return q;
      };
      // What a recent-only caller cannot see: counted for the notice, never returned.
      const hidden = recentOnly ? hiddenRange(askedFrom) : null;
      const [{ data, error }, older] = await Promise.all([
        filtered(
          sb.from("content").select(select).order("published_at", { ascending: false, nullsFirst: false }).limit(limit),
          date_from
        ),
        hidden
          ? filtered(sb.from("content").select(select, { count: "exact", head: true }), hidden.from).lt("published_at", hidden.before)
          : null,
      ]);
      if (error) throw new Error(error.message);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const items = ((data ?? []) as Array<Record<string, unknown>>).map(({ company_tag, theme_tag, ...item }) => ({
        ...item,
        // An item that repeats no earlier story is its own origin.
        origin_cluster_id: item.origin_cluster_id ?? item.id,
      }));
      return textResult(items, recentOnly ? recentOnlyNotice(older?.count ?? 0) : undefined);
    }
  );

  server.registerTool(
    "ast_get_new_stories",
    {
      ...describeTool("ast_get_new_stories"),
      inputSchema: strictInput({
        cursor: z.string().optional().describe("The cursor from your last answer, unchanged. Leave out on the first run"),
        since: z.string().optional().describe("First run only: ISO date to start from (default: 24 hours ago). Ignored with a cursor"),
        company: z.string().optional().describe("Company name, alias or ticker, e.g. 'Roblox' or 'RBLX'"),
        theme: THEME_PARAM.optional().describe(`Only stories tagged with this theme, e.g. 'world-models'. Built-in themes: ${KNOWN_THEMES.join(", ")}; an unknown theme returns the full list, including themes added since.`),
        limit: z.number().int().min(1).max(MAX_STORIES).optional().describe(`Max stories (default ${DEFAULT_STORIES})`),
      }),
      annotations: { title: "New stories since last time", ...READ_ONLY },
    },
    async ({ cursor, since, company, theme: askedTheme, limit = DEFAULT_STORIES }) => {
      const start = parseStart({ cursor, since });
      if (!start.ok) return errorResult(start.error);
      const sb = makeSupabase();
      let theme: string | undefined;
      if (askedTheme) {
        const names = themeNames(await getActiveTaxonomy(sb));
        const parsed = parseTheme(askedTheme, names.extra, names.hidden);
        if (!parsed.ok) return errorResult(parsed.error);
        theme = parsed.value ?? undefined;
      }
      const found = company ? await resolveCompany(sb, company) : null;
      if (company && !found) return errorResult(companyNotFound(company));
      const { result, shortened } = await findNewStories(sb, { start: start.value, limit, entityId: found?.id, theme, recentOnly });
      return textResult(result, shortened ? RECENT_ONLY_NOTICE : undefined);
    }
  );

  server.registerTool(
    "ast_get_entities",
    {
      ...describeTool("ast_get_entities"),
      inputSchema: strictInput({
        limit: z.number().int().min(1).max(200).optional().describe("Max entities (default 100)"),
        entity_type: z.string().optional().describe("Filter by type, e.g. 'company'"),
        segment: z.string().optional().describe("Any part of a segment's name, any case, e.g. 'mobile' or 'platform'"),
      }),
      annotations: { title: "Tracked companies", ...READ_ONLY },
    },
    async ({ limit = 100, entity_type, segment }) => {
      const sb = makeSupabase();
      const found = await listEntities(sb, { limit, entityType: entity_type, segment });
      return found.ok ? textResult(found.rows) : errorResult(found.error);
    }
  );

  server.registerTool(
    "ast_get_company",
    {
      ...describeTool("ast_get_company"),
      inputSchema: strictInput({
        company: z.string().min(1).describe("Company name, alias or ticker, e.g. 'Tencent', 'EA' or 'TTWO'"),
        signals_limit: z.number().int().min(0).max(20).optional().describe("Recent signals to include (default 5)"),
      }),
      annotations: { title: "Company profile", ...READ_ONLY },
    },
    async ({ company, signals_limit = 5 }) => {
      const sb = makeSupabase();
      const found = await resolveCompany(sb, company);
      if (!found) return errorResult(companyNotFound(company));

      const ownership = await loadOwnership(sb, found.id);
      let signals: ReturnType<typeof shapeSignals> = [];
      let companyNotice = notice;
      if (signals_limit > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (sb as any)
          .from("signals")
          .select(SIGNAL_SELECT)
          .order("created_at", { ascending: false })
          .limit(500);
        if (error) throw new Error(error.message);
        const rows = rowsTaggedWith((data ?? []) as RawSignalRow[], found.id);
        companyNotice = signalsNotice(rows);
        const storySizes = await loadStorySizes(sb, rows);
        signals = shapeSignals(rows, { since: startFrom(), storySizes }).slice(0, signals_limit);
      }

      const { entity_aliases, ...profile } = found;
      // Apps took "recent" to mean this month, so say which dates these span.
      const published = signals.flatMap((s) => s.published_at ?? []).sort();
      return textResult({
        ...profile,
        aliases: (entity_aliases ?? []).map((a) => a.alias),
        owners: ownership.owners,
        holdings: ownership.holdings,
        recent_signals_published: published.length ? { oldest: published[0], newest: published[published.length - 1] } : null,
        recent_signals: signals,
      }, companyNotice);
    }
  );

  server.registerTool(
    "ast_brief",
    {
      ...describeTool("ast_brief"),
      inputSchema: strictInput({
        query: z.string().min(1).describe("Natural language question about gaming industry news"),
        limit: z.number().int().min(1).max(20).optional().describe("Source items to retrieve (default 5)"),
        date_from: isoDate("date_from", "Only use source items published on or after this ISO date"),
        entity: z.string().optional().describe("Company name as AST tags it, e.g. 'Roblox'"),
      }),
      annotations: { title: "Research brief", ...READ_ONLY, idempotentHint: false },
    },
    async ({ query, limit = 5, date_from, entity }) => {
      // Same rule as /api/v1/brief: the public demo key covers the free read
      // tools, not briefs, which spend on embeddings and Gemini.
      if (isDemoKeyOwner(keyOwner)) return errorResult(DEMO_KEY_BRIEF_ERROR);
      if (!(await countBrief(key)).ok) return errorResult(briefLimitError(key.limits));
      const sb = makeSupabase();
      const result = await answerBrief(sb, { query, k: Math.min(limit, 20), date_from, entity, earliest: recentOnly ? recentCutoff() : undefined });
      return result.ok ? textResult(result.answer, notice) : errorResult(result.error);
    }
  );

  server.registerTool(
    "ast_get_saved_filters",
    {
      ...describeTool("ast_get_saved_filters"),
      // Not strict: some clients send a filler argument to a tool that takes none.
      inputSchema: {},
      annotations: { title: "Saved filters", ...READ_ONLY },
    },
    async () => {
      if (!ownerUserId) {
        return textResult({ saved_filters: [], note: NO_ACCOUNT_NOTE });
      }
      if (!key.limits.savedFilters) return errorResult(SAVED_FILTERS_ERROR);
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
      ...describeTool("ast_run_saved_filter"),
      inputSchema: strictInput({
        filter: z.string().min(1).describe("The saved filter's name (any case) or id, from ast_get_saved_filters"),
        limit: z.number().int().min(1).max(100).optional().describe("Max items (default 20)"),
        date_from: isoDate("date_from", "Only items published on or after this ISO date"),
        date_to: isoDate("date_to", "Only items published on or before this ISO date"),
      }),
      annotations: { title: "Run a saved filter", ...READ_ONLY },
    },
    async ({ filter, limit = 20, date_from, date_to }) => {
      if (!ownerUserId) return errorResult(NO_ACCOUNT_NOTE);
      if (!key.limits.savedFilters) return errorResult(SAVED_FILTERS_ERROR);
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
  // Auth: an API key, or an app connected by signing in
  const authResult = await requireMcpAccess(request);
  if (authResult instanceof NextResponse) return authResult;

  // Each request counts once against the key's limit, so it may carry one
  // message. MCP dropped batches in its 2025-06-18 version.
  const body = await request.clone().json().catch(() => null);
  if (Array.isArray(body)) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Batches are not supported. Send one JSON-RPC message per request." },
      },
      { status: 400 }
    );
  }

  const started = Date.now();
  const count = (answer: Parameters<typeof countMcpMessage>[3]) =>
    countMcpMessage(request, authResult, body, answer, Date.now() - started, Object.keys(MCP_TOOLS));
  try {
    const server = buildMcpServer(authResult);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true,      // return plain JSON, not SSE stream
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    await server.close();
    count(await response.clone().json().catch(() => null));
    return response;
  } catch (err) {
    count(null);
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
