import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  select: "" as string,
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock("@/lib/api-auth", () => ({ requireApiKey: async () => ({ ok: true, keyId: "k", owner: "o" }) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const name of ["order", "limit", "lt", "eq", "gte", "lte"]) {
        b[name] = (...args: unknown[]) => {
          m.calls.push([name, ...args]);
          return b;
        };
      }
      b.select = (s: string) => {
        m.select = s;
        return b;
      };
      b.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      return b;
    },
  }),
}));

import { GET } from "./route";

const get = (qs: string) => GET(new Request(`http://x/api/v1/items${qs}`));

describe("GET /api/v1/items", () => {
  beforeEach(() => {
    m.select = "";
    m.calls = [];
  });

  it("uses an inner join on signals when filtering by signal_type, so unmatched items drop out", async () => {
    const res = await get("?signal_type=acquisition");
    expect(res.status).toBe(200);
    expect(m.select).toMatch(/signals!inner\s*\(/);
    expect(m.calls).toContainEqual(["eq", "signals.signal_type", "acquisition"]);
  });

  it("keeps a plain signals embed without the filter", async () => {
    await get("");
    expect(m.select).not.toContain("!inner");
    expect(m.calls).toContainEqual(["limit", 50]);
  });

  it("caps limit at 100", async () => {
    await get("?limit=5000");
    expect(m.calls).toContainEqual(["limit", 100]);
  });

  it("answers 400 for an unknown signal_type or a bad limit", async () => {
    const bad = await get("?signal_type=merger");
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("Use one of: acquisition");
    expect((await get("?limit=abc")).status).toBe(400);
  });
});
