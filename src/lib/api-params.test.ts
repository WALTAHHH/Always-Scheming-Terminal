import { describe, expect, it } from "vitest";
import { parseIsoDate, parseLimit, parseScore, parseSignalType, unknownParam } from "./api-params";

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

describe("unknownParam", () => {
  it("names the first unknown one, what is accepted, and a hint when there is one", () => {
    expect(unknownParam(["limit"], ["limit"])).toBeNull();
    expect(unknownParam(["limit", "type"], ["limit", "kind"], { type: "Use kind." })).toBe(
      'Unknown parameter "type". Use kind. Accepted: limit, kind'
    );
  });
});

describe("parseScore", () => {
  it("reads numbers from 0 to 1 and names the parameter when it cannot", () => {
    for (const [raw, value] of [["0.45", 0.45], ["1", 1], [".5", 0.5], ["0", 0], [null, null]] as const) {
      expect(parseScore("min_score", raw)).toEqual({ ok: true, value });
    }
    for (const bad of ["1.5", "-0.1", "abc", "0.4x"]) {
      expect(parseScore("min_score", bad)).toEqual({ ok: false, error: expect.stringMatching(/^min_score must be/) });
    }
  });
});

describe("parseIsoDate", () => {
  it("accepts ISO dates and timestamps", () => {
    for (const good of ["2026-12-01", "2028-02-29", "2026-12-01T08:00:00Z", "2026-12-01T23:30:00-08:00"]) {
      expect(parseIsoDate("since", good)).toEqual({ ok: true, value: good });
    }
  });
  it("rejects words, other formats and days that do not exist", () => {
    for (const bad of ["lastweek", "week 5", "12/01/2026", "2026-13-45", "2026-02-30", "2026"]) {
      expect(parseIsoDate("since", bad), bad).toEqual({ ok: false, error: expect.stringContaining(bad) });
    }
  });
});
