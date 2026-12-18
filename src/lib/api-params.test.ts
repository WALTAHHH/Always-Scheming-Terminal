import { describe, expect, it } from "vitest";
import { parseLimit, parseSignalType } from "./api-params";

describe("parseLimit", () => {
  it("uses the default when missing", () => {
    expect(parseLimit(null, 50, 100)).toEqual({ ok: true, value: 50 });
    expect(parseLimit("", 50, 100)).toEqual({ ok: true, value: 50 });
  });
  it("caps large values at the maximum", () => {
    expect(parseLimit("5000", 50, 100)).toEqual({ ok: true, value: 100 });
  });
  it("rejects values that are not a whole number of at least 1", () => {
    for (const bad of ["abc", "0", "-3", "2.5", "10abc"]) {
      const r = parseLimit(bad, 50, 100);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("limit must be a whole number from 1 to 100");
    }
  });
});

describe("parseSignalType", () => {
  it("allows no filter and known types", () => {
    expect(parseSignalType(null)).toEqual({ ok: true, value: null });
    expect(parseSignalType("acquisition")).toEqual({ ok: true, value: "acquisition" });
  });
  it("rejects unknown types and lists the known ones", () => {
    const r = parseSignalType("m&a");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Unknown signal_type "m&a"\. Use one of: acquisition, fundraising/);
  });
});
