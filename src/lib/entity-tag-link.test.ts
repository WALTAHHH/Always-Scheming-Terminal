import { describe, expect, it } from "vitest";
import {
  companyTagsToResolve,
  escapeLike,
  linkCompanyTagsToEntity,
  uniqueNames,
} from "./entity-tag-link";

/** Minimal fake of the supabase-js query builder for the calls this helper makes. */
function fakeSupabase(aliases: string[], tags: Array<{ id: string; value: string; entity_id: string | null }>) {
  const calls: Array<{ op: string; filters: Record<string, unknown> }> = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let op = "select";
    let patch: Record<string, unknown> = {};
    const b = {
      select: () => b,
      update: (p: Record<string, unknown>) => { op = "update"; patch = p; return b; },
      eq: (c: string, v: unknown) => { filters[`eq:${c}`] = v; return op === "select" && table === "entity_aliases" ? Promise.resolve({ data: aliases.map((alias) => ({ alias })), error: null }) : b; },
      ilike: (c: string, v: string) => { filters[`ilike:${c}`] = v; return b; },
      is: (c: string, v: unknown) => { filters[`is:${c}`] = v; return b; },
      then: (resolve: (r: unknown) => void) => {
        calls.push({ op, filters: { ...filters } });
        const pattern = String(filters["ilike:value"] ?? "").replace(/\\(.)/g, "$1").toLowerCase();
        const hit = tags.filter((t) => t.entity_id === null && t.value.toLowerCase() === pattern);
        for (const t of hit) t.entity_id = String(patch.entity_id);
        resolve({ data: hit.map((t) => ({ id: t.id })), error: null });
      },
    };
    return b;
  };
  return { client: { from } as never, calls };
}

describe("entity tag linking", () => {
  it("escapes LIKE wildcards", () => {
    expect(escapeLike("100%_Games\\")).toBe("100\\%\\_Games\\\\");
  });

  it("dedupes names without case", () => {
    expect(uniqueNames(["Capcom", " capcom ", "CAPCOM Co", "", null])).toEqual(["Capcom", "CAPCOM Co"]);
  });

  it("links unlinked tags whose case differs from the alias, and leaves linked tags alone", async () => {
    const tags = [
      { id: "1", value: "Capcom", entity_id: null },
      { id: "2", value: "CAPCOM", entity_id: null },
      { id: "3", value: "Capcom", entity_id: "other" },
      { id: "4", value: "Sega", entity_id: null },
    ];
    const { client, calls } = fakeSupabase(["Capcom", "capcom"], tags);
    const res = await linkCompanyTagsToEntity(client, "cap-id", "Capcom");
    expect(res).toEqual({ linked: 2 });
    expect(tags.map((t) => t.entity_id)).toEqual(["cap-id", "cap-id", "other", null]);
    // Every update is limited to unlinked company tags
    for (const c of calls) {
      expect(c.filters["eq:dimension"]).toBe("company");
      expect(c.filters["is:entity_id"]).toBeNull();
    }
  });

  it("resolves AI-added company tags along with existing ones", () => {
    expect(companyTagsToResolve(["Sony"], ["Capcom", "Sony"])).toEqual(["Sony", "Capcom"]);
    expect(companyTagsToResolve(undefined, ["Capcom"])).toEqual(["Capcom"]);
  });
});
