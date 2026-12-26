import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  stage: "invited",
  connection: null as { connectionId: string; userId: string } | null,
  fail: false,
  allowance: { ok: true } as { ok: true } | { ok: false; retryAfter: number },
  counted: [] as unknown[],
  keyLookups: 0,
  plan: "pro" as "free" | "pro" | "api",
  accountGone: false,
  dayAllowed: true,
}));

vi.mock("./mcp-oauth", async (original) => ({
  ...(await original<typeof import("./mcp-oauth")>()),
  get MCP_SIGN_IN_STAGE() {
    return m.stage;
  },
}));
vi.mock("./mcp-connections", async (original) => ({
  ...(await original<typeof import("./mcp-connections")>()),
  checkAccessToken: async () => {
    if (m.fail) throw new Error("down");
    return m.connection;
  },
}));
vi.mock("./api-limits", async (original) => ({
  ...(await original<typeof import("./api-limits")>()),
  countAccountDay: async (...args: unknown[]) => {
    m.counted.push(["day", ...args]);
    return m.dayAllowed ? { ok: true } : { ok: false, retryAfter: 3600 };
  },
  countKeyRequest: async (...args: unknown[]) => {
    m.counted.push(args);
    return m.allowance;
  },
}));
vi.mock("./entitlements", async () => {
  const { PLAN_LIMITS } = await import("./plan-limits");
  return { accountLimits: async () => (m.accountGone ? null : PLAN_LIMITS[m.plan]) };
});
vi.mock("./current-user", () => ({ currentUserId: async () => null }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    m.keyLookups++;
    const chain: Record<string, unknown> = {};
    for (const name of ["from", "select", "eq", "is"]) chain[name] = () => chain;
    chain.single = async () => ({ data: null, error: { message: "none" } });
    return chain;
  },
}));

import { requireApiKey, requireMcpAccess } from "./api-auth";
import { PLAN_LIMITS } from "./plan-limits";

const TOKEN = "ast_at_" + "c".repeat(64);
const POINTER = 'resource_metadata="https://terminal.always-scheming.com/.well-known/oauth-protected-resource/api/mcp"';
const request = (authorization?: string) =>
  new Request("http://x/api/mcp", { headers: authorization ? { authorization } : {} });

beforeEach(() => {
  m.stage = "invited";
  m.connection = { connectionId: "c1", userId: "u1" };
  m.fail = false;
  m.allowance = { ok: true };
  m.counted = [];
  m.keyLookups = 0;
  m.plan = "pro";
  m.accountGone = false;
  m.dayAllowed = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("requireMcpAccess", () => {
  it("lets a connection act as its account, counted by account", async () => {
    expect(await requireMcpAccess(request(`bearer ${TOKEN}`))).toEqual({ ok: true, keyId: "c1", owner: "user:u1", limits: PLAN_LIMITS.pro });
    expect(m.counted).toEqual([["mcp:u1", 60]]);
    expect(m.keyLookups).toBe(0);
  });

  it("refuses a connection whose account was deleted", async () => {
    m.accountGone = true;
    const res = (await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response;
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(POINTER);
    expect(m.counted).toEqual([]);
  });

  it("counts a connection by its account's plan, with a day's cap on Free only", async () => {
    m.plan = "api";
    await requireMcpAccess(request(`Bearer ${TOKEN}`));
    m.plan = "free";
    await requireMcpAccess(request(`Bearer ${TOKEN}`));
    expect(m.counted).toEqual([["mcp:u1", 300], ["mcp:u1", 20], ["day", "u1", 100]]);
    m.dayAllowed = false;
    const res = (await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response;
    expect([res.status, res.headers.get("retry-after")]).toEqual([429, "3600"]);
    expect((await res.json()).error).toMatch(/100 requests for today/);
  });

  it("answers an ended connection with a 401 that points at sign-in", async () => {
    m.connection = null;
    const res = (await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response;
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(`Bearer realm="ast", error="invalid_token", ${POINTER}`);
    expect(m.counted).toEqual([]);
  });

  it("points a caller with no key, or a wrong key, at sign-in too", async () => {
    for (const authorization of [undefined, "Bearer ast_wrong"]) {
      const res = (await requireMcpAccess(request(authorization))) as Response;
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain(POINTER);
    }
  });

  it("answers 429 over the limit and 503 when the check fails", async () => {
    m.allowance = { ok: false, retryAfter: 7 };
    const limited = (await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response;
    expect([limited.status, limited.headers.get("retry-after")]).toEqual([429, "7"]);
    m.fail = true;
    expect(((await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response).status).toBe(503);
  });

  it("changes nothing while sign-in is off", async () => {
    m.stage = "off";
    const res = (await requireMcpAccess(request(`Bearer ${TOKEN}`))) as Response;
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).not.toContain("resource_metadata");
  });

  it("does not let a connection's token into the REST API", async () => {
    const res = (await requireApiKey(request(`Bearer ${TOKEN}`))) as Response;
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).not.toContain("resource_metadata");
  });
});
