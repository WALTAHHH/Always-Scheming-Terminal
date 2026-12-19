import { describe, expect, it } from "vitest";
import { escapeIlike, resolveCompany, rowsTaggedWith } from "./company-lookup";
import type { RawSignalRow } from "./signals-api";

type Row = Record<string, unknown>;

/** Fake client: each table answers the first row whose column matches, like ilike/eq would. */
function client(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => {
      let rows = tables[table] ?? [];
      const b = {
        select: () => b,
        limit: () => b,
        ilike: (col: string, v: string) => {
          rows = rows.filter((r) => String(r[col] ?? "").toLowerCase() === v.replace(/\\(.)/g, "$1").toLowerCase());
          return b;
        },
        eq: (col: string, v: string) => {
          rows = rows.filter((r) => r[col] === v);
          return b;
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return b;
    },
  };
}

const ea = { id: "ea", canonical_name: "Electronic Arts", ticker: "EA" };
const tt = { id: "tt", canonical_name: "Take-Two Interactive", ticker: "TTWO" };
const db = client({
  entities: [ea, tt],
  entity_aliases: [{ alias: "Take-Two", entities: tt }],
});

describe("resolveCompany", () => {
  it("matches the name ignoring case", async () => {
    expect((await resolveCompany(db, "electronic arts"))?.id).toBe("ea");
  });
  it("matches an alias", async () => {
    expect((await resolveCompany(db, "take-two"))?.id).toBe("tt");
  });
  it("matches a ticker in any case", async () => {
    expect((await resolveCompany(db, "ttwo"))?.id).toBe("tt");
  });
  it("returns null when nothing matches", async () => {
    expect(await resolveCompany(db, "Nintendo")).toBeNull();
    expect(await resolveCompany(db, "  ")).toBeNull();
  });
});

describe("escapeIlike", () => {
  it("escapes wildcards so input is matched literally", () => {
    expect(escapeIlike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });
});

describe("rowsTaggedWith", () => {
  const row = (id: string, entity_id: string | null, value: string) =>
    ({ id, content: { content_tags: [{ dimension: "company", entity_id, value }] } }) as unknown as RawSignalRow;
  it("keeps rows tagged with the entity id, not rows whose tag text merely contains the name", () => {
    const rows = [row("1", "ea", "EA"), row("2", "sea", "Sea Limited"), row("3", null, "EA")];
    expect(rowsTaggedWith(rows, "ea").map((r) => r.id)).toEqual(["1"]);
  });
});
