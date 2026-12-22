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

describe("while sign-in is off", () => {
  it("is off", () => expect(MCP_SIGN_IN_STAGE).toBe("off"));

  it("answers 404 on every discovery file and the token endpoint", async () => {
    const answers = [
      authorizationServer(),
      protectedResource(),
      protectedResourceForPath(),
      await token(new Request("http://x/api/oauth/token", { method: "POST" })),
    ];
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404]);
  });

  it("serves the file once it is on", async () => {
    const res = metadataResponse({ a: 1 }, "admins");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ a: 1 });
  });
});
