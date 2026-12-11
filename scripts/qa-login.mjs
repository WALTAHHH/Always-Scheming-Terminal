#!/usr/bin/env node
// scripts/qa-login.mjs
//
// Mint a real Supabase session for the single QA tester account and emit it as
// browser cookies ready to inject into a LOCAL build, so QA agents never have
// to drive a login form by hand (browser_vault is origin-locked to production
// and the local build talks to the same Supabase project).
//
// No password is involved: we use the service-role key to generate a magic-link
// token for the tester, then exchange it with the anon client via verifyOtp.
//
// SAFETY: this file hard-restricts the minted identity to
// tester@always-scheming.com (id 148f282d-ae20-40ff-b86f-75f43ba5cc3d). It will
// refuse any other email. It only ever reads the prod service-role key from the
// env file on this box for local dev; never print tokens/keys to stdout.
//
// Usage:
//   node scripts/qa-login.mjs \
//     --env /home/mdion/Always-Scheming-Terminal/.env.local \
//     --out /tmp/qa-session-cookies.json \
//     --port 3005
//
// Emits a Playwright / CDP Network.setCookies-compatible JSON array for
// http://localhost:<port>. See scripts/qa-login.md for how to apply it.

import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Hard-restricted tester identity. Do NOT widen this without a security review.
// ---------------------------------------------------------------------------
export const TESTER_EMAIL = "tester@always-scheming.com";
export const TESTER_USER_ID = "148f282d-ae20-40ff-b86f-75f43ba5cc3d";

// Matches @supabase/ssr MAX_CHUNK_SIZE (dist/main/utils/chunker.js).
export const MAX_CHUNK_SIZE = 3180;
// Matches @supabase/ssr BASE64_PREFIX (dist/main/cookies.js).
export const BASE64_PREFIX = "base64-";
// Matches @supabase/ssr DEFAULT_COOKIE_OPTIONS.maxAge (400 days).
export const DEFAULT_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

// ---------------------------------------------------------------------------
// Pure helpers (exported for the unit test).
// ---------------------------------------------------------------------------

/**
 * Encode a JS string as unpadded base64url — the exact alphabet/behaviour of
 * @supabase/ssr's stringToBase64URL (UTF-8 bytes -> base64url, no padding).
 */
export function base64urlEncode(str) {
  return Buffer.from(str, "utf8").toString("base64url");
}

/**
 * Derive the auth-js cookie/storage key from the project URL.
 * supabase-js: `sb-${baseUrl.hostname.split('.')[0]}-auth-token`.
 */
export function authCookieKey(supabaseUrl) {
  const host = new URL(supabaseUrl).hostname;
  return `sb-${host.split(".")[0]}-auth-token`;
}

/**
 * Faithful port of @supabase/ssr's createChunks(key, value, chunkSize):
 * splits on encoded-length (encodeURIComponent) boundaries at MAX_CHUNK_SIZE,
 * never splitting a %XX escape sequence, and returns [{name, value}].
 * When the encoded value fits, returns a single cookie named `key`.
 */
export function createChunks(key, value, chunkSize = MAX_CHUNK_SIZE) {
  const encodedValue0 = encodeURIComponent(value);
  if (encodedValue0.length <= chunkSize) {
    return [{ name: key, value }];
  }
  const chunks = [];
  let encodedValue = encodedValue0;
  while (encodedValue.length > 0) {
    let encodedChunkHead = encodedValue.slice(0, chunkSize);
    const lastEscapePos = encodedChunkHead.lastIndexOf("%");
    if (lastEscapePos > chunkSize - 3) {
      encodedChunkHead = encodedChunkHead.slice(0, lastEscapePos);
    }
    let valueHead = "";
    while (encodedChunkHead.length > 0) {
      try {
        valueHead = decodeURIComponent(encodedChunkHead);
        break;
      } catch (error) {
        if (
          error instanceof URIError &&
          encodedChunkHead.at(-3) === "%" &&
          encodedChunkHead.length > 3
        ) {
          encodedChunkHead = encodedChunkHead.slice(0, encodedChunkHead.length - 3);
        } else {
          throw error;
        }
      }
    }
    chunks.push(valueHead);
    encodedValue = encodedValue.slice(encodedChunkHead.length);
  }
  return chunks.map((v, i) => ({ name: `${key}.${i}`, value: v }));
}

/**
 * Serialize a session object exactly as @supabase/ssr stores it (base64url
 * cookieEncoding, the default for createBrowserClient/createServerClient), then
 * chunk it. Returns [{name, value}] in cookie write order.
 */
