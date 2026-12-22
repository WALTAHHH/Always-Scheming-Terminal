import { createHash } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  outcome: "ok" as unknown,
  error: null as { message: string } | null,
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  inserted: [] as Array<Record<string, unknown>>,
}));

vi.mock("./supabase", () => ({
  createServerClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      mocks.rpc.push({ fn, args });
      return { data: mocks.outcome, error: mocks.error };
    },
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        mocks.inserted.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { checkAccessToken, createCode, isAccessToken, mayConnect } from "./mcp-connections";
import { MCP_APPS, MCP_RESOURCE } from "./mcp-oauth";
import { handleTokenRequest } from "./mcp-token-endpoint";

const [claude, chatgpt] = MCP_APPS;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE = "ast_ac_" + "a".repeat(64);
const REFRESH = "ast_rt_" + "b".repeat(64);
const ACCESS = "ast_at_" + "c".repeat(64);
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const goodCode = {
  grant_type: "authorization_code",
  client_id: claude.clientId,
  code: CODE,
  code_verifier: VERIFIER,
  redirect_uri: claude.redirectUri,
  resource: MCP_RESOURCE,
};
const goodRefresh = { grant_type: "refresh_token", client_id: chatgpt.clientId, refresh_token: REFRESH };

function send(fields: Record<string, string | undefined> | string, type = "application/x-www-form-urlencoded") {
  const body =
    typeof fields === "string"
      ? fields
      : new URLSearchParams(Object.entries(fields).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  return handleTokenRequest(
    new Request("http://x/api/oauth/token", { method: "POST", headers: { "Content-Type": type }, body }),
    "invited"
  );
}

beforeEach(() => {
  mocks.outcome = "ok";
  mocks.error = null;
  mocks.rpc = [];
  mocks.inserted = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("token endpoint", () => {
  it("trades a code for tokens and stores only their hashes", async () => {
    const res = await send(goodCode);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "ast:read offline_access" });
    expect(body.access_token).toMatch(/^ast_at_[0-9a-f]{64}$/);
    expect(body.refresh_token).toMatch(/^ast_rt_[0-9a-f]{64}$/);
    expect(mocks.rpc).toEqual([
      {
        fn: "mcp_exchange_code",
        args: {
          p_code_hash: sha(CODE),
          p_app: "claude",
          p_code_challenge: CHALLENGE,
          p_admins_only: false,
          p_access_hash: sha(body.access_token),
          p_refresh_hash: sha(body.refresh_token),
          p_access_seconds: 3600,
          p_refresh_seconds: 30 * 24 * 3600,
        },
      },
    ]);
  });

  it("treats an empty parameter as not sent", async () => {
    expect((await send({ ...goodCode, resource: "", redirect_uri: "" })).status).toBe(200);
    expect((await (await send({ ...goodCode, code: "" })).json()).error).toBe("invalid_request");
  });

  it("swaps a refresh token for new ones", async () => {
    const res = await send(goodRefresh);
    expect(res.status).toBe(200);
    expect(mocks.rpc[0]).toMatchObject({ fn: "mcp_refresh", args: { p_token_hash: sha(REFRESH), p_app: "chatgpt" } });
    expect((await res.json()).refresh_token).not.toBe(REFRESH);
  });

  it.each(["invalid", "reused", "not_allowed", null, "OK"])("answers invalid_grant when the database says %s", async (outcome) => {
    mocks.outcome = outcome;
    for (const request of [goodCode, goodRefresh]) {
      const res = await send(request);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe("invalid_grant");
      expect(body.access_token).toBeUndefined();
    }
  });

  it("answers 503, not invalid_grant, when the database fails", async () => {
    mocks.error = { message: "secret detail" };
    const res = await send(goodRefresh);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toMatch(/invalid_grant|secret detail/);
  });

  it.each<[string, Record<string, string | undefined>, number, string]>([
    ["an unknown app", { ...goodCode, client_id: "https://evil.example/c.json" }, 401, "invalid_client"],
    ["no app", { ...goodCode, client_id: undefined }, 401, "invalid_client"],
    ["another resource", { ...goodCode, resource: "https://other.example/mcp" }, 400, "invalid_target"],
    ["another resource on refresh", { ...goodRefresh, resource: "https://other.example/mcp" }, 400, "invalid_target"],
    ["another return address", { ...goodCode, redirect_uri: chatgpt.redirectUri }, 400, "invalid_grant"],
    ["no verifier", { ...goodCode, code_verifier: undefined }, 400, "invalid_request"],
    ["a short verifier", { ...goodCode, code_verifier: "abc" }, 400, "invalid_request"],
    ["no code", { ...goodCode, code: undefined }, 400, "invalid_request"],
    ["no refresh token", { ...goodRefresh, refresh_token: undefined }, 400, "invalid_request"],
    ["no grant type", { ...goodCode, grant_type: undefined }, 400, "invalid_request"],
    ["another grant type", { ...goodCode, grant_type: "client_credentials" }, 400, "unsupported_grant_type"],
    ["a code that is not ours", { ...goodCode, code: "abc" }, 400, "invalid_grant"],
    ["an access token as refresh token", { ...goodRefresh, refresh_token: ACCESS }, 400, "invalid_grant"],
  ])("refuses %s without asking the database", async (_name, fields, status, error) => {
    const res = await send(fields);
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(error);
    expect(mocks.rpc).toEqual([]);
  });

  it("refuses JSON, a parameter sent twice and an oversized body", async () => {
    const twice = new URLSearchParams(goodCode).toString() + "&code=" + CODE;
    const answers = [
      await send(JSON.stringify(goodCode), "application/json"),
      await send(twice),
      await send({ ...goodCode, padding: "x".repeat(9000) }),
    ];
    for (const res of answers) expect((await res.json()).error).toBe("invalid_request");
    expect(mocks.rpc).toEqual([]);
  });
});

describe("connections", () => {
  it("saves a code as a hash that lasts a minute", async () => {
    const code = await createCode({ userId: "u", app: "claude", codeChallenge: CHALLENGE });
    expect(code).toMatch(/^ast_ac_[0-9a-f]{64}$/);
    const [row] = mocks.inserted;
    expect(row).toMatchObject({ code_hash: sha(code), user_id: "u", app: "claude", code_challenge: CHALLENGE });
    expect(JSON.stringify(row)).not.toContain(code);
    const left = Date.parse(row.expires_at as string) - Date.now();
    expect(left).toBeGreaterThan(55_000);
    expect(left).toBeLessThanOrEqual(60_000);
  });

  it("finds the account behind an access token, by hash", async () => {
    mocks.outcome = [{ connection_id: "c1", user_id: "u1" }];
    expect(await checkAccessToken(ACCESS, "invited")).toEqual({ connectionId: "c1", userId: "u1" });
    expect(mocks.rpc[0].args).toEqual({ p_token_hash: sha(ACCESS), p_admins_only: false });
    mocks.outcome = [];
    expect(await checkAccessToken(ACCESS, "invited")).toBeNull();
  });

  it("throws when the database fails, so a caller cannot mistake it for an answer", async () => {
    mocks.error = { message: "down" };
    await expect(checkAccessToken(ACCESS, "invited")).rejects.toThrow("down");
    await expect(mayConnect("u", "invited")).rejects.toThrow("down");
  });

  it("asks for admins only in the test stage, and refuses everyone when off", async () => {
    mocks.outcome = true;
    expect(await mayConnect("u", "admins")).toBe(true);
    expect(mocks.rpc[0].args.p_admins_only).toBe(true);
    mocks.rpc = [];
    expect(await mayConnect("u", "off")).toBe(false);
    expect(await checkAccessToken(ACCESS, "off")).toBeNull();
    expect(mocks.rpc).toEqual([]);
  });

  it("does not take an API key for an access token", () => {
    expect(isAccessToken(ACCESS)).toBe(true);
    expect(isAccessToken("ast_" + "a".repeat(48))).toBe(false);
  });
});
