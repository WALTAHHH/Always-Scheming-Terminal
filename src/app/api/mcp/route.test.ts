import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  owner: "public",
  embed: vi.fn(async () => [] as number[]),
  /** Rows each table answers with, before filters. */
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  calls: [] as Array<[string, string, ...unknown[]]>,
}));

vi.mock("@/lib/api-auth", () => ({
  requireApiKey: vi.fn(async () => ({ ok: true, keyId: "k", owner: mocks.owner })),
}));
vi.mock("@/lib/embeddings", () => ({ generateEmbedding: mocks.embed }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      let rows = [...(mocks.tables[table] ?? [])];
      const chain: Record<string, unknown> = {};
      const record = (name: string) => (...args: unknown[]) => {
        mocks.calls.push([table, name, ...args]);
        return chain;
      };
      for (const name of ["select", "order", "limit", "gte", "lte", "in", "or"]) chain[name] = record(name);
      chain.eq = (col: string, v: unknown) => {
        mocks.calls.push([table, "eq", col, v]);
        if (table === "entities" || table === "content_tags") rows = rows.filter((r) => r[col] === v);
        return chain;
      };
      chain.ilike = (col: string, v: string) => {
        mocks.calls.push([table, "ilike", col, v]);
        rows = rows.filter((r) => String(r[col] ?? "").toLowerCase() === v.toLowerCase());
        return chain;
      };
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
      return chain;
    },
  }),
}));

import { POST } from "./route";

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
  mocks.embed.mockClear();
  mocks.tables = {};
  mocks.calls = [];
  mocks.owner = PERSONAL;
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

  it("lists five tools, all marked read-only", async () => {
    const { tools } = await rpc("tools/list");
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "ast_brief",
      "ast_get_company",
      "ast_get_entities",
      "ast_get_items",
      "ast_get_signals",
    ]);
    for (const t of tools) expect(t.annotations.readOnlyHint).toBe(true);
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

describe("MCP ast_get_signals", () => {
  it("rejects a since that is not a date instead of returning an empty list", async () => {
    const result = await callTool("ast_get_signals", { since: "last week" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/since must be an ISO date/);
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
    expect(JSON.parse(result.content[0].text)).toHaveProperty("brief");
    expect(mocks.embed).toHaveBeenCalledTimes(1);
  });

  it("is a tool error, not an error dressed as a brief, when the model is unavailable", async () => {
    mocks.tables = { content: [{ id: "c1", title: "Roblox raises guidance", body: "x", url: "https://e.com", published_at: null, signals: [] }] };
    const result = await callTool("ast_brief", { query: "Roblox this week" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/unavailable/);
  });
});
