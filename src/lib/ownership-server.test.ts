import { describe, expect, it } from "vitest";
import { loadOwnership } from "./ownership-server";

const JAGEX = "11111111-1111-1111-1111-111111111111";
const CVC = "22222222-2222-2222-2222-222222222222";
const AMAZON = "33333333-3333-3333-3333-333333333333";

function fake(tables: Record<string, { data: unknown; error: unknown }>) {
  return {
    from(table: string) {
      const result = tables[table];
      const b: Record<string, unknown> = {};
      for (const op of ["select", "or", "in", "eq"]) b[op] = () => b;
      b.maybeSingle = async () => result;
      b.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return b;
    },
  };
}

describe("loadOwnership", () => {
  it("names the other side of each row", async () => {
    const own = await loadOwnership(
      fake({
        entity_ownership: {
          data: [{ id: "r1", owner_id: CVC, owned_id: JAGEX, role: "co-owner", stake_pct: null, since: null, until: null, source_url: null }],
          error: null,
        },
        entities: { data: [{ id: CVC, canonical_name: "CVC Capital Partners" }], error: null },
      }),
      JAGEX
    );
    expect(own.available).toBe(true);
    expect(own.owners.map((l) => l.entity.canonical_name)).toEqual(["CVC Capital Partners"]);
  });

  it("falls back to parent_id until migration 033 has run", async () => {
    const own = await loadOwnership(
      fake({
        entity_ownership: { data: null, error: { code: "PGRST205" } },
        entities: { data: { id: AMAZON, canonical_name: "Amazon" }, error: null },
      }),
      JAGEX,
      AMAZON
    );
    expect(own.available).toBe(false);
    expect(own.owners).toHaveLength(1);
    expect(own.owners[0]).toMatchObject({ role: "controlling", entity: { canonical_name: "Amazon" } });
  });
});

describe("loadOwnership on a database error", () => {
  it("flags the failure instead of reporting no owners", async () => {
    const own = await loadOwnership(
      fake({ entity_ownership: { data: null, error: { code: "57014" } }, entities: { data: null, error: null } }),
      JAGEX
    );
    expect(own).toMatchObject({ available: true, failed: true, owners: [] });
  });
});
