import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  SEGMENTS,
  SEGMENT_IDS,
  isKnownSegmentId,
  entitySegmentForId,
  displayIdForEntitySegment,
  entitySegmentsForUser,
} from "./segments";

describe("segment constants + mapping (profile-redesign.md §5)", () => {
  it("defines exactly the 8 canonical segments with unique ids and entity segments", () => {
    expect(SEGMENTS).toHaveLength(8);
    expect(new Set(SEGMENTS.map((s) => s.id)).size).toBe(8);
    expect(new Set(SEGMENTS.map((s) => s.entitySegment)).size).toBe(8);
  });

  it("pins the three drifted display → entities.segment mappings", () => {
    expect(entitySegmentForId("Mobile-First / F2P Specialists")).toBe("Mobile-First / F2P");
    expect(entitySegmentForId("Infrastructure / Middleware / Services")).toBe(
      "Infrastructure / Middleware",
    );
    expect(entitySegmentForId("Investment / Holding / Corporate")).toBe("Investment / Holding");
  });

  it("keeps the five identical mappings identical", () => {
    for (const id of [
      "Platform Holders & Big Tech",
      "Major Western Publishers",
      "Major Asian Publishers",
      "PC/Console Studios & Indies",
      "Mid-Market / European Publishers",
    ]) {
      expect(entitySegmentForId(id)).toBe(id);
    }
  });

  it("round-trips id ↔ entities.segment", () => {
    for (const s of SEGMENTS) {
      expect(displayIdForEntitySegment(s.entitySegment)).toBe(s.id);
      expect(entitySegmentForId(s.id)).toBe(s.entitySegment);
    }
  });

  it("returns null for unknown / empty input", () => {
    expect(entitySegmentForId("nope")).toBeNull();
    expect(entitySegmentForId(null)).toBeNull();
    expect(entitySegmentForId(undefined)).toBeNull();
    expect(entitySegmentForId("")).toBeNull();
    expect(displayIdForEntitySegment("nope")).toBeNull();
    expect(displayIdForEntitySegment(null)).toBeNull();
  });

  it("maps a user's stored ids to entity segments, ignoring stale ids", () => {
    const out = entitySegmentsForUser([
      "Mobile-First / F2P Specialists",
      "Investment / Holding / Corporate",
      "Not A Real Segment",
    ]);
    expect(out).toEqual(new Set(["Mobile-First / F2P", "Investment / Holding"]));
  });

  it("returns an empty set for empty / missing selections", () => {
    expect(entitySegmentsForUser([]).size).toBe(0);
    expect(entitySegmentsForUser(null).size).toBe(0);
    expect(entitySegmentsForUser(undefined).size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Card R2 (t_76c6bc93) — segments redesign: definition copy + DB guard.
// ---------------------------------------------------------------------------

describe("segment definition copy (card R2, issue #33)", () => {
  it("gives every segment a non-empty, single-line label and definition", () => {
    for (const s of SEGMENTS) {
      expect(s.label.trim().length).toBeGreaterThan(0);
      expect(s.definition.trim().length).toBeGreaterThan(0);
      // One-line by design: the card renders it under the label, not as prose.
      expect(s.label).not.toContain("\n");
      expect(s.definition).not.toContain("\n");
    }
  });

  it("keeps the label identical to the stored id (stored string stays the id)", () => {
    for (const s of SEGMENTS) {
      expect(s.label).toBe(s.id);
    }
    expect(new Set(SEGMENTS.map((s) => s.definition)).size).toBe(8);
  });
});

describe("segment ids exist as distinct entities.segment values (card R2 DB guard)", () => {
  // Read the seed migration — the in-repo source of truth for `entities.segment`
  // membership — so the guard runs without a live DB. Parsing every
  // `INSERT INTO entities` block and collecting the segment column (the quoted
  // value that sits immediately before the numeric/NULL market_cap_b field).
  const seedPath = path.resolve(__dirname, "../../supabase/migrations/011_seed_entities.sql");
  const seed = fs.readFileSync(seedPath, "utf-8");

  const segmentValues = (() => {
    const out: string[] = [];
    for (const block of seed.match(/INSERT INTO entities\b[\s\S]*?;/g) ?? []) {
      out.push(...(block.match(/'([^']+)',\s*(?:NULL|[\d.]+),\s*'/g) ?? []).map(
        (m) => m.slice(1, m.indexOf("',")),
      ));
    }
    return out;
  })();

  const distinct = new Set(segmentValues);

  it("has exactly 8 distinct entities.segment values — there is no 9th", () => {
    expect(distinct.size).toBe(8);
  });

  it("matches the 8 constant entity segments exactly (no unknown, no missing)", () => {
    expect(distinct).toEqual(new Set(SEGMENTS.map((s) => s.entitySegment)));
  });

  it("seeds at least one entity for every constant id", () => {
    for (const s of SEGMENTS) {
      expect(segmentValues.filter((v) => v === s.entitySegment).length).toBeGreaterThan(0);
    }
  });
});

describe("SEGMENT_IDS + isKnownSegmentId (R7 validator)", () => {
  it("SEGMENT_IDS mirrors the 8 catalogue ids exactly", () => {
    expect([...SEGMENT_IDS].sort()).toEqual(SEGMENTS.map((s) => s.id).sort());
  });

  it("recognises each canonical id and nothing else", () => {
    for (const s of SEGMENTS) expect(isKnownSegmentId(s.id)).toBe(true);
    // entity-segment strings are NOT stored ids, so they must not validate.
    expect(isKnownSegmentId("Mobile-First / F2P")).toBe(false);
    expect(isKnownSegmentId("Infrastructure / Middleware")).toBe(false);
  });

  it("rejects non-string / empty / unknown inputs", () => {
    for (const bad of [null, undefined, 42, {}, [], "", "Not A Segment"]) {
      expect(isKnownSegmentId(bad)).toBe(false);
    }
  });
});
