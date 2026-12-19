import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { NextResponse, after } from "next/server";
import { createHash } from "crypto";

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

/**
 * Validate Bearer token from Authorization header against api_keys table.
 * Returns { ok: true, keyId, owner } on success, or a NextResponse 401/503 on failure.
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

  return { ok: true, keyId: apiKey.id, owner: apiKey.owner };
}
