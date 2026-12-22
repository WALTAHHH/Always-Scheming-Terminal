import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const m = vi.hoisted(() => ({
  stage: "invited",
  user: null as { id: string; email: string | null } | null,
  allowed: true,
  down: "" as "" | "mayConnect" | "createCode",
  codes: [] as unknown[],
}));

vi.mock("@/lib/mcp-oauth", async (original) => ({
  ...(await original<typeof import("@/lib/mcp-oauth")>()),
  get MCP_SIGN_IN_STAGE() {
    return m.stage;
  },
}));
vi.mock("@/lib/current-user", () => ({ currentUser: async () => m.user }));
vi.mock("@/lib/mcp-connections", () => ({
  mayConnect: async () => {
    if (m.down === "mayConnect") throw new Error("down");
    return m.allowed;
  },
  createCode: async (input: unknown) => {
    if (m.down === "createCode") throw new Error("down");
    m.codes.push(input);
    return "ast_ac_test";
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

import ConnectPage from "./page";
import { POST } from "@/app/api/oauth/approve/route";
import { packRequest, type RawParams } from "@/lib/mcp-authorize";
import { ISSUER, MCP_APPS, MCP_RESOURCE } from "@/lib/mcp-oauth";

const [, chatgpt] = MCP_APPS;
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const packed = packRequest({ app: chatgpt, codeChallenge: CHALLENGE, state: "s+1" });
const good: RawParams = {
  client_id: chatgpt.clientId,
  redirect_uri: chatgpt.redirectUri,
  response_type: "code",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  resource: MCP_RESOURCE,
  state: "s+1",
};
const show = async (params: RawParams = good) =>
  renderToStaticMarkup(await ConnectPage({ searchParams: Promise.resolve(params) }));

function press(fields: Record<string, string> = {}, headers: Record<string, string> = {}) {
  return POST(
    new Request("https://ast.test/api/oauth/approve", {
      method: "POST",
      headers: { host: "ast.test", origin: "https://ast.test", ...headers },
      body: new URLSearchParams({ request: packed, user: "u1", decision: "connect", ...fields }),
    })
  );
}
const location = (res: Response) => new URL(res.headers.get("location")!, "https://ast.test");

beforeEach(() => {
  m.stage = "invited";
  m.user = { id: "u1", email: "ana@example.com" };
  m.allowed = true;
  m.down = "";
  m.codes = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("/connect", () => {
  it("asks, naming the app, the account and where it returns to", async () => {
    const html = await show();
    for (const text of ["Connect ChatGPT to your account?", "ana@example.com", "chatgpt.com", "cannot change anything"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('action="/api/oauth/approve"');
    expect(m.codes).toEqual([]);
  });

  it("sends a signed-out person to sign in first", async () => {
    m.user = null;
    await expect(show()).rejects.toThrow(`REDIRECT /auth/login?next=${encodeURIComponent(`/connect?r=${packed}`)}`);
  });

  it("tells an account that is not invited, and offers no Connect button", async () => {
    m.allowed = false;
    const html = await show();
    expect(html).toContain("Nothing was connected");
    expect(html).not.toContain("<form");
  });

  it("says so when the database fails", async () => {
    m.down = "mayConnect";
    const html = await show();
    expect(html).toContain("not working right now");
    expect(html).toContain("error=temporarily_unavailable");
    expect(html).not.toContain("<form");
  });

  it("shows an unknown app nothing to press and no way out", async () => {
    const html = await show({ ...good, client_id: "https://evil.example/c.json" });
    expect(html).toContain("This link does not work");
    expect(html).not.toMatch(/<form|<a |evil/);
  });

  it("does not exist while sign-in is off", async () => {
    m.stage = "off";
    await expect(show()).rejects.toThrow("NOT_FOUND");
    expect((await press()).status).toBe(404);
  });
});

describe("the Connect button", () => {
  it("makes a code for the signed-in account and returns to the app", async () => {
    const res = await press();
    expect(res.status).toBe(303);
    const to = location(res);
    expect(to.origin + to.pathname).toBe(chatgpt.redirectUri);
    expect(Object.fromEntries(to.searchParams)).toEqual({ code: "ast_ac_test", state: "s+1", iss: ISSUER });
    expect(m.codes).toEqual([{ userId: "u1", app: "chatgpt", codeChallenge: CHALLENGE }]);
  });

  it.each<[string, Record<string, string>]>([
    ["cancel", { decision: "cancel" }],
    ["anything that is not connect", { decision: "" }],
  ])("returns access_denied for %s", async (_name, fields) => {
    expect(location(await press(fields)).searchParams.get("error")).toBe("access_denied");
    expect(m.codes).toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ["another site", { origin: "https://evil.example" }],
    ["a frame without an origin", { origin: "null" }],
    ["no origin", { origin: "" }],
  ])("refuses a press from %s", async (_name, headers) => {
    expect((await press({}, headers)).status).toBe(403);
    expect(m.codes).toEqual([]);
  });

  it.each(["mayConnect", "createCode"] as const)("tells the app when %s fails", async (step) => {
    m.down = step;
    const to = location(await press());
    expect(to.origin + to.pathname).toBe(chatgpt.redirectUri);
    expect(to.searchParams.get("error")).toBe("temporarily_unavailable");
    expect(to.searchParams.get("code")).toBeNull();
  });

  it("refuses a request that was tampered with", async () => {
    expect((await press({ request: "abc" })).status).toBe(400);
    expect(m.codes).toEqual([]);
  });

  it("gives no code when signed out, not invited, or signed in as someone else", async () => {
    m.user = null;
    expect(location(await press()).pathname).toBe("/auth/login");
    m.user = { id: "u2", email: null };
    expect(location(await press()).pathname).toBe("/connect");
    m.user = { id: "u1", email: null };
    m.allowed = false;
    expect(location(await press()).pathname).toBe("/connect");
    expect(m.codes).toEqual([]);
  });
});
