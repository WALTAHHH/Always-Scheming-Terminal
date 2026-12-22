/**
 * The OAuth token endpoint's logic (RFC 6749, RFC 7636, RFC 8707), kept apart
 * from the route so that tests can run it with sign-in switched on.
 */
import { exchangeCode, refreshTokens, type TokenPair } from "./mcp-connections";
import {
  ACCESS_TOKEN_SECONDS,
  MCP_RESOURCE,
  SCOPES,
  appForClientId,
  challengeFor,
  type McpSignInStage,
} from "./mcp-oauth";

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };
/** Far above any real request. */
const MAX_BODY_CHARS = 8192;

function refuse(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

export async function handleTokenRequest(request: Request, stage: McpSignInStage): Promise<Response> {
  if (stage === "off") return Response.json({ error: "Not found" }, { status: 404 });

  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    return refuse("invalid_request", "Send the request as application/x-www-form-urlencoded.");
  }
  const body = await request.text();
  if (body.length > MAX_BODY_CHARS) return refuse("invalid_request", "The request is too long.");
  const sent = [...new URLSearchParams(body)];
  const names = sent.map(([name]) => name);
  if (new Set(names).size !== names.length) return refuse("invalid_request", "A parameter was sent twice.");

  // RFC 6749: a parameter without a value counts as not sent.
  const form = new URLSearchParams(sent.filter(([, value]) => value !== ""));

  const app = appForClientId(form.get("client_id"));
  if (!app) return refuse("invalid_client", "Only Claude and ChatGPT can connect.", 401);

  // Required when signing in starts. Here a token can only ever be for the
  // MCP server, so a missing value is fine and a different one is not.
  const resource = form.get("resource");
  if (resource !== null && resource !== MCP_RESOURCE) {
    return refuse("invalid_target", `The resource must be ${MCP_RESOURCE}.`);
  }

  let tokens: TokenPair | null;
  try {
    switch (form.get("grant_type")) {
      case "authorization_code": {
        const code = form.get("code");
        const codeChallenge = challengeFor(form.get("code_verifier") ?? "");
        if (!code || !codeChallenge) return refuse("invalid_request", "Send code and a valid code_verifier.");
        const redirectUri = form.get("redirect_uri");
        if (redirectUri !== null && redirectUri !== app.redirectUri) {
          return refuse("invalid_grant", "The redirect_uri does not match.");
        }
        tokens = await exchangeCode({ code, app: app.id, codeChallenge }, stage);
        break;
      }
      case "refresh_token": {
        const refreshToken = form.get("refresh_token");
        if (!refreshToken) return refuse("invalid_request", "Send refresh_token.");
        tokens = await refreshTokens({ refreshToken, app: app.id }, stage);
        break;
      }
      case null:
        return refuse("invalid_request", "Send grant_type.");
      default:
        return refuse("unsupported_grant_type", "Use authorization_code or refresh_token.");
    }
  } catch (e) {
    // Not invalid_grant: that would make the app forget a working connection.
    console.error("[oauth/token]", e instanceof Error ? e.message : e);
    return refuse("temporarily_unavailable", "Try again in a moment.", 503);
  }

  // One answer for every reason, so it says nothing about which part was wrong.
  if (!tokens) return refuse("invalid_grant", "This sign-in is no longer valid. Connect again.");
  return Response.json(
    {
      access_token: tokens.accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: tokens.refreshToken,
      scope: SCOPES.join(" "),
    },
    { headers: NO_STORE }
  );
}
