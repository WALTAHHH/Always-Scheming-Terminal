import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { NextResponse, after } from "next/server";
import { createHash } from "crypto";
import { noteApiCaller } from "./analytics-server";
import { SELF_SERVE_RATE_LIMIT_RPM, ownerForUser } from "./api-keys";
import { isDemoKeyOwner } from "./api-keys-shared";
import { VISITOR_REQUESTS_PER_MINUTE, countKeyRequest, countVisitorRequest, tooManyRequests } from "./api-limits";
import { currentUserId } from "./current-user";
import { checkAccessToken, isAccessToken } from "./mcp-connections";
import { MCP_SIGN_IN_STAGE, RESOURCE_METADATA_URL } from "./mcp-oauth";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

type ApiKeyRow = { id: string; owner: string; scopes: string[]; rate_limit_rpm: number };

const SITE = "https://terminal.always-scheming.com";

/** Where a caller without a working key goes next, in every 401. */
export const API_KEY_HELP = {
  how_to_get_a_key: `Sign in at ${SITE}/auth/login (request access there if you have no account), then create a key on your profile page (Plan & API). The key is shown once.`,
  docs: `${SITE}/llms.txt`,
};

/**
 * A 401 an agent can act on: what was wrong, how to send the key, where keys
 * come from. The WWW-Authenticate header is the standard Bearer challenge
 * (RFC 6750) without an OAuth pointer, since AST keys are not OAuth tokens.
 */
export function unauthorized(error: string, code: "invalid_request" | "invalid_token"): NextResponse {
  return NextResponse.json(
    { error, ...API_KEY_HELP },
    {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer realm="ast", error="${code}"` },
    }
  );
}

const VISITOR_ERROR = `Without your own key you can make ${VISITOR_REQUESTS_PER_MINUTE} requests a minute. Wait for the Retry-After seconds, then go on.`;

/**
 * Validate Bearer token from Authorization header against api_keys table.
 * Returns { ok: true, keyId, owner } on success, or a NextResponse 401/429/503 on failure.
 * Each call counts against the key's requests a minute; the shared demo key
 * counts per visitor instead (decision 020).
 */
export async function requireApiKey(
  request: Request
): Promise<{ ok: true; keyId: string; owner: string } | NextResponse> {
  // The scheme is case-insensitive (RFC 7235), so "bearer" works too.
  const match = /^bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) {
    return unauthorized(
      "Missing API key. Send it as an Authorization header: Authorization: Bearer <key>.",
      "invalid_request"
    );
  }

  const rawKey = match[1];
  const keyHash = createHash("sha256").update(rawKey).digest("hex");

  let apiKey: ApiKeyRow | null;
  try {
    const supabase = createClient<Database>(supabaseUrl, supabaseKey);
    const { data, error } = await supabase
      .from("api_keys")
      .select("id, owner, scopes, rate_limit_rpm")
      .eq("key_hash", keyHash)
      .is("revoked_at", null)
      .single();
    if (error || !data) {
      return unauthorized("This API key is not recognised or has been revoked.", "invalid_token");
    }
    apiKey = data as unknown as ApiKeyRow;
  } catch (e) {
    console.error("[api-auth] DB query failed:", e);
    return NextResponse.json({ error: "Auth service unavailable" }, { status: 503 });
  }

  const demo = isDemoKeyOwner(apiKey.owner);
  const limit = demo ? await countVisitorRequest(request) : await countKeyRequest(apiKey.id, apiKey.rate_limit_rpm);
  if (!limit.ok) {
    return tooManyRequests(
      demo
        ? `${VISITOR_ERROR} Your own key allows more.`
        : `This key allows ${apiKey.rate_limit_rpm} requests a minute. Wait for the Retry-After seconds, then go on.`,
      limit.retryAfter
    );
  }

  // Record last_used_at after the response is sent. A bare un-awaited
  // promise was dropped when the serverless function froze, so the column
  // stayed empty (ast_brief walkthrough, 2026-12-19). after() keeps the
  // function alive until it finishes.
  const keyId = apiKey.id;
  const touch = async () => {
    try {
      await createClient<Database>(supabaseUrl, supabaseKey)
        .from("api_keys")
        .update({ last_used_at: new Date().toISOString() } as never)
        .eq("id", keyId);
    } catch {
      /* best effort */
    }
  };
  try {
    after(touch);
  } catch {
    // Outside a request (scripts, tests): run it now.
    void touch();
  }

  noteApiCaller(request, { keyId: apiKey.id, owner: apiKey.owner });
  return { ok: true, keyId: apiKey.id, owner: apiKey.owner };
}

/**
 * The MCP server's check: an API key, or the token of an app the person
 * connected by signing in (decision 023). Those tokens work here and nowhere
 * else. A connection acts as its account, like a key the person made.
 */
export async function requireMcpAccess(
  request: Request
): Promise<{ ok: true; keyId: string; owner: string } | NextResponse> {
  const token = /^bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (MCP_SIGN_IN_STAGE === "off" || !token || !isAccessToken(token)) {
    const auth = await requireApiKey(request);
    return auth instanceof NextResponse ? withSignInPointer(auth) : auth;
  }

  let connection: { connectionId: string; userId: string } | null;
  try {
    connection = await checkAccessToken(token);
  } catch (e) {
    console.error("[api-auth] token check failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Auth service unavailable" }, { status: 503 });
  }
  if (!connection) {
    return withSignInPointer(unauthorized("This connection has expired or was disconnected.", "invalid_token"));
  }
  // Counted by account, so connecting again does not add to the allowance.
  const limit = await countKeyRequest(`mcp:${connection.userId}`, SELF_SERVE_RATE_LIMIT_RPM);
  if (!limit.ok) {
    return tooManyRequests(
      `Connected apps allow ${SELF_SERVE_RATE_LIMIT_RPM} requests a minute. Wait for the Retry-After seconds, then go on.`,
      limit.retryAfter
    );
  }
  return { ok: true, keyId: connection.connectionId, owner: ownerForUser(connection.userId) };
}

/** Tells an app where sign-in is described (RFC 9728). Claude and ChatGPT start from this. */
function withSignInPointer(response: NextResponse): NextResponse {
  if (MCP_SIGN_IN_STAGE !== "off" && response.status === 401) {
    const challenge = response.headers.get("WWW-Authenticate");
    response.headers.set("WWW-Authenticate", `${challenge}, resource_metadata="${RESOURCE_METADATA_URL}"`);
  }
  return response;
}

/**
 * Who may read signals, and how far back. A key is checked like anywhere else.
 * Without one, a signed-in reader (the web app's signals panel) sees all of
 * them; anyone else, and the demo key, sees recent ones only.
 */
export async function requireSignalAccess(
  request: Request
): Promise<{ ok: true; recentOnly: boolean } | NextResponse> {
  if (request.headers.has("authorization")) {
    const auth = await requireApiKey(request);
    return auth instanceof NextResponse ? auth : { ok: true, recentOnly: isDemoKeyOwner(auth.owner) };
  }
  // A failed session check means signed out, never full access.
  if (await currentUserId().catch(() => null)) return { ok: true, recentOnly: false };
  const limit = await countVisitorRequest(request);
  if (!limit.ok) return tooManyRequests(`${VISITOR_ERROR} A key allows more.`, limit.retryAfter);
  return { ok: true, recentOnly: true };
}
