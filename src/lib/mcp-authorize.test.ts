import { describe, expect, it } from "vitest";
import { cancelledUrl, codeUrl, packRequest, readAuthorizeRequest, readPackedRequest, signInPath, type RawParams } from "./mcp-authorize";
import { ISSUER, MCP_APPS, MCP_RESOURCE } from "./mcp-oauth";
import { safeRedirectTarget } from "./safe-redirect";

const [claude, chatgpt] = MCP_APPS;
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
/** Every character that URL handling could change. */
const STATE = "a+b/c==&d=%2B%25 é#?\"'";

const good: RawParams = {
  client_id: claude.clientId,
  redirect_uri: claude.redirectUri,
  response_type: "code",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  resource: MCP_RESOURCE,
  scope: "ast:read offline_access",
  state: STATE,
};

function accepted(params: RawParams = good) {
  const result = readAuthorizeRequest(params);
  if (result.kind !== "ok") throw new Error(result.kind);
  return result.request;
}

describe("reading a connect request", () => {
  it("accepts both apps, with or without state", () => {
    expect(accepted()).toEqual({ app: claude, codeChallenge: CHALLENGE, state: STATE });
    expect(
      accepted({ ...good, client_id: chatgpt.clientId, redirect_uri: chatgpt.redirectUri, state: undefined })
    ).toEqual({ app: chatgpt, codeChallenge: CHALLENGE, state: null });
  });

  it.each<[string, RawParams]>([
    ["nothing", {}],
    ["an unknown app", { ...good, client_id: "https://evil.example/c.json" }],
    ["another return address", { ...good, redirect_uri: "https://evil.example/cb" }],
    ["a longer return address", { ...good, redirect_uri: `${claude.redirectUri}/x` }],
    ["the other app's return address", { ...good, redirect_uri: chatgpt.redirectUri }],
    ["no return address", { ...good, redirect_uri: undefined }],
    ["two return addresses", { ...good, redirect_uri: [claude.redirectUri, "https://evil.example"] }],
    ["two apps", { ...good, client_id: [claude.clientId, claude.clientId] }],
    ["a broken packed request", { ...good, r: "%%%" }],
    ["a packed list", { r: Buffer.from("[1]").toString("base64url") }],
    ["an oversized packed request", { r: "a".repeat(6001) }],
  ])("sends nobody anywhere for %s", (_name, params) => {
    expect(readAuthorizeRequest(params)).toEqual({ kind: "refuse" });
  });

  it.each<[string, RawParams, string]>([
    ["another response type", { ...good, response_type: "token" }, "unsupported_response_type"],
    ["no challenge", { ...good, code_challenge: undefined }, "invalid_request"],
    ["a short challenge", { ...good, code_challenge: "abc" }, "invalid_request"],
    ["the plain method", { ...good, code_challenge_method: "plain" }, "invalid_request"],
    ["no method", { ...good, code_challenge_method: undefined }, "invalid_request"],
    ["no resource", { ...good, resource: undefined }, "invalid_target"],
    ["another resource", { ...good, resource: "https://other.example/mcp" }, "invalid_target"],
    ["two resources", { ...good, resource: [MCP_RESOURCE, MCP_RESOURCE] }, "invalid_request"],
  ])("tells the app about %s, with state and issuer", (_name, params, error) => {
    const result = readAuthorizeRequest(params);
    if (result.kind !== "return") throw new Error(result.kind);
    const url = new URL(result.url);
    expect(url.origin + url.pathname).toBe(claude.redirectUri);
    expect(url.searchParams.get("error")).toBe(error);
    expect(url.searchParams.get("state")).toBe(STATE);
    expect(url.searchParams.get("iss")).toBe(ISSUER);
    expect(url.searchParams.get("code")).toBeNull();
  });

  it("refuses an oversized state without echoing it", () => {
    const result = readAuthorizeRequest({ ...good, state: "x".repeat(6000) });
    if (result.kind !== "return") throw new Error(result.kind);
    expect(result.url.length).toBeLessThan(400);
  });
});

describe("the way through sign-in and back", () => {
  it("keeps the request the same through the sign-in page's own redirect check", () => {
    const next = new URL(signInPath(accepted()), "https://x.test").searchParams.get("next");
    const target = new URL(safeRedirectTarget(next, "https://x.test"), "https://x.test");
    expect(target.pathname).toBe("/connect");
    expect(accepted(Object.fromEntries(target.searchParams))).toEqual(accepted());
  });

  it("checks a packed request in full again", () => {
    const forged = Buffer.from(JSON.stringify({ ...good, redirect_uri: "https://evil.example" })).toString("base64url");
    expect(readPackedRequest(forged)).toEqual({ kind: "refuse" });
    expect(readPackedRequest(packRequest(accepted())).kind).toBe("ok");
  });

  it("returns code, state and issuer, or that the person said no", () => {
    const ok = new URL(codeUrl(accepted(), "ast_ac_x"));
    expect(Object.fromEntries(ok.searchParams)).toEqual({ code: "ast_ac_x", state: STATE, iss: ISSUER });
    const no = new URL(cancelledUrl(accepted()));
    expect(no.searchParams.get("error")).toBe("access_denied");
    expect(no.searchParams.get("iss")).toBe(ISSUER);
    expect(new URL(codeUrl({ app: claude, state: null }, "c")).searchParams.has("state")).toBe(false);
  });
});
