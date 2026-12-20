import { describe, it, expect } from "vitest";
import {
  encodeItemsCursor,
  itemsCursorFilter,
  parseItemsCursor,
  parseMinImportance,
  unknownItemsParam,
} from "./items-api";

describe("unknownItemsParam", () => {
  it("accepts the documented parameters", () => {
    expect(unknownItemsParam(new URLSearchParams("limit=5&cursor=x&min_importance=0.4&date_from=2026-12-01"))).toBeNull();
  });
  it("rejects offset and points at cursor", () => {
    const msg = unknownItemsParam(new URLSearchParams("offset=100"));
    expect(msg).toContain('"offset"');
    expect(msg).toContain("next_cursor");
  });
  it("rejects a typo", () => {
    expect(unknownItemsParam(new URLSearchParams("limt=5"))).toContain('"limt"');
  });
});

describe("items cursor", () => {
  it("round-trips published_at and id", () => {
    const c = { publishedAt: "2026-12-18T10:00:00+00:00", id: "b6c1" };
    expect(parseItemsCursor(encodeItemsCursor(c))).toEqual({ ok: true, value: c });
  });
  it("round-trips a row with no published_at", () => {
    const c = { publishedAt: null, id: "b6c1" };
    expect(parseItemsCursor(encodeItemsCursor(c))).toEqual({ ok: true, value: c });
  });
  it("still accepts the old bare timestamp cursor", () => {
    expect(parseItemsCursor("2026-12-18T10:00:00+00:00")).toEqual({
      ok: true,
      value: { legacyPublishedAt: "2026-12-18T10:00:00+00:00" },
    });
  });
  it("rejects garbage", () => {
    expect(parseItemsCursor("not-a-cursor").ok).toBe(false);
    expect(parseItemsCursor(Buffer.from('{"p":"x","i":"1"}').toString("base64url")).ok).toBe(false);
  });
  it("builds the tie-safe filter", () => {
    expect(itemsCursorFilter({ publishedAt: "2026-12-18T10:00:00+00:00", id: "abc" })).toBe(
      'published_at.lt."2026-12-18T10:00:00+00:00",and(published_at.eq."2026-12-18T10:00:00+00:00",id.lt."abc"),published_at.is.null'
    );
    expect(itemsCursorFilter({ publishedAt: null, id: "abc" })).toBe('and(published_at.is.null,id.lt."abc")');
  });
});

describe("parseMinImportance", () => {
  it("reads numbers from 0 to 1", () => {
    expect(parseMinImportance("0.45")).toEqual({ ok: true, value: 0.45 });
    expect(parseMinImportance("1")).toEqual({ ok: true, value: 1 });
    expect(parseMinImportance(null)).toEqual({ ok: true, value: null });
  });
  it("rejects anything else", () => {
    for (const bad of ["1.5", "-0.1", "abc", "0.4x"]) expect(parseMinImportance(bad).ok).toBe(false);
  });
});
