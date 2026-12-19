import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";

const m = vi.hoisted(() => ({ hashes: new Set<string>(), lookedUp: [] as string[], touched: [] as string[] }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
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
            ? { data: { id: "k1", owner: "user:1", scopes: [], rate_limit_rpm: 60 }, error: null }
            : { data: null, error: { code: "PGRST116" } },
        then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
      };
      return b;
    },
  }),
}));

import { requireApiKey } from "./api-auth";
import { NextResponse } from "next/server";

const sha = (k: string) => createHash("sha256").update(k).digest("hex");
const call = (authorization?: string) =>
  requireApiKey(new Request("http://x/api/v1/items", { headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  m.hashes = new Set([sha("ast_good")]);
  m.lookedUp = [];
  m.touched = [];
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
