import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// The middleware builds a Supabase server client and calls auth.getUser().
// For logged-out callers that returns no user; we only need the shape.
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, { cookies }: { cookies: { setAll: (c: unknown[]) => void } }) => ({
    auth: {
      getUser: async () => {
        // As when a session is refreshed: the new cookie must reach the browser.
        cookies.setAll([{ name: "refreshed", value: "1", options: {} }]);
        return { data: { user: null }, error: null };
      },
    },
  }),
}));

import { middleware } from "@/middleware";

/** A NextResponse.next() carries x-middleware-next: 1 and status 200. */
function isPassThrough(res: Response): boolean {
  return res.status === 200 && res.headers.get("x-middleware-next") === "1";
}

describe("middleware public /unsubscribe", () => {
  it("lets GET /unsubscribe?token=... through without redirect when logged out", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/unsubscribe?token=abc")
    );
    expect(res.status).not.toBe(307);
    expect(res.headers.get("location")).toBeNull();
    expect(isPassThrough(res)).toBe(true);
  });

  it("lets POST /unsubscribe (RFC 8058 one-click) through when logged out", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/unsubscribe?token=abc", {
        method: "POST",
      })
    );
    expect(res.status).not.toBe(307);
    expect(isPassThrough(res)).toBe(true);
  });

  it("still redirects logged-out users away from /", async () => {
    const res = await middleware(new NextRequest("https://terminal.always-scheming.com/"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/auth/login");
  });

  it("preserves the requested deep link as ?next= when bouncing to login", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/?company=Acme%20Games")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/login");
    expect(loc.searchParams.get("next")).toBe("/?company=Acme%20Games");
  });

  it("preserves a nested path + query as ?next= too", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/profile?tab=watchlist")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/login");
    expect(loc.searchParams.get("next")).toBe("/profile?tab=watchlist");
  });

  it("neutralises a hostile path so the echoed ?next= can never be cross-origin", async () => {
    // `/%09/evil.com` is what browsers strip into `//evil.com`; the shared guard
    // must reject it before it is echoed into ?next=.
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/%09/evil.com")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/login");
    const next = loc.searchParams.get("next");
    expect(next).not.toContain("\t");
    expect(next?.startsWith("//")).toBeFalsy();
  });

  it("still redirects a sibling path (does not make /unsubscribe/* public)", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/profile")
    );
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/auth/login");
  });

  it("does not make a look-alike path (/unsubscribe-now) public", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/unsubscribe-now")
    );
    expect(res.status).toBe(307);
  });
});

describe("middleware public PWA manifest", () => {
  it("lets GET /manifest.json through when logged out (no 307 to /auth/login)", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/manifest.json")
    );
    expect(res.status).not.toBe(307);
    expect(res.headers.get("location")).toBeNull();
    expect(isPassThrough(res)).toBe(true);
  });

  it("lets GET /.well-known/assetlinks.json through when logged out", async () => {
    const res = await middleware(
      new NextRequest(
        "https://terminal.always-scheming.com/.well-known/assetlinks.json"
      )
    );
    expect(res.status).not.toBe(307);
    expect(isPassThrough(res)).toBe(true);
  });

  it("still gates deep links used by the digest (e.g. /signals?topic=ai)", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/signals?topic=ai")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/login");
    expect(loc.searchParams.get("next")).toBe("/signals?topic=ai");
  });

  it("does not make a manifest look-alike path public (/manifest.json.bak)", async () => {
    const res = await middleware(
      new NextRequest(
        "https://terminal.always-scheming.com/manifest.json.bak"
      )
    );
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/auth/login");
  });
});

describe("middleware email-link forwarding", () => {
  it("sends a password-reset ?code= at the site root to /auth/set-password", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/?code=abc123")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/set-password");
    expect(loc.searchParams.get("code")).toBe("abc123");
  });

  it("forwards a ?token_hash= link that lands on /auth/login", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/auth/login?token_hash=TH&type=invite")
    );
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/auth/set-password");
    expect(loc.searchParams.get("token_hash")).toBe("TH");
    expect(loc.searchParams.get("type")).toBe("invite");
  });

  it("lets /auth/set-password itself through when logged out", async () => {
    const res = await middleware(
      new NextRequest("https://terminal.always-scheming.com/auth/set-password?code=abc123")
    );
    expect(isPassThrough(res)).toBe(true);
  });
});

describe("middleware public /developers", () => {
  const get = (path: string) => middleware(new NextRequest(`https://terminal.always-scheming.com${path}`));

  it("lets a signed-out visitor through, and tells crawlers not to index it", async () => {
    const res = await get("/developers");
    expect(isPassThrough(res)).toBe(true);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it.each(["/developers/anything-else", "/developers-now", "/companies", "/api-explorer", "/profile"])(
    "still sends a signed-out visitor from %s to sign-in",
    async (path) => {
      const res = await get(path);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/auth/login");
    }
  );
});

describe("middleware public policy pages", () => {
  const get = (path: string) => middleware(new NextRequest(`https://terminal.always-scheming.com${path}`));

  it.each(["/privacy", "/terms", "/refunds"])("lets a signed-out visitor read %s, unlisted by crawlers", async (path) => {
    const res = await get(path);
    expect(isPassThrough(res)).toBe(true);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it.each(["/privacy/x", "/terms-now", "/refunds/x"])("still sends %s to sign-in", async (path) => {
    const res = await get(path);
    expect(res.status).toBe(307);
  });
});

describe("middleware public MCP sign-in discovery", () => {
  const get = (path: string) => middleware(new NextRequest(`https://terminal.always-scheming.com${path}`));

  it.each([
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/api/mcp",
  ])("lets %s through when logged out", async (path) => {
    expect(isPassThrough(await get(path))).toBe(true);
  });

  it("lets /connect do its own sign-in redirect, and nobody frame it", async () => {
    for (const path of ["/connect?code_challenge=x", "/auth/login?next=%2Fconnect"]) {
      const res = await get(path);
      expect(isPassThrough(res)).toBe(true);
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
      expect(res.headers.get("set-cookie")).toContain("refreshed=1");
    }
  });

  it.each(["/.well-known/oauth-protected-resource/other", "/connect/other", "/connected"])(
    "still sends a signed-out visitor from %s to sign-in",
    async (path) => {
      const res = await get(path);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/auth/login");
    }
  );
});
