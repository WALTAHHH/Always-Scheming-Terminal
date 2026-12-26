import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  owner: "public",
  /** Limits of the account's plan, over the usual ones. */
  limits: {} as Record<string, unknown>,
  allowance: { ok: true } as { ok: true } | { ok: false; retryAfter: number },
  embed: vi.fn(async () => [1, ...Array(1535).fill(0)] as number[]),
  /** What the story search finds. */
  found: [] as unknown[],
  /** Rows each table answers with, before filters. */
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  calls: [] as Array<[string, string, ...unknown[]]>,
}));

vi.mock("@/lib/api-auth", () => ({
  requireMcpAccess: vi.fn(async () => ({ ok: true, keyId: "k", owner: mocks.owner,
    limits: { recentOnly: mocks.owner === "public", briefsPerDay: 50, savedFilters: true, ...mocks.limits } })),
}));
vi.mock("@/lib/api-limits", async (original) => ({
  ...(await original<typeof import("@/lib/api-limits")>()),
  countBrief: vi.fn(async () => mocks.allowance),
}));
vi.mock("@/lib/embeddings", () => ({ generateEmbedding: mocks.embed }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async (name: string, args: unknown) => {
      mocks.calls.push([name, "rpc", args]);
      return { data: mocks.found, error: null };
    },
    from: (table: string) => {
      let rows = [...(mocks.tables[table] ?? [])];
      const chain: Record<string, unknown> = {};
      const record = (name: string) => (...args: unknown[]) => {
        mocks.calls.push([table, name, ...args]);
        return chain;
      };
      for (const name of ["select", "order", "limit", "gte", "lte", "in", "lt", "or", "range"]) chain[name] = record(name);
      chain.eq = (col: string, v: unknown) => {
        mocks.calls.push([table, "eq", col, v]);
        if (table === "entities" || table === "content_tags" || table === "saved_filters") rows = rows.filter((r) => r[col] === v);
        return chain;
      };
      chain.ilike = (col: string, v: string) => {
        mocks.calls.push([table, "ilike", col, v]);
        const wanted = v.toLowerCase();
        const matches = (cell: string) => (wanted.startsWith("%") ? cell.includes(wanted.slice(1, -1)) : cell === wanted);
        rows = rows.filter((r) => matches(String(r[col] ?? "").toLowerCase()));
        return chain;
      };
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
      return chain;
    },
  }),
}));

