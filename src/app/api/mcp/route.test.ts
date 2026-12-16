import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ owner: "public", embed: vi.fn(async () => [] as number[]) }));

vi.mock("@/lib/api-auth", () => ({
  requireApiKey: vi.fn(async () => ({ ok: true, keyId: "k", owner: mocks.owner })),
}));
vi.mock("@/lib/embeddings", () => ({ generateEmbedding: mocks.embed }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        gte: () => chain,
        in: () => chain,
        eq: () => chain,
        then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
      };
      return chain;
    },
  }),
}));

import { POST } from "./route";

async function callBrief() {
  const res = await POST(
    new NextRequest("http://x/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "ast_brief", arguments: { query: "Roblox this week" } },
      }),
    })
  );
  expect(res.status).toBe(200);
  const json = await res.json();
  return json.result as { isError?: boolean; content: Array<{ text: string }> };
}

beforeEach(() => {
  mocks.embed.mockClear();
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("MCP ast_brief", () => {
  it("refuses the public demo key before spending anything", async () => {
    mocks.owner = "public";
    const result = await callBrief();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/demo key cannot run briefs/);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("answers a personal key", async () => {
    mocks.owner = "user:11111111-1111-1111-1111-111111111111";
    const result = await callBrief();
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0].text)).toHaveProperty("brief");
    expect(mocks.embed).toHaveBeenCalledTimes(1);
  });
});
