import { describe, expect, it } from "vitest";
import {
  ISSUER,
  MCP_APPS,
  MCP_SIGN_IN_STAGE,
  RESOURCE_METADATA_URL,
  appForClientId,
  authorizationServerMetadata,
  challengeFor,
  metadataResponse,
  protectedResourceMetadata,
} from "./mcp-oauth";
import { handleTokenRequest } from "./mcp-token-endpoint";
import { GET as authorizationServer } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as protectedResource } from "@/app/.well-known/oauth-protected-resource/route";
import { GET as protectedResourceForPath } from "@/app/.well-known/oauth-protected-resource/api/mcp/route";
import { POST as token } from "@/app/api/oauth/token/route";

describe("MCP sign-in facts", () => {
  it("knows exactly Claude and ChatGPT, each with one https return address on its own host", () => {
    expect(MCP_APPS.map((a) => [a.clientId, a.redirectUri])).toEqual([
      ["https://claude.ai/oauth/mcp-oauth-client-metadata", "https://claude.ai/api/mcp/auth_callback"],
      ["https://chatgpt.com/oauth/client.json", "https://chatgpt.com/connector_platform_oauth_redirect"],
    ]);
  });

  it.each([null, undefined, "", "https://claude.ai", "https://claude.ai/oauth/mcp-oauth-client-metadata/", "https://evil.example/oauth/client.json"])(
    "does not know client id %s",
    (id) => expect(appForClientId(id)).toBeNull()
  );

  it("computes the RFC 7636 example challenge and refuses a malformed verifier", () => {
    expect(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(challengeFor("short")).toBeNull();
    expect(challengeFor("a".repeat(129))).toBeNull();
    expect(challengeFor("a".repeat(42) + " ")).toBeNull();
  });

  it("publishes what both apps need", () => {
    const server = authorizationServerMetadata();
    expect(server).toMatchObject({
      issuer: "https://terminal.always-scheming.com",
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    expect(protectedResourceMetadata()).toMatchObject({
      resource: `${ISSUER}/api/mcp`,
      authorization_servers: [server.issuer],
      scopes_supported: ["ast:read"],
    });
    // RFC 9728: the well-known part goes between the host and the path.
    expect(RESOURCE_METADATA_URL).toBe(`${ISSUER}/.well-known/oauth-protected-resource/api/mcp`);
  });
});

describe("the switch", () => {
  it("lets in everyone on the invite list", () => expect(MCP_SIGN_IN_STAGE).toBe("invited"));

  it("serves the discovery files and the token endpoint", async () => {
    const answers = [authorizationServer(), protectedResource(), protectedResourceForPath()];
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    // An empty request is refused as a bad one, not as a missing page.
    const res = await token(new Request("http://x/api/oauth/token", { method: "POST" }));
    expect(res.status).toBe(400);
  });

  it("answers 404 when it is off", async () => {
    expect(metadataResponse({ a: 1 }, "off").status).toBe(404);
    const res = await handleTokenRequest(new Request("http://x/api/oauth/token", { method: "POST" }), "off");
    expect(res.status).toBe(404);
  });
});
