import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";

const m = vi.hoisted(() => ({ hashes: new Set<string>(), lookedUp: [] as string[], touched: [] as string[],
  owner: "user:1",
  rpc: [] as Array<{ p_bucket: string; p_window_seconds: number; p_limit: number }>,
  allowed: true,
  userId: null as string | null,
}));

vi.mock("./current-user", () => ({
  currentUserId: async () => {
    if (m.userId === "throws") throw new Error("auth down");
    return m.userId;
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async (_name: string, args: (typeof m.rpc)[number]) => {
      m.rpc.push(args);
      return { data: [{ allowed: m.allowed, reset_at: new Date(Date.now() + 30_000).toISOString() }], error: null };
    },
    from: () => {
      let hash = "";
      const b = {
        select: () => b,
        update: (v: { last_used_at?: string }) => {
          if (v.last_used_at) m.touched.push(v.last_used_at);
          return b;
        },
        is: () => b,
        eq: (col: string, v: string) => {
          if (col === "key_hash") {
            hash = v;
            m.lookedUp.push(v);
          }
          return b;
        },
        single: async () =>
          m.hashes.has(hash)
            ? { data: { id: "k1", owner: m.owner, scopes: [], rate_limit_rpm: 60 }, error: null }
            : { data: null, error: { code: "PGRST116" } },
        then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
      };
      return b;
    },
  }),
}));

import { requireApiKey, requireSignalAccess } from "./api-auth";
import { withApiAnalytics } from "./analytics-server";
import { NextResponse } from "next/server";

const sha = (k: string) => createHash("sha256").update(k).digest("hex");
const call = (authorization?: string) =>
  requireApiKey(new Request("http://x/api/v1/items", { headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  m.hashes = new Set([sha("ast_good")]);
  m.lookedUp = [];
  m.touched = [];
  m.owner = "user:1";
  m.rpc = [];
  m.allowed = true;
  m.userId = null;
});

describe("requireApiKey", () => {
  it("accepts a valid key, with the scheme in any case", async () => {
    for (const h of ["Bearer ast_good", "bearer ast_good", "Bearer  ast_good "]) {
      const r = await call(h);
      expect(r).toMatchObject({ ok: true, keyId: "k1", owner: "user:1" });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(m.touched).toHaveLength(3);
  });

  it("answers a missing key with a 401 that says how to send one and where keys come from", async () => {
    for (const h of [undefined, "Bearer ", "Token ast_good"]) {
      const r = (await call(h)) as NextResponse;
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBe('Bearer realm="ast", error="invalid_request"');
      const body = await r.json();
      expect(body.error).toMatch(/Authorization: Bearer <key>/);
      expect(body.how_to_get_a_key).toMatch(/profile page/);
      expect(body.docs).toBe("https://terminal.always-scheming.com/llms.txt");
    }
    expect(m.lookedUp).toEqual([]);
  });

  it("answers an unknown or revoked key with invalid_token", async () => {
    const r = (await call("Bearer ast_revoked")) as NextResponse;
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect((await r.json()).error).toMatch(/not recognised or has been revoked/);
  });
});

describe("request limits", () => {
  const from = (ip: string, authorization?: string) =>
    new Request("http://x/api/v1/signals", {
      headers: { "x-forwarded-for": ip, ...(authorization ? { authorization } : {}) },
    });

  it("counts a key by its own limit, and the demo key by visitor", async () => {
    await requireApiKey(from("1.1.1.1", "Bearer ast_good"));
    expect(m.rpc).toEqual([{ p_bucket: "key:k1", p_window_seconds: 60, p_limit: 60 }]);
    m.owner = "public";
    m.rpc = [];
    for (const ip of ["1.1.1.1", "2.2.2.2"]) await requireApiKey(from(ip, "Bearer ast_good"));
    expect(m.rpc.map((r) => r.p_limit)).toEqual([20, 20]);
    expect(m.rpc[0].p_bucket).toMatch(/^visitor:[0-9a-f]{32}$/);
    expect(m.rpc[0].p_bucket).not.toBe(m.rpc[1].p_bucket);
  });

  it("answers 429 with the seconds to wait", async () => {
    m.allowed = false;
    const res = (await requireApiKey(from("1.1.1.1", "Bearer ast_good"))) as NextResponse;
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res.json()).error).toMatch(/60 requests a minute/);
  });

  it("opens all signals to a key or a signed-in reader, recent ones to everyone else", async () => {
    expect(await requireSignalAccess(from("1.1.1.1", "Bearer ast_good"))).toEqual({ ok: true, recentOnly: false });
    m.owner = "public";
    expect(await requireSignalAccess(from("1.1.1.1", "Bearer ast_good"))).toEqual({ ok: true, recentOnly: true });
    expect(await requireSignalAccess(from("1.1.1.1"))).toEqual({ ok: true, recentOnly: true });
    m.userId = "throws";
    expect(await requireSignalAccess(from("1.1.1.1"))).toEqual({ ok: true, recentOnly: true });
    m.rpc = [];
    m.userId = "u1";
    expect(await requireSignalAccess(from("1.1.1.1"))).toEqual({ ok: true, recentOnly: false });
    expect(m.rpc).toEqual([]);
  });

  it("limits a visitor without a key, and rejects a bad key rather than ignoring it", async () => {
    expect(((await requireSignalAccess(from("1.1.1.1", "Bearer ast_bad"))) as NextResponse).status).toBe(401);
    m.allowed = false;
    expect(((await requireSignalAccess(from("1.1.1.1"))) as NextResponse).status).toBe(429);
  });
});

describe("counting callers", () => {
  it("counts a call with a working key and not one with a bad key", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const route = withApiAnalytics("items", async (request) => {
        const auth = await requireApiKey(request);
        return auth instanceof NextResponse ? auth : new Response("ok");
      });
      const get = (key: string) => route(new Request("http://x/api/v1/items", { headers: { authorization: `Bearer ${key}` } }));
      expect((await get("ast_bad")).status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
      expect((await get("ast_good")).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