export function serializeSessionCookies(key, session) {
  const encoded = BASE64_PREFIX + base64urlEncode(JSON.stringify(session));
  return createChunks(key, encoded);
}

/**
 * Build the CDP Network.setCookies / Playwright addCookies payload for the
 * given origin. Host-only (no domain), path=/, sameSite=Lax, secure=false —
 * identical attributes to what @supabase/ssr writes over plain HTTP, so the
 * local dev server accepts and refreshes the session.
 */
export function buildBrowserCookies(key, session, origin, nowSeconds = Math.floor(Date.now() / 1000)) {
  const expires = nowSeconds + DEFAULT_MAX_AGE_SECONDS;
  return serializeSessionCookies(key, session).map(({ name, value }) => ({
    name,
    value,
    url: origin,
    path: "/",
    expires,
    httpOnly: false,
    secure: false,
    sameSite: "Lax",
  }));
}

// ---------------------------------------------------------------------------
// CLI plumbing
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const args = { env: null, out: null, port: null, email: TESTER_EMAIL };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--env") args.env = next();
    else if (a === "--out") args.out = next();
    else if (a === "--port") args.port = Number(next());
    else if (a === "--email") args.email = next();
    else if (a === "--help" || a === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

export function loadEnvFile(path) {
  const text = readFileSync(path, "utf8");
  const env = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

const DEFAULTS = {
  env: "/home/mdion/Always-Scheming-Terminal/.env.local",
  out: "/tmp/qa-session-cookies.json",
  port: 3005,
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/qa-login.mjs [--env <path>] [--out <path>] [--port <n>]\n" +
        `  --env   env file (default ${DEFAULTS.env})\n` +
        `  --out   cookie JSON output (default ${DEFAULTS.out})\n` +
        `  --port  local dev port (default ${DEFAULTS.port})\n`
    );
    return;
  }

  // Hard-restrict the identity before touching any credential.
  if (args.email !== TESTER_EMAIL) {
    throw new Error(
      `Refused: this tool only mints sessions for ${TESTER_EMAIL}. Got: ${args.email}`
    );
  }

  const envPath = args.env ?? DEFAULTS.env;
  const outPath = args.out ?? DEFAULTS.out;
  const port = args.port ?? DEFAULTS.port;
  const origin = `http://localhost:${port}`;

  const env = loadEnvFile(envPath);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  for (const [name, value] of [
    ["NEXT_PUBLIC_SUPABASE_URL", url],
    ["NEXT_PUBLIC_SUPABASE_ANON_KEY", anonKey],
    ["SUPABASE_SERVICE_ROLE_KEY", serviceRoleKey],
  ]) {
    if (!value) throw new Error(`Missing ${name} in ${envPath}`);
  }

  // 1. Service-role client: mint a magic-link token for the tester only.
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: TESTER_EMAIL,
  });
  if (linkErr) throw new Error(`generateLink failed: ${linkErr.message}`);
  const tokenHash = linkData?.properties?.hashed_token;
  if (!tokenHash) throw new Error("generateLink returned no hashed_token");
  if (linkData.user && linkData.user.id !== TESTER_USER_ID) {
    throw new Error(`Refused: magic link resolved to unexpected user ${linkData.user.id}`);
  }

  // 2. Anon client: exchange the token for a real session (no password).
  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: otpData, error: otpErr } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: tokenHash,
  });
  if (otpErr) throw new Error(`verifyOtp failed: ${otpErr.message}`);
  const session = otpData?.session;
  if (!session) throw new Error("verifyOtp returned no session");
  if (session.user?.id !== TESTER_USER_ID) {
    throw new Error(`Refused: session user ${session.user?.id} is not the tester`);
  }

  // 3. Serialize exactly as @supabase/ssr would, and emit injectable cookies.
  const key = authCookieKey(url);
  const cookies = buildBrowserCookies(key, session, origin);

  writeFileSync(outPath, JSON.stringify(cookies, null, 2) + "\n", { mode: 0o600 });
  chmodSync(outPath, 0o600);

  // Only safe metadata — never the token values.
  const expires = cookies[0].expires;
  console.log("qa-login: session minted for", TESTER_EMAIL);
  console.log("  cookie names :", cookies.map((c) => c.name).join(", "));
  console.log("  expires (unix):", expires, "=", new Date(expires * 1000).toISOString());
  console.log("  origin       :", origin);
  console.log("  out          :", outPath);
}

// Run only when invoked directly, so the unit test can import the helpers.
const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((err) => {
    console.error("qa-login: ERROR:", err.message);
    process.exit(1);
  });
}
