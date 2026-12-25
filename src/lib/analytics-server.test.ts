import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { countMcpMessage, noteApiCaller, withApiAnalytics } from "./analytics-server";

const USER = "11111111-1111-1111-1111-111111111111";
const person = { keyId: "k1", owner: `user:${USER}` };
let sent: Array<{ event: string; distinct_id: string; properties: Record<string, unknown> }>;

const request = () =>
  new Request("http://x/api/v1/brief?q=PRIVATE", {
    method: "POST",
    headers: { authorization: "Bearer ast_PRIVATE", "user-agent": "claude-code/2.0" },
    body: JSON.stringify({ query: "PRIVATE" }),
  });

beforeEach(() => {
  sent = [];
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response("{}");
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("REST calls", () => {
  const call = async (status: number, caller?: { keyId: string; owner: string }) => {
    const req = request();
    const res = await withApiAnalytics("brief", async (r) => {
      if (caller) noteApiCaller(r, caller);
      return new Response("PRIVATE answer", { status });
    })(req);
    expect(res.status).toBe(status);
    expect(await res.text()).toBe("PRIVATE answer");
  };

  it("counts an account's call against that person, without what was asked or answered", async () => {
    await call(200, person);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      event: "api_request",
      distinct_id: USER,
      properties: { route: "brief", method: "POST", status: 200, ok: true, access: "account", user_agent: "claude-code/2.0" },
    });
    expect(JSON.stringify(sent)).not.toContain("PRIVATE");
  });

  it("makes no person for the demo key or an admin-made key", async () => {
    await call(403, { keyId: "d", owner: "public" });
    await call(200, { keyId: "k2", owner: "a partner" });
    expect(sent.map((e) => [e.distinct_id, e.properties.access, e.properties.$process_person_profile, e.properties.ok])).toEqual([
      ["demo-key", "demo", false, false],
      ["key:k2", "admin-made key", false, true],
    ]);
    expect(JSON.stringify(sent)).not.toContain("a partner");
  });

  it("does not count a caller without a working key, or anything without a PostHog key", async () => {
    await call(401);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    await call(200, person);
    expect(sent).toHaveLength(0);
  });

  it("counts a handler that throws as a 500 and still throws", async () => {
    const run = withApiAnalytics("items", async (r) => {
      noteApiCaller(r, person);
      throw new Error("PRIVATE");
    });
    await expect(run(request())).rejects.toThrow();
    expect(sent[0].properties).toMatchObject({ status: 500, ok: false });
  });

  it("answers normally when PostHog is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    await call(200, person);
  });
});

describe("MCP messages", () => {
  const TOOLS = ["ast_brief"];
  const count = (message: unknown, answer: Parameters<typeof countMcpMessage>[3]) =>
    countMcpMessage(request(), person, message, answer, 12, TOOLS);

  it("counts tool calls by name and whether they failed, never their arguments", () => {
    const message = { method: "tools/call", params: { name: "ast_brief", arguments: { query: "PRIVATE" } } };
    count(message, { result: {} });
    count(message, { result: { isError: true } });
    count(message, null);
    expect(sent.map((e) => [e.event, e.properties.$mcp_tool_name, e.properties.$mcp_is_error])).toEqual([
      ["$mcp_tool_call", "ast_brief", false],
      ["$mcp_tool_call", "ast_brief", true],
      ["$mcp_tool_call", "ast_brief", true],
    ]);
    expect(JSON.stringify(sent)).not.toContain("PRIVATE");
  });

  it("does not repeat a tool name the caller made up", () => {
    count({ method: "tools/call", params: { name: "PRIVATE" } }, { error: {} });
    expect(sent[0].properties.$mcp_tool_name).toBe("unknown");
  });

  it("records which app connected, and nothing for other messages", () => {
    count({ method: "initialize", params: { clientInfo: { name: "Cursor", version: "3" } } }, { result: {} });
    count({ method: "tools/list" }, { result: {} });
    count(null, null);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "$mcp_initialize", properties: { $mcp_client_name: "Cursor", $mcp_client_version: "3" } });
  });
});
