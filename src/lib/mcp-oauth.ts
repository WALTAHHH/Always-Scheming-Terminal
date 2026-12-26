/**
 * Sign-in for Claude and ChatGPT on the MCP server (decision 023): the fixed
 * facts both sides agree on. AST is its own small OAuth 2.1 server, for these
 * two apps only. Nothing here reads the network or the database.
 */
import { createHash } from "crypto";

/**
 * Who may connect. "off": the discovery files and the token endpoint answer
 * 404. "admins": admin accounts only, for the live test. "invited": everyone
 * on the invite list, and admins.
 */
export type McpSignInStage = "off" | "admins" | "invited";
export const MCP_SIGN_IN_STAGE = "invited" as McpSignInStage;

/** The issuer. Apps compare it character by character, so no trailing slash. */
export const ISSUER = "https://terminal.always-scheming.com";
/** The one thing a token is for. */
export const MCP_RESOURCE = `${ISSUER}/api/mcp`;
export const RESOURCE_METADATA_URL = `${ISSUER}/.well-known/oauth-protected-resource/api/mcp`;

/** offline_access is how an app asks for a refresh token; AST always gives one. */
export const SCOPES = ["ast:read", "offline_access"] as const;

export const CODE_SECONDS = 60;
export const ACCESS_TOKEN_SECONDS = 60 * 60;
/** Each refresh starts this again, so a connection ends after 30 unused days. */
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

export type McpAppId = "claude" | "chatgpt";
export interface McpApp {
  id: McpAppId;
  name: string;
  /** The app's published client id: the address of its metadata document. */
  clientId: string;
  redirectUri: string;
}

/**
 * The only apps that can connect. Their ids and return addresses are written
 * here, not fetched, so nobody can point AST at another address.
 */
export const MCP_APPS: readonly McpApp[] = [
  {
    id: "claude",
    name: "Claude",
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    clientId: "https://chatgpt.com/oauth/client.json",
    redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
  },
];

export function appForClientId(clientId: string | null | undefined): McpApp | null {
  return MCP_APPS.find((app) => app.clientId === clientId) ?? null;
}

/** RFC 7636: a verifier is 43 to 128 of these characters. */
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

/** The S256 challenge for a verifier, or null when it is not a valid verifier. */
export function challengeFor(verifier: string): string | null {
  return VERIFIER_RE.test(verifier) ? createHash("sha256").update(verifier).digest("base64url") : null;
}

/** RFC 9728: says which server signs people in for the MCP server. */
export function protectedResourceMetadata() {
  return {
    resource: MCP_RESOURCE,
    authorization_servers: [ISSUER],
    // Without offline_access: that is about signing in, not about this server.
    scopes_supported: ["ast:read"],
    bearer_methods_supported: ["header"],
    resource_name: "Always Scheming Terminal",
  };
}

/** RFC 8414: where to sign in and what AST supports. */
export function authorizationServerMetadata() {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/connect`,
    token_endpoint: `${ISSUER}/api/oauth/token`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** A discovery file's answer; 404 while sign-in is off. */
export function metadataResponse(metadata: object, stage: McpSignInStage = MCP_SIGN_IN_STAGE): Response {
  return stage === "off" ? Response.json({ error: "Not found" }, { status: 404 }) : Response.json(metadata);
}