import { POST } from "./route";
import { clearTaxonomyCache } from "@/lib/custom-tags";

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await POST(
    new NextRequest("http://x/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()).result;
}

const callTool = (name: string, args: Record<string, unknown>) =>
  rpc("tools/call", { name, arguments: args }) as Promise<{ isError?: boolean; content: Array<{ text: string }> }>;

const PERSONAL = "user:11111111-1111-1111-1111-111111111111";
const roblox = { id: "rb", canonical_name: "Roblox", ticker: "RBLX", entity_aliases: [] };

beforeEach(() => {
  clearTaxonomyCache();
  mocks.embed.mockClear();
  mocks.tables = {};
  mocks.calls = [];
  mocks.owner = PERSONAL;
  mocks.allowance = { ok: true };
  mocks.limits = {};
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("MCP server", () => {
  it("sends instructions that point one-company questions at ast_get_company", async () => {
    const result = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(result.instructions).toMatch(/ast_get_company/);
  });

  it("lists eight tools, all marked read-only", async () => {
    const { tools } = await rpc("tools/list");
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "ast_brief",
      "ast_get_company",
      "ast_get_entities",
      "ast_get_items",
      "ast_get_new_stories",
      "ast_get_saved_filters",
      "ast_get_signals",
      "ast_run_saved_filter",
    ]);
    for (const t of tools) expect(t.annotations.readOnlyHint).toBe(true);
  });
});

const USER_ID = "11111111-1111-1111-1111-111111111111";
const OTHER_ID = "22222222-2222-2222-2222-222222222222";
const savedRows = [
  { id: "f1", user_id: USER_ID, name: "Tencent deals", filters: { companies: ["Tencent"], categories: ["M&A"], mode: "and" }, created_at: null, updated_at: null },
  { id: "f2", user_id: OTHER_ID, name: "Someone else's", filters: { themes: ["ai"] }, created_at: null, updated_at: null },
];
const item = (id: string, tags: Record<string, string[]>) => ({
  id,
  title: `Story ${id}`,
  url: `https://e.com/${id}`,
  body: "",
  published_at: "2026-12-10T00:00:00Z",
  importance_score: 0.5,
  tags,
  sources: { name: "GamesIndustry.biz", active: true },
});

describe("MCP saved filters", () => {
  it("lists only the key owner's saved filters, with a description", async () => {
    mocks.tables = { saved_filters: savedRows };
    const result = await callTool("ast_get_saved_filters", {});
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(result.content[0].text);
    expect(body.saved_filters.map((f: { name: string }) => f.name)).toEqual(["Tencent deals"]);
    expect(body.saved_filters[0].description).toBe("Category: M&A · Company: Tencent · matches all");
    expect(mocks.calls).toContainEqual(["saved_filters", "eq", "user_id", USER_ID]);
  });

  it("gives the demo key an empty list without querying the table", async () => {
    mocks.owner = "public";
    mocks.tables = { saved_filters: savedRows };
    const body = JSON.parse((await callTool("ast_get_saved_filters", {})).content[0].text);
    expect(body.saved_filters).toEqual([]);
    expect(body.note).toMatch(/no user account/);
    expect(mocks.calls.some(([t]) => t === "saved_filters")).toBe(false);
  });

  it("runs a saved filter by name, any case, with the feed's match rule", async () => {
    mocks.tables = {
      saved_filters: savedRows,
      content: [
        item("c1", { company: ["Tencent"], category: ["M&A"] }),
        item("c2", { company: ["Tencent"], category: ["Earnings"] }),
        item("c3", { company: ["Roblox"], category: ["M&A"] }),
      ],
    };
    const result = await callTool("ast_run_saved_filter", { filter: "tencent DEALS" });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(result.content[0].text);
    expect(body.saved_filter.name).toBe("Tencent deals");
    expect(body.data.map((i: { id: string }) => i.id)).toEqual(["c1"]);
    expect(body).toMatchObject({ count: 1, scanned: 3, scan_complete: true });
    expect(body.data[0]).not.toHaveProperty("body");
    // Active sources only, like the feed.
    expect(mocks.calls).toContainEqual(["content", "eq", "sources.active", true]);
  });

  it("cannot run another user's filter, and lists the owner's names instead", async () => {
    mocks.tables = { saved_filters: savedRows, content: [item("c1", { theme: ["ai"] })] };
    const result = await callTool("ast_run_saved_filter", { filter: "Someone else's" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/No saved filter "Someone else's".*Tencent deals/);
    expect(mocks.calls.some(([t]) => t === "content")).toBe(false);
  });
});

describe("MCP ast_get_items", () => {
  it("filters by the company's tagged items when entity is given", async () => {
    mocks.tables = {
      entities: [roblox],
      content_tags: [
        { content_id: "c1", dimension: "company", entity_id: "rb" },
        { content_id: "c2", dimension: "company", entity_id: "other" },
      ],
      content: [{ id: "c1", title: "Roblox raises guidance", company_tag: [{ entity_id: "rb" }] }],
    };
    const result = await callTool("ast_get_items", { entity: "rblx" });
    expect(result.isError).toBeFalsy();
    // Filtered in the database through an inner-joined tag embed, not a long id list.
    expect(mocks.calls).toContainEqual(["content", "eq", "company_tag.entity_id", "rb"]);
    expect(mocks.calls.some(([t, n]) => t === "content" && n === "in")).toBe(false);
    const select = mocks.calls.find(([t, n]) => t === "content" && n === "select")?.[2];
    expect(select).toContain("company_tag:content_tags!inner(entity_id)");
    // The helper embed is not passed on to the agent.
    expect(JSON.parse(result.content[0].text)[0]).not.toHaveProperty("company_tag");
  });

  it("filters by theme through an inner-joined tag embed and returns the body", async () => {
    mocks.tables = {
      content: [{ id: "c1", title: "Genie 4", body: "A world model.", theme_tag: [{ value: "world-models" }] }],
    };
    const result = await callTool("ast_get_items", { theme: "world-models" });
    expect(result.isError).toBeFalsy();
    const select = mocks.calls.find(([t, n]) => t === "content" && n === "select")?.[2];
    expect(select).toContain("theme_tag:content_tags!inner(dimension, value)");
    expect(select).toContain("body");
    expect(mocks.calls).toContainEqual(["content", "eq", "theme_tag.dimension", "theme"]);
    expect(mocks.calls).toContainEqual(["content", "eq", "theme_tag.value", "world-models"]);
    const item = JSON.parse(result.content[0].text)[0];
    expect(item).not.toHaveProperty("theme_tag");
    expect(item.body).toBe("A world model.");
  });

  it("returns origin_cluster_id, falling back to the item's own id", async () => {
    mocks.tables = {
      content: [
        { id: "c2", title: "Echo", origin_cluster_id: "c1" },
        { id: "c1", title: "First", origin_cluster_id: null },
      ],
    };
    const result = await callTool("ast_get_items", {});
    const select = mocks.calls.find(([t, n]) => t === "content" && n === "select")?.[2];
    expect(select).toContain("origin_cluster_id");
    const items = JSON.parse(result.content[0].text);
    expect(items.map((i: { origin_cluster_id: string }) => i.origin_cluster_id)).toEqual(["c1", "c1"]);
  });

  it("accepts a theme an admin added in Admin > Tags", async () => {
    mocks.tables = {
      custom_tags: [{ id: "1", dimension: "theme", slug: "dev-tools", meaning: "Tools", status: "active" }],
      content: [{ id: "c1", title: "Blender add-on", body: null, theme_tag: [{ value: "dev-tools" }] }],
    };
    const result = await callTool("ast_get_items", { theme: "dev-tools" });
    expect(result.isError).toBeFalsy();
    expect(mocks.calls).toContainEqual(["content", "eq", "theme_tag.value", "dev-tools"]);
  });

  it("rejects a theme it does not know", async () => {
    const result = await callTool("ast_get_items", { theme: "world-model" });
    expect(result.isError).toBe(true);
  });

  it("says so, and how to recover, when the company is unknown", async () => {
    const result = await callTool("ast_get_items", { entity: "Nintendo" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/No tracked company matches "Nintendo".*ast_get_entities/);
  });
});

describe("MCP inputs", () => {
  const refused = async (tool: string, args: Record<string, unknown>, message: RegExp) => {
    mocks.calls = [];
    const result = await callTool(tool, args);
    expect(result.isError, tool).toBe(true);
    expect(result.content[0].text, tool).toMatch(message);
    expect(mocks.calls, tool).toEqual([]);
  };

  it("refuses a name it does not know, and lists the real ones, on every tool that takes any", async () => {
    const valid: Record<string, Record<string, unknown>> = {
      ast_get_signals: {},
      ast_get_items: {},
      ast_get_new_stories: {},
      ast_get_entities: {},
      ast_get_company: { company: "Roblox" },
      ast_brief: { query: "q" },
      ast_run_saved_filter: { filter: "x" },
    };
    const { tools } = await rpc("tools/list");
    const withInputs = tools.filter((t: { inputSchema: { properties?: object } }) => Object.keys(t.inputSchema.properties ?? {}).length > 0);
    expect(withInputs.map((t: { name: string }) => t.name).sort()).toEqual(Object.keys(valid).sort());
    for (const tool of withInputs) {
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      const names = Object.keys(tool.inputSchema.properties).join(", ");
      await refused(tool.name, { ...valid[tool.name], compny: "Roblox" }, new RegExp(`Unknown parameter "compny"\\. Accepted: ${names}`));
    }
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("still takes a filler argument on the tool with no inputs", async () => {
    expect((await callTool("ast_get_saved_filters", { random_string: "x" })).isError).toBeFalsy();
  });

  it("refuses dates that are not real ISO dates", async () => {
    await refused("ast_get_signals", { since: "week 5" }, /since must be an ISO date/);
    await refused("ast_get_items", { date_from: "lastweek" }, /date_from must be an ISO date/);
    await refused("ast_get_items", { date_to: "2026-02-30" }, /date_to must be an ISO date/);
    await refused("ast_brief", { query: "q", date_from: "lastweek" }, /date_from must be an ISO date/);
    await refused("ast_run_saved_filter", { filter: "x", date_to: "soon" }, /date_to must be an ISO date/);
  });

  it("takes company on ast_get_items, like the other tools, but not beside entity", async () => {
    mocks.tables = { entities: [roblox], content: [] };
    expect((await callTool("ast_get_items", { company: "rblx" })).isError).toBeFalsy();
    expect(mocks.calls).toContainEqual(["content", "eq", "company_tag.entity_id", "rb"]);
    await refused("ast_get_items", { company: "Roblox", entity: "Nintendo" }, /not both/);
  });
});

describe("MCP ast_get_entities", () => {
  beforeEach(() => {
    mocks.tables = {
      entities: [
        { ...roblox, entity_type: "company", segment: "Platform Holders & Big Tech" },
        { id: "sc", canonical_name: "Supercell", entity_type: "company", segment: "Mobile-First / F2P" },
        { id: "x", canonical_name: "X", entity_type: "company", segment: null },
      ],
    };
  });

  it("finds a segment by any part of its name", async () => {
    const rows = JSON.parse((await callTool("ast_get_entities", { segment: "mobile" })).content[0].text);
    expect(rows.map((r: { id: string }) => r.id)).toEqual(["sc"]);
  });

  it("lists the real values when a filter matches nothing", async () => {
    const result = await callTool("ast_get_entities", { segment: "esports" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe(
      'No tracked company matches segment "esports". Entity types: company. Segments: Mobile-First / F2P; Platform Holders & Big Tech.'
    );
  });
});

describe("MCP ast_get_signals", () => {
  it("rejects a since that is not a date instead of returning an empty list", async () => {
    const result = await callTool("ast_get_signals", { since: "last week" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/since must be an ISO date/);
  });
});

describe("MCP report counts", () => {
  // One signal whose story has two more stored reports that never became signals.
  beforeEach(() => {
    mocks.tables = {
      entities: [roblox],
      signals: [
        {
          id: "s1",
          signal_type: "acquisition",
          summary: "Roblox buys a studio",
          investment_relevance_score: 0.6,
          created_at: "2026-12-10T00:00:00Z",
          content: { id: "c1", title: "Roblox buys a studio", url: "https://e.com/1", published_at: "2026-12-10T00:00:00Z", origin_cluster_id: null, content_tags: [{ dimension: "company", entity_id: "rb", value: "Roblox" }] },
        },
      ],
      content: [{ origin_cluster_id: "c1" }, { origin_cluster_id: "c1" }],
    };
  });

  it("ast_get_signals counts every stored report of a story", async () => {
    const body = JSON.parse((await callTool("ast_get_signals", {})).content[0].text);
    expect(body).toMatchObject([{ id: "s1", report_count: 3 }]);
    expect(mocks.calls).toContainEqual(["content", "in", "origin_cluster_id", ["c1"]]);
  });

  it("ast_get_company counts them too", async () => {
    const body = JSON.parse((await callTool("ast_get_company", { company: "Roblox" })).content[0].text);
    expect(body.recent_signals).toMatchObject([{ id: "s1", report_count: 3 }]);
  });
});

describe("MCP ast_get_company", () => {
  it("returns the profile, ownership and recent signals tagged with that company", async () => {
    mocks.tables = {
      entities: [{ ...roblox, entity_aliases: [{ alias: "Roblox Corp" }] }],
      entity_ownership: [],
      signals: [
        {
          id: "s1",
          signal_type: "earnings",
          summary: "Roblox beats",
          investment_relevance_score: 0.6,
          created_at: "2026-12-10T00:00:00Z",
          content: { id: "c1", title: "Roblox beats", url: "https://e.com/1", published_at: "2026-12-10T00:00:00Z", content_tags: [{ dimension: "company", entity_id: "rb", value: "Roblox" }] },
        },
        {
          id: "s2",
          signal_type: "layoffs",
          summary: "Other studio cuts",
          investment_relevance_score: 0.5,
          created_at: "2026-12-09T00:00:00Z",
          content: { id: "c2", title: "Other studio cuts staff", url: "https://e.com/2", published_at: "2026-12-09T00:00:00Z", content_tags: [{ dimension: "company", entity_id: "x", value: "Other" }] },
        },
      ],
    };
    const result = await callTool("ast_get_company", { company: "roblox" });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(result.content[0].text);
    expect(body).toMatchObject({ canonical_name: "Roblox", ticker: "RBLX", aliases: ["Roblox Corp"], owners: [], holdings: [] });
    expect(body.recent_signals.map((s: { id: string }) => s.id)).toEqual(["s1"]);
  });

  it("says which dates its recent signals span", async () => {
    const signal = (id: string, published_at: string | null) => ({
      id,
      signal_type: "earnings",
      summary: id,
      investment_relevance_score: 0.6,
      created_at: "2026-12-10T00:00:00Z",
      content: { id: `c-${id}`, title: id, url: `https://e.com/${id}`, published_at, content_tags: [{ dimension: "company", entity_id: "rb", value: "Roblox" }] },
    });
    mocks.tables = {
      entities: [roblox],
      signals: [signal("new", "2026-12-10T00:00:00Z"), signal("undated", null), signal("old", "2026-08-25T00:00:00Z")],
    };
    const ask = async (args: object) => JSON.parse((await callTool("ast_get_company", { company: "Roblox", ...args })).content[0].text);
    expect((await ask({})).recent_signals_published).toEqual({ oldest: "2026-08-25T00:00:00Z", newest: "2026-12-10T00:00:00Z" });
    expect((await ask({ signals_limit: 0 })).recent_signals_published).toBeNull();
  });

  it("is a tool error for an unknown company", async () => {
    const result = await callTool("ast_get_company", { company: "Nope Games" });
    expect(result.isError).toBe(true);
  });
});

describe("MCP ast_brief", () => {
  it("refuses the public demo key before spending anything", async () => {
    mocks.owner = "public";
    const result = await callTool("ast_brief", { query: "Roblox this week" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/demo key cannot run briefs/);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("answers a personal key", async () => {
    const result = await callTool("ast_brief", { query: "Roblox this week" });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0].text)).toMatchObject({ status: "no_match", sources: [], closest: [] });
    expect(mocks.embed).toHaveBeenCalledTimes(1);
  });

  it("is a tool error, not an error dressed as a brief, when the model is unavailable", async () => {
    mocks.found = [{ id: "c1", title: "Roblox raises guidance", body: "x", url: "https://e.com", published_at: null, signals: [], similarity: 0.7 }];
    const result = await callTool("ast_brief", { query: "Roblox this week" });
    mocks.found = [];
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/unavailable/);
  });
});

describe("limits", () => {
  const signal = (id: string, daysAgo: number) => {
    const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    return {
      id,
      signal_type: "acquisition",
      summary: id,
      investment_relevance_score: 0.6,
      created_at: at,
      content: { id: `c-${id}`, title: `${id} story`, url: "", published_at: at, content_tags: [{ value: "Roblox", dimension: "company", entity_id: "rb" }] },
    };
  };

  it("gives the demo key recent signals and items only, and says so", async () => {
    mocks.tables = { signals: [signal("fresh", 1), signal("stale", 30)], entities: [roblox] };
    const calls: Array<[string, Record<string, unknown>]> = [
      ["ast_get_signals", { since: "2020-01-01" }],
      ["ast_get_company", { company: "Roblox" }],
    ];
    for (const [tool, args] of calls) {
      mocks.owner = "public";
      const demo = await callTool(tool, args);
      expect(demo.content[0].text, tool).toContain("fresh");
      expect(demo.content[0].text, tool).not.toContain("stale");
      expect(demo.content[1].text).toMatch(/last 7 days\. At least 1 older one matches too/);
      mocks.owner = PERSONAL;
      const own = await callTool(tool, args);
      expect(own.content[0].text, tool).toContain("stale");
      expect(own.content).toHaveLength(1);
    }
    mocks.owner = "public";
    mocks.calls = [];
    await callTool("ast_get_items", { date_from: "2020-01-01" });
    const from = mocks.calls.find((c) => c[0] === "content" && c[1] === "gte")!;
    expect(Date.now() - Date.parse(from[3] as string)).toBeLessThan(8 * 86_400_000);
    // The older ones are only counted, from the date asked for up to the cutoff.
    expect(mocks.calls).toContainEqual(["content", "gte", "published_at", "2020-01-01T00:00:00.000Z"]);
    expect(mocks.calls.filter((c) => c[0] === "content" && c[1] === "lt")).toHaveLength(1);
    expect(mocks.calls.filter((c) => c[0] === "content" && c[1] === "select").at(-1)?.[3]).toEqual({ count: "exact", head: true });
  });

  it("stops briefs once the day's are used, before spending anything", async () => {
    mocks.allowance = { ok: false, retryAfter: 60 };
    const res = await callTool("ast_brief", { query: "Roblox" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/50 briefs/);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("refuses a batch, which would count many calls as one", async () => {
    const res = await POST(
      new NextRequest("http://x/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]),
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/Batches are not supported/);
  });
});

describe("limits of the account's plan", () => {
  it("hold an account's own key to recent stories, its briefs and no saved filters", async () => {
    mocks.limits = { recentOnly: true, briefsPerDay: 3, savedFilters: false };
    const items = await callTool("ast_get_items", { date_from: "2020-01-01" });
    expect(items.content[1].text).toMatch(/last 7 days/);
    for (const [tool, args] of [["ast_get_saved_filters", {}], ["ast_run_saved_filter", { filter: "AI" }]] as const) {
      const refused = await callTool(tool, args);
      expect(refused.isError, tool).toBe(true);
      expect(refused.content[0].text).toMatch(/Pro account/);
    }
    expect(mocks.calls.filter(([table]) => table === "saved_filters")).toEqual([]);
    const brief = await callTool("ast_brief", { query: "Roblox", date_from: "2020-01-01" });
    expect(brief.content[1].text).toMatch(/last 7 days/);
    const searches = mocks.calls.filter(([name]) => name === "match_content").map((c) => c[2] as { date_from: string });
    expect(searches).not.toHaveLength(0);
    for (const s of searches) expect(Date.now() - Date.parse(s.date_from)).toBeLessThan(7.01 * 86_400_000);
    mocks.allowance = { ok: false, retryAfter: 60 };
    expect((await callTool("ast_brief", { query: "Roblox" })).content[0].text).toMatch(/its 3 briefs for today/);
  });
});

describe("MCP ast_get_new_stories", () => {
  const story = { id: "00000000-0000-4000-8000-000000000001", title: "New one", url: "https://e.com/1", published_at: "2026-12-24T08:00:00Z", ingested_at: "2026-12-24T08:00:00Z", importance_score: 0.5, origin_cluster_id: null };

  it("reads from the cursor, by company, and gives a cursor back", async () => {
    mocks.tables = { entities: [roblox] };
    const first = JSON.parse((await callTool("ast_get_new_stories", { since: "2026-12-24", company: "RBLX" })).content[0].text);
    expect(first).toMatchObject({ stories: [], has_more: false, since: "2026-12-24T00:00:00.000Z" });
    expect(mocks.calls).toContainEqual(["content", "eq", "company_tag.entity_id", "rb"]);
    const second = JSON.parse((await callTool("ast_get_new_stories", { cursor: first.cursor })).content[0].text);
    expect(second).toMatchObject({ since: first.since, cursor: first.cursor });
  });

  it("refuses a bad cursor or company, and tells the demo key about its limit", async () => {
    expect((await callTool("ast_get_new_stories", { cursor: "x" })).content[0].text).toMatch(/cursor is not valid/);
    expect((await callTool("ast_get_new_stories", { company: "Nobody" })).isError).toBe(true);
    mocks.owner = "public";
    mocks.tables = { content: [story] };
    expect((await callTool("ast_get_new_stories", { since: "2026-01-01" })).content[1].text).toMatch(/last 7 days/);
    expect((await callTool("ast_get_new_stories", {})).content).toHaveLength(1);
  });
});

describe("MCP analytics", () => {
  it("counts a tool call and a failed one, and the answer still reaches the caller", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    const sent: Array<{ event: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response("{}");
    }));
    try {
      mocks.tables = { entities: [roblox] };
      const good = await callTool("ast_get_entities", {});
      expect(good.content[0].text).toContain("Roblox");
      expect((await callTool("ast_get_company", { company: "Nobody Games" })).isError).toBe(true);
      expect(sent.map((e) => [e.event, e.properties.$mcp_tool_name, e.properties.$mcp_is_error])).toEqual([
        ["$mcp_tool_call", "ast_get_entities", false],
        ["$mcp_tool_call", "ast_get_company", true],
      ]);
      expect(JSON.stringify(sent)).not.toContain("Nobody");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
