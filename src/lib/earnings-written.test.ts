import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cutForFree } from "./earnings-changes";
import { COMPARED_TICKERS, earningsComparisonFor } from "./earnings-written";

describe("hand-written comparisons", () => {
  it("covers the five trial companies, by ticker in any case", () => {
    expect(COMPARED_TICKERS).toEqual(["RBLX", "TTWO", "U", "PLTK", "NTES"]);
    expect(earningsComparisonFor("rblx")?.document).toBe("shareholder letter");
    for (const t of ["EA", "constructor", null]) expect(earningsComparisonFor(t)).toBeNull();
  });

  it.each(COMPARED_TICKERS)("%s compares an older document with a newer one, over https", (ticker) => {
    const c = earningsComparisonFor(ticker)!;
    expect(c.previous.date < c.current.date).toBe(true);
    for (const d of [c.previous, c.current]) expect(new URL(d.url).protocol).toBe("https:");
    expect(new Set(c.changes.map((x) => x.title)).size).toBe(c.changes.length);
  });

  it("is imported by the route alone, so it stays out of the browser", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    const root = resolve(process.cwd(), "src");
    const importers = files(root)
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && /earnings-written["']/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(root.length + 1));
    expect(importers).toEqual(["app/api/earnings-changes/route.ts"]);
  });
});

describe("cutForFree", () => {
  it.each(COMPARED_TICKERS)("%s: gives one change and nothing of the others", (ticker) => {
    const full = earningsComparisonFor(ticker)!;
    const { comparison, locked } = cutForFree(full);
    expect(comparison!.changes).toHaveLength(1);
    expect(locked!.count).toBe(full.changes.length - 1);
    expect(locked!.kinds.reduce((n, k) => n + k.count, 0)).toBe(locked!.count);
    const sent = JSON.stringify({ comparison, locked });
    for (const c of full.changes.filter((c) => c.title !== comparison!.changes[0].title)) {
      for (const text of [c.title, c.before, c.after]) expect(sent).not.toContain(text);
    }
  });

  it("prefers a dropped item, and locks nothing when there is one change", () => {
    const full = earningsComparisonFor("RBLX")!;
    expect(cutForFree(full).comparison!.changes[0].kind).toBe("Dropped");
    expect(cutForFree({ ...full, changes: [full.changes[0]] }).locked).toBeNull();
  });
});
