/**
 * Reads the request an app sends a person to `/connect` with (RFC 6749,
 * RFC 7636, RFC 8707, RFC 9207), and builds the addresses that send them back
 * (decision 023). No network or database here.
 */
import { ISSUER, MCP_RESOURCE, appForClientId, type McpApp } from "./mcp-oauth";

export interface AuthorizeRequest {
  app: McpApp;
  codeChallenge: string;
  /** The app's own value, returned to it unchanged. */
  state: string | null;
}

export type AuthorizeResult =
  | { kind: "ok"; request: AuthorizeRequest }
  /** The app is known, so it is told what was wrong. */
  | { kind: "return"; url: string }
  /** Not surely from a known app, so nobody is sent anywhere. */
  | { kind: "refuse" };

/** What Next gives a page: a repeated parameter is an array. */
export type RawParams = Record<string, string | string[] | undefined>;

const FIELDS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
  "resource",
  "state",
] as const;
type Fields = Partial<Record<(typeof FIELDS)[number], string>>;

/** Far above any real request. */
const MAX_PACKED_CHARS = 6000;
/** A SHA-256 hash in base64url: 43 characters, no padding. */
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The request as one plain value. It travels through sign-in in `?next=` and
 * through the Connect form; sent as it came, its encoded characters would be
 * decoded once too often on the way and `state` would change.
 */
export function packRequest({ app, codeChallenge, state }: AuthorizeRequest): string {
  const fields: Fields = {
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: "code",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    resource: MCP_RESOURCE,
    ...(state === null ? {} : { state }),
  };
  return Buffer.from(JSON.stringify(fields)).toString("base64url");
}

function unpack(packed: string): RawParams | null {
  if (packed.length > MAX_PACKED_CHARS) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(packed, "base64url").toString("utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as RawParams) : null;
  } catch {
    return null;
  }
}

/** A packed request is checked in full again: anyone can write one. */
export function readPackedRequest(packed: string): AuthorizeResult {
  const params = unpack(packed);
  return params ? readFields(params) : { kind: "refuse" };
}

/** The query of `/connect`: what the app sent, or `r`, the same request packed. */
export function readAuthorizeRequest(params: RawParams): AuthorizeResult {
  return typeof params.r === "string" ? readPackedRequest(params.r) : readFields(params);
}

function readFields(params: RawParams): AuthorizeResult {
  const app = typeof params.client_id === "string" ? appForClientId(params.client_id) : null;
  if (!app || params.redirect_uri !== app.redirectUri) return { kind: "refuse" };

  const state = typeof params.state === "string" ? params.state : null;
  const back = (error: string, description: string): AuthorizeResult => ({
    kind: "return",
    url: errorUrl({ app, state }, error, description),
  });

  const fields: Fields = {};
  for (const name of FIELDS) {
    const value = params[name];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string") return back("invalid_request", `${name} must be sent once.`);
    fields[name] = value;
  }
  if (fields.response_type !== "code") return back("unsupported_response_type", "response_type must be code.");
  if (fields.code_challenge_method !== "S256" || !CHALLENGE_RE.test(fields.code_challenge ?? "")) {
    return back("invalid_request", "Send a code_challenge with code_challenge_method S256.");
  }
  if (fields.resource !== MCP_RESOURCE) return back("invalid_target", `resource must be ${MCP_RESOURCE}.`);

  const request = { app, codeChallenge: fields.code_challenge!, state };
  if (packRequest(request).length > MAX_PACKED_CHARS) {
    // Without the state: it is the only part that can be this long.
    return { kind: "return", url: errorUrl({ app, state: null }, "invalid_request", "The request is too long.") };
  }
  return { kind: "ok", request };
}

type ReturnTo = Pick<AuthorizeRequest, "app" | "state">;

/** Every answer names AST as the issuer; ChatGPT relies on it. */
function returnUrl({ app, state }: ReturnTo, answer: Record<string, string>): string {
  const url = new URL(app.redirectUri);
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", ISSUER);
  return url.toString();
}

export function codeUrl(to: ReturnTo, code: string): string {
  return returnUrl(to, { code });
}

export function errorUrl(to: ReturnTo, error: string, description: string): string {
  return returnUrl(to, { error, error_description: description });
}

export function cancelledUrl(to: ReturnTo): string {
  return errorUrl(to, "access_denied", "The connection was not approved.");
}

/** AST could not answer just now; the app can offer to try again. */
export function unavailableUrl(to: ReturnTo): string {
  return errorUrl(to, "temporarily_unavailable", "Try again in a moment.");
}

/** Where someone who is not signed in goes first; sign-in brings them back. */
export function signInPath(request: AuthorizeRequest): string {
  return `/auth/login?next=${encodeURIComponent(`/connect?r=${packRequest(request)}`)}`;
}
