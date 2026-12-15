import { describe, expect, it } from "vitest";
import { ENTITY_SEGMENTS, parseNewEntity } from "./new-entity";

describe("parseNewEntity", () => {
  it("defaults to a private company with no segment", () => {
    expect(parseNewEntity({ canonical_name: "  Disney  " })).toEqual({
      ok: true,
      value: { canonical_name: "Disney", entity_type: "company", segment: null, is_public: false, ticker: null },
    });
  });

  it("accepts a known segment and upper-cases the ticker", () => {
    const r = parseNewEntity({ canonical_name: "Disney", segment: ENTITY_SEGMENTS[0], is_public: true, ticker: "dis" });
    expect(r).toMatchObject({ ok: true, value: { segment: ENTITY_SEGMENTS[0], is_public: true, ticker: "DIS" } });
  });

  it.each([
    [{}, "Name is required"],
    [{ canonical_name: "x".repeat(121) }, "120"],
    [{ canonical_name: "Disney", entity_type: "planet" }, "Type must be"],
    [{ canonical_name: "Disney", segment: "Theme parks" }, "Unknown segment"],
    [{ canonical_name: "Disney", ticker: "DIS; drop" }, "Ticker"],
    [null, "JSON object"],
    [{ canonical_name: "*" }, "can't contain"],
  ])("rejects %j", (body, message) => {
    const r = parseNewEntity(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });
});
