import { describe, expect, it, vi } from "vitest";

// 2,500 aliases: more than one 1,000-row page.
const ALIASES = Array.from({ length: 2500 }, (_, i) => ({
  alias: `Alias${i}`,
  entity_id: `e${i}`,
  alias_type: "common",
  entities: { canonical_name: `Entity${i}`, entity_type: "company" },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const b = {
        select: () => b,
        order: () => b,
        range: async (from: number, to: number) => ({ data: ALIASES.slice(from, to + 1), error: null }),
      };
      return b;
    },
  }),
}));

describe("entity resolver alias cache", () => {
  it("loads every alias, past the first 1,000 rows", async () => {
    const { resolveCompanyNamesToEntityIds } = await import("./entity-resolver");
    const map = await resolveCompanyNamesToEntityIds(["alias2400", "Alias5"]);
    expect(map.get("alias2400")).toBe("e2400");
    expect(map.get("Alias5")).toBe("e5");
  });
});
