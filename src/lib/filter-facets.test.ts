import { describe, it, expect } from "vitest";
import { dedupeFacets, normalizeFacetName } from "./filter-facets";

describe("normalizeFacetName", () => {
  it("trims, collapses whitespace and casefolds", () => {
    expect(normalizeFacetName("UploadVR")).toBe("uploadvr");
    expect(normalizeFacetName("  UploadVR  ")).toBe("uploadvr");
    expect(normalizeFacetName("Road  to   VR")).toBe("road to vr");
    expect(normalizeFacetName("The Game Business")).toBe("the game business");
  });
});

describe("dedupeFacets", () => {
  it("merges exact duplicate names and sums their counts", () => {
    const out = dedupeFacets([
      { value: "UploadVR", count: 16 },
      { value: "UploadVR", count: 24 },
      { value: "UploadVR", count: 24 },
    ]);
    expect(out).toEqual([{ value: "UploadVR", count: 64 }]);
  });

  it("merges names that differ only by case/whitespace, keeping the first label", () => {
    const out = dedupeFacets([
      { value: "Road to VR", count: 5 },
      { value: "road  to  vr ", count: 7 },
    ]);
    expect(out).toEqual([{ value: "Road to VR", count: 12 }]);
  });

  it("keeps distinct publishers separate and preserves first-seen order", () => {
    const out = dedupeFacets([
      { value: "UploadVR", count: 3 },
      { value: "The Verge", count: 9 },
      { value: "UploadVR", count: 1 },
      { value: "Road to VR", count: 2 },
    ]);
    expect(out).toEqual([
      { value: "UploadVR", count: 4 },
      { value: "The Verge", count: 9 },
      { value: "Road to VR", count: 2 },
    ]);
  });

  it("is a no-op for an already-unique list", () => {
    const input = [
      { value: "A", count: 1 },
      { value: "B", count: 2 },
    ];
    expect(dedupeFacets(input)).toEqual(input);
  });

  it("handles the empty list", () => {
    expect(dedupeFacets([])).toEqual([]);
  });
});
