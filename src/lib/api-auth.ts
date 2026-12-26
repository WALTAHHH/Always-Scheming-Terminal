import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { NextResponse, after } from "next/server";
import { createHash } from "crypto";
import { noteApiCaller } from "./analytics-server";
import { SELF_SERVE_RATE_LIMIT_RPM, ownerForUser, userIdFromKeyOwner } from "./api-keys";
import { isDemoKeyOwner } from "./api-keys-shared";
import { VISITOR_REQUESTS_PER_MINUTE, countAccountDay, countKeyRequest, countVisitorRequest, tooManyRequests } from "./api-limits";
import { currentUserId } from "./current-user";
import { accountLimits } from "./entitlements";
import { checkAccessToken, isAccessToken } from "./mcp-connections";
import { MCP_SIGN_IN_STAGE, RESOURCE_METADATA_URL } from "./mcp-oauth";
import { PLAN_LIMITS, type PlanLimits } from "./plan-limits";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

type ApiKeyRow = { id: string; owner: string; scopes: string[]; rate_limit_rpm: number };

/** A caller let in. `limits` is what its account's plan allows (decision 049). */
export type ApiAccess = { ok: true; keyId: string; owner: string; limits: PlanLimits };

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

const KEY_ERROR = "This API key is not recognised or has been revoked.";
const CONNECTION_ERROR = "This connection has expired or was disconnected.";
const VISITOR_ERROR = `Without your own key you can make ${VISITOR_REQUESTS_PER_MINUTE} requests a minute. Wait for the Retry-After seconds, then go on.`;

/** The demo key, shared by everyone: recent stories only, and no briefs. */
const DEMO_LIMITS: PlanLimits = {
  requestsPerMinute: VISITOR_REQUESTS_PER_MINUTE,
  requestsPerDay: null,
  briefsPerDay: 0,
  recentOnly: true,
  savedFilters: false,
};

/**
 * What a key may do: its account's plan, except that a requests-a-minute
 * number an admin set on the key itself wins. A key an admin made has no
 * account; it gets Pro's limits with its own number. Null when the key's
 * account no longer exists.
 */
async function limitsForKey(apiKey: ApiKeyRow): Promise<PlanLimits | null> {
  if (isDemoKeyOwner(apiKey.owner)) return DEMO_LIMITS;
  const userId = userIdFromKeyOwner(apiKey.owner);
  if (!userId) return { ...PLAN_LIMITS.pro, requestsPerMinute: apiKey.rate_limit_rpm };
  const limits = await accountLimits(userId);
  if (!limits) return null;
  const setByHand = apiKey.rate_limit_rpm !== SELF_SERVE_RATE_LIMIT_RPM;
  return setByHand ? { ...limits, requestsPerMinute: apiKey.rate_limit_rpm } : limits;
}

/** The 429 for an account past its plan's requests for the day, or null when it may go on. */
async function overDailyLimit(userId: string | null, limits: PlanLimits): Promise<NextResponse | null> {
  if (!userId || limits.requestsPerDay === null) return null;
  const day = await countAccountDay(userId, limits.requestsPerDay);
  if (day.ok) return null;
  return tooManyRequests(
    `This account has used its ${limits.requestsPerDay} requests for today. The count resets at 00:00 UTC.`,
    day.retryAfter
  );
}

/**
 * Validate Bearer token from Authorization header against api_keys table.
 * Returns { ok: true, keyId, owner, limits } on success, or a NextResponse 401/429/503 on failure.
 * Each call counts against the key's requests a minute and its account's
 * requests a day, if its plan has a cap; the shared demo key counts per
 * visitor instead (decision 020).
 */
export async function requireApiKey(
  request: Request
): Promise<ApiAccess | NextResponse> {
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
      return unauthorized(KEY_ERROR, "invalid_token");
    }
    apiKey = data as unknown as ApiKeyRow;
  } catch (e) {
    console.error("[api-auth] DB query failed:", e);
    return NextResponse.json({ error: "Auth service unavailable" }, { status: 503 });
  }

  const demo = isDemoKeyOwner(apiKey.owner);
  const limits = await limitsForKey(apiKey);
  if (!limits) return unauthorized(KEY_ERROR, "invalid_token");
  const limit = demo ? await countVisitorRequest(request) : await countKeyRequest(apiKey.id, limits.requestsPerMinute);
  if (!limit.ok) {
    return tooManyRequests(
      demo
        ? `${VISITOR_ERROR} A key from a Pro account allows more.`
        : `This key allows ${limits.requestsPerMinute} requests a minute. Wait for the Retry-After seconds, then go on.`,
      limit.retryAfter
    );
  }

  const dayRefusal = await overDailyLimit(userIdFromKeyOwner(apiKey.owner), limits);
  if (dayRefusal) return dayRefusal;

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
  return { ok: true, keyId: apiKey.id, owner: apiKey.owner, limits };
}

/**
 * The MCP server's check: an API key, or the token of an app the person
 * connected by signing in (decision 023). Those tokens work here and nowhere
 * else. A connection acts as its account, like a key the person made.
 */
export async function requireMcpAccess(
  request: Request
): Promise<ApiAccess | NextResponse> {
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
    return withSignInPointer(unauthorized(CONNECTION_ERROR, "invalid_token"));
  }
  // Counted by account, so connecting again does not add to the allowance.
  const limits = await accountLimits(connection.userId);
  if (!limits) return withSignInPointer(unauthorized(CONNECTION_ERROR, "invalid_token"));
  const limit = await countKeyRequest(`mcp:${connection.userId}`, limits.requestsPerMinute);
  if (!limit.ok) {
    return tooManyRequests(
      `Connected apps allow ${limits.requestsPerMinute} requests a minute. Wait for the Retry-After seconds, then go on.`,
      limit.retryAfter
    );
  }
  const dayRefusal = await overDailyLimit(connection.userId, limits);
  if (dayRefusal) return dayRefusal;
  return { ok: true, keyId: connection.connectionId, owner: ownerForUser(connection.userId), limits };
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
 * them; anyone else, the demo key, and a plan with that limit see recent ones only.
 */
export async function requireSignalAccess(
  request: Request
): Promise<{ ok: true; recentOnly: boolean } | NextResponse> {
  if (request.headers.has("authorization")) {
    const auth = await requireApiKey(request);
    return auth instanceof NextResponse ? auth : { ok: true, recentOnly: auth.limits.recentOnly };
  }
  // A failed session check means signed out, never full access.
  if (await currentUserId().catch(() => null)) return { ok: true, recentOnly: false };
  const limit = await countVisitorRequest(request);
  if (!limit.ok) return tooManyRequests(`${VISITOR_ERROR} A key from a Pro account allows more.`, limit.retryAfter);
  return { ok: true, recentOnly: true };
}
