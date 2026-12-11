/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect } from "vitest";
import { createServerClient } from "@supabase/ssr";

import {
  base64urlEncode,
  authCookieKey,
  createChunks,
  serializeSessionCookies,
  buildBrowserCookies,
  MAX_CHUNK_SIZE,
  BASE64_PREFIX,
  DEFAULT_MAX_AGE_SECONDS,
  TESTER_EMAIL,
  TESTER_USER_ID,
} from "../../scripts/qa-login.mjs";

// A realistic session payload (shape written by auth-js: the Session object).
function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    access_token: "header.payload.signature",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: "refresh-token-value",
    user: { id: TESTER_USER_ID, email: TESTER_EMAIL },
    ...overrides,
  };
}

describe("qa-login serializer helpers", () => {
  it("pins the hard-restricted tester identity", () => {
    expect(TESTER_EMAIL).toBe("tester@always-scheming.com");
    expect(TESTER_USER_ID).toBe("148f282d-ae20-40ff-b86f-75f43ba5cc3d");
  });

  it("base64url-encodes as unpadded base64url (matches Node's codec)", () => {
    for (const s of ["", "abc", '{"a":1}', "héllo—wörld", "𝔘𝔫𝔦𝔠𝔬𝔡𝔢"]) {
      expect(base64urlEncode(s)).toBe(Buffer.from(s, "utf8").toString("base64url"));
    }
    expect(base64urlEncode("héllo—wörld")).not.toMatch(/[+/=]/);
  });

  it("derives the auth cookie key from the project URL", () => {
    expect(authCookieKey("https://abcdefghijklmno.supabase.co")).toBe(
      "sb-abcdefghijklmno-auth-token"
    );
  });

  it("emits a single cookie when the value fits", () => {
    const chunks = createChunks("sb-x-auth-token", "base64-shortvalue");
    expect(chunks).toEqual([{ name: "sb-x-auth-token", value: "base64-shortvalue" }]);
  });

  it("chunks large values at MAX_CHUNK_SIZE and round-trips", () => {
    // Force multiple chunks with a large, non-ASCII payload so encodeURIComponent
    // expansion (%XX) is exercised at the chunk boundary.
    const big = BASE64_PREFIX + "A".repeat(MAX_CHUNK_SIZE) + "é".repeat(500);
    const chunks = createChunks("sb-x-auth-token", big);
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((c, i) => {
      expect(c.name).toBe(`sb-x-auth-token.${i}`);
      // Each chunk must fit when URI-encoded (the ssr boundary contract).
      expect(encodeURIComponent(c.value).length).toBeLessThanOrEqual(MAX_CHUNK_SIZE);
    });
    expect(chunks.map((c) => c.value).join("")).toBe(big);
  });

  it("serializes the session with the base64- prefix", () => {
    const session = makeSession();
    const cookies = serializeSessionCookies("sb-x-auth-token", session);
    expect(cookies[0].value.startsWith(BASE64_PREFIX)).toBe(true);
    // A single cookie for a normal session; name is the bare key.
    expect(cookies).toHaveLength(1);
    expect(cookies[0].name).toBe("sb-x-auth-token");
  });

  it("builds host-only cookies for the local origin with ssr default lifetime", () => {
    const now = 1_700_000_000;
    const cookies = buildBrowserCookies(
      "sb-x-auth-token",
      makeSession(),
      "http://localhost:3005",
      now
    );
    expect(cookies[0]).toMatchObject({
      url: "http://localhost:3005",
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "Lax",
      expires: now + DEFAULT_MAX_AGE_SECONDS,
    });
    expect((cookies[0] as Record<string, unknown>).domain).toBeUndefined();
  });
});

describe("qa-login cookie format is read back by @supabase/ssr", () => {
  // The real proof of format compatibility: feed the emitted cookies into a real
  // @supabase/ssr server client and confirm it reconstructs the session.
  const key = "sb-testref-auth-token";

  function serverClientWith(cookies: Array<{ name: string; value: string }>) {
    return createServerClient("https://testref.supabase.co", "anon-key", {
      cookieOptions: { name: key },
      cookies: {
        getAll() {
          return cookies;
        },
        setAll() {
          /* read-only for this test */
        },
      },
    });
  }

  it("reconstructs a session from emitted single-cookie output", async () => {
    const session = makeSession();
    const cookies = serializeSessionCookies(key, session);
    const client = serverClientWith(cookies);
    const { data } = await client.auth.getSession();
    expect(data.session?.access_token).toBe(session.access_token);
    expect(data.session?.refresh_token).toBe(session.refresh_token);
    expect(data.session?.user?.id).toBe(TESTER_USER_ID);
  });

  it("reconstructs a session from chunked (.0/.1) output", async () => {
    // Large user object forces chunking across multiple cookies.
    const session = makeSession({
      user: { id: TESTER_USER_ID, email: TESTER_EMAIL, blob: "x".repeat(4000) },
    });
    const cookies = serializeSessionCookies(key, session);
    expect(cookies.length).toBeGreaterThan(1);
    expect(cookies[0].name).toBe(`${key}.0`);

    const client = serverClientWith(cookies);
    const { data } = await client.auth.getSession();
    expect(data.session?.refresh_token).toBe(session.refresh_token);
    expect((data.session?.user as { blob?: string })?.blob?.length).toBe(4000);
  });
});
