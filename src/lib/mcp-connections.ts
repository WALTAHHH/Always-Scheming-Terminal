/**
 * Codes, tokens and connections for MCP sign-in (decision 023, migration 039).
 * Raw values exist only in the answer to the app; the database holds hashes.
 * The once-only rules are enforced inside the database functions.
 */
import { createHash, randomBytes } from "crypto";
import {
  ACCESS_TOKEN_SECONDS,
  CODE_SECONDS,
  MCP_SIGN_IN_STAGE,
  REFRESH_TOKEN_SECONDS,
  type McpAppId,
  type McpSignInStage,
} from "./mcp-oauth";
import { createServerClient } from "./supabase";

const PREFIX = { code: "ast_ac_", access: "ast_at_", refresh: "ast_rt_" } as const;
type SecretKind = keyof typeof PREFIX;

function newSecret(kind: SecretKind): string {
  return PREFIX[kind] + randomBytes(32).toString("hex");
}

function hash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** Has the shape AST gives out, so it is worth a database call. */
function looksLike(kind: SecretKind, value: string): boolean {
  return value.startsWith(PREFIX[kind]) && /^[0-9a-f]{64}$/.test(value.slice(PREFIX[kind].length));
}

export function isAccessToken(value: string): boolean {
  return value.startsWith(PREFIX.access);
}

// The generated types do not know migration 039.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => createServerClient() as any;

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

const adminsOnly = (stage: McpSignInStage) => stage !== "invited";

/** May this account connect an app right now? */
export async function mayConnect(userId: string, stage: McpSignInStage = MCP_SIGN_IN_STAGE): Promise<boolean> {
  if (stage === "off") return false;
  return (await call<boolean>("mcp_account_allowed", { p_user_id: userId, p_admins_only: adminsOnly(stage) })) === true;
}

/** A one-minute code for an account that has just pressed Connect. */
export async function createCode(input: { userId: string; app: McpAppId; codeChallenge: string }): Promise<string> {
  const code = newSecret("code");
  const { error } = await db().from("mcp_auth_codes").insert({
    code_hash: hash(code),
    user_id: input.userId,
    app: input.app,
    code_challenge: input.codeChallenge,
    expires_at: new Date(Date.now() + CODE_SECONDS * 1000).toISOString(),
  });
  if (error) throw new Error(`mcp_auth_codes: ${error.message}`);
  return code;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/** Runs a database function that saves new tokens; null when it refuses. */
async function issue(fn: string, args: Record<string, unknown>, stage: McpSignInStage): Promise<TokenPair | null> {
  const accessToken = newSecret("access");
  const refreshToken = newSecret("refresh");
  const outcome = await call<string>(fn, {
    ...args,
    p_admins_only: adminsOnly(stage),
    p_access_hash: hash(accessToken),
    p_refresh_hash: hash(refreshToken),
    p_access_seconds: ACCESS_TOKEN_SECONDS,
    p_refresh_seconds: REFRESH_TOKEN_SECONDS,
  });
  if (outcome === "ok") return { accessToken, refreshToken };
  if (outcome === "reused") console.warn(`[mcp-connections] ${fn}: used twice, connection ended`);
  return null;
}

export async function exchangeCode(
  input: { code: string; app: McpAppId; codeChallenge: string },
  stage: McpSignInStage = MCP_SIGN_IN_STAGE
): Promise<TokenPair | null> {
  if (stage === "off" || !looksLike("code", input.code)) return null;
  return issue(
    "mcp_exchange_code",
    { p_code_hash: hash(input.code), p_app: input.app, p_code_challenge: input.codeChallenge },
    stage
  );
}

export async function refreshTokens(
  input: { refreshToken: string; app: McpAppId },
  stage: McpSignInStage = MCP_SIGN_IN_STAGE
): Promise<TokenPair | null> {
  if (stage === "off" || !looksLike("refresh", input.refreshToken)) return null;
  return issue("mcp_refresh", { p_token_hash: hash(input.refreshToken), p_app: input.app }, stage);
}

/** The connection behind an access token; null when it does not work (any more). */
export async function checkAccessToken(
  token: string,
  stage: McpSignInStage = MCP_SIGN_IN_STAGE
): Promise<{ connectionId: string; userId: string } | null> {
  if (stage === "off" || !looksLike("access", token)) return null;
  const rows = await call<Array<{ connection_id: string; user_id: string }>>("mcp_check_access", {
    p_token_hash: hash(token),
    p_admins_only: adminsOnly(stage),
  });
  const row = rows?.[0];
  return row ? { connectionId: row.connection_id, userId: row.user_id } : null;
}

export interface ConnectedApp {
  id: string;
  app: McpAppId;
  created_at: string;
  last_used_at: string | null;
}

/**
 * The account's working connections, newest first. One with no live refresh
 * token has gone 30 days unused and no longer works, so it is left out.
 */
export async function listConnections(userId: string): Promise<ConnectedApp[]> {
  const { data, error } = await db()
    .from("mcp_connections")
    .select("id, app, created_at, last_used_at")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`mcp_connections: ${error.message}`);
  const connections = (data ?? []) as ConnectedApp[];
  if (connections.length === 0) return [];

  const tokens = await db()
    .from("mcp_tokens")
    .select("connection_id")
    .in("connection_id", connections.map((c) => c.id))
    .eq("kind", "refresh")
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString());
  if (tokens.error) throw new Error(`mcp_tokens: ${tokens.error.message}`);
  const live = new Set((tokens.data ?? []).map((t: { connection_id: string }) => t.connection_id));
  return connections.filter((c) => live.has(c.id));
}

/** Ends one of the account's own connections at once; false when it has no such one. */
export async function endConnection(userId: string, connectionId: string): Promise<boolean> {
  const { data, error } = await db()
    .from("mcp_connections")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", connectionId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id");
  if (error) throw new Error(`mcp_connections: ${error.message}`);
  return (data ?? []).length > 0;
}
