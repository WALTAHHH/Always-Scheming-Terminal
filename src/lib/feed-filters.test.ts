import { describe, it, expect } from "vitest";
import {
  describeFilters,
  EMPTY_FILTERS,
  isEmptyFilters,
  matchesFilter,
  parseFilterState,
  parseSavedFilterName,
  sameFilters,
  toSavedFilter,
} from "./feed-filters";

const f = (over: Partial<typeof EMPTY_FILTERS>) => ({ ...EMPTY_FILTERS, ...over });

describe("parseSavedFilterName", () => {
  it("trims and collapses spaces", () => {
    expect(parseSavedFilterName("  Tencent   deals ")).toEqual({ ok: true, value: "Tencent deals" });
  });
  it("refuses empty, non-string and over-long names", () => {
    expect(parseSavedFilterName("   ").ok).toBe(false);
    expect(parseSavedFilterName(42).ok).toBe(false);
    expect(parseSavedFilterName("x".repeat(61)).ok).toBe(false);
    expect(parseSavedFilterName("x".repeat(60)).ok).toBe(true);
  });
});

describe("parseFilterState", () => {
  it("fills missing dimensions and dedupes values", () => {
    const r = parseFilterState({ companies: [" Tencent", "Tencent", ""], mode: "and" });
    expect(r).toEqual({ ok: true, value: f({ companies: ["Tencent"], mode: "and" }) });
  });
  it("refuses unknown keys, wrong types and an empty set", () => {
    expect(parseFilterState({ company: ["Tencent"] })).toMatchObject({ ok: false, error: "filters.company is not a filter" });
    expect(parseFilterState({ themes: "ai" }).ok).toBe(false);
    expect(parseFilterState({ themes: [1] }).ok).toBe(false);
    expect(parseFilterState({ mode: "xor", themes: ["ai"] }).ok).toBe(false);
    expect(parseFilterState({ search: "   ", mode: "and" })).toMatchObject({ ok: false, error: "filters has nothing selected" });
    expect(parseFilterState(null).ok).toBe(false);
    expect(parseFilterState([]).ok).toBe(false);
  });
  it("caps values per dimension and value length", () => {
    expect(parseFilterState({ themes: Array.from({ length: 51 }, (_, i) => `t${i}`) }).ok).toBe(false);
    expect(parseFilterState({ themes: ["x".repeat(121)] }).ok).toBe(false);
    expect(parseFilterState({ search: "x".repeat(201) }).ok).toBe(false);
  });
});

describe("sameFilters", () => {
  it("ignores value order", () => {
    expect(sameFilters(f({ themes: ["a", "b"] }), f({ themes: ["b", "a"] }))).toBe(true);
    expect(sameFilters(f({ themes: ["a"] }), f({ themes: ["a", "b"] }))).toBe(false);
  });
  it("compares mode only when it changes the result", () => {
    expect(sameFilters(f({ themes: ["a"], mode: "and" }), f({ themes: ["a"] }))).toBe(true);
    expect(sameFilters(f({ themes: ["a", "b"], mode: "and" }), f({ themes: ["a", "b"] }))).toBe(false);
  });
});

describe("describeFilters", () => {
  it("names each dimension in drawer order, the search, and the mode", () => {
    expect(describeFilters(f({ companies: ["Tencent", "Roblox"], themes: ["ai"], search: "layoffs" }))).toBe(
      'Theme: ai · Company: Tencent, Roblox · Search: "layoffs" · matches any'
    );
    expect(describeFilters(f({ segments: ["Mobile"] }))).toBe("Segment: Mobile");
  });
});

describe("matchesFilter", () => {
  const story = { title: "Tencent buys a studio", body: null, tags: { company: ["Tencent"], category: ["M&A"] }, sources: { name: "VGC" } };
  it("passes everything with no filters", () => {
    expect(matchesFilter(story, EMPTY_FILTERS)).toBe(true);
    expect(isEmptyFilters(EMPTY_FILTERS)).toBe(true);
  });
  it("any vs all", () => {
    expect(matchesFilter(story, f({ companies: ["Tencent"], categories: ["Earnings"] }))).toBe(true);
    expect(matchesFilter(story, f({ companies: ["Tencent"], categories: ["Earnings"], mode: "and" }))).toBe(false);
    expect(matchesFilter(story, f({ companies: ["Tencent"], categories: ["M&A"], mode: "and" }))).toBe(true);
  });
  it("matches segments through the company map, and search on title", () => {
    const seg = new Map([["tencent", "Platform"]]);
    expect(matchesFilter(story, f({ segments: ["Platform"] }), seg)).toBe(true);
    expect(matchesFilter(story, f({ segments: ["Mobile"] }), seg)).toBe(false);
    expect(matchesFilter(story, f({ search: "BUYS" }))).toBe(true);
  });
});

describe("toSavedFilter", () => {
  it("survives a stored value that no longer parses", () => {
    const s = toSavedFilter({ id: "1", name: "Old", filters: "nonsense", created_at: null, updated_at: null });
    expect(s.filters).toEqual(EMPTY_FILTERS);
    expect(s.description).toBe("");
  });
});
