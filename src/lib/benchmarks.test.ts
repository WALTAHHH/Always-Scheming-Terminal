import { describe, expect, it } from "vitest";
import { chartPaths, equalWeightChange, equalWeightSeries, normalizedSeries } from "./benchmarks";

const h = (...closes: number[]) => closes.map((close, i) => ({ date: `d${i}`, close }));

describe("normalizedSeries", () => {
  it("rebases to 100 and samples evenly, interpolating between closes", () => {
    expect(normalizedSeries(h(50, 75, 100), 5)).toEqual([100, 125, 150, 175, 200]);
  });
  it("skips bad closes and needs two good ones", () => {
    expect(normalizedSeries(h(0, 10, NaN, 20), 2)).toEqual([100, 200]);
    expect(normalizedSeries(h(10), 3)).toBeNull();
    expect(normalizedSeries(undefined)).toBeNull();
  });
});

describe("equalWeightSeries", () => {
  it("averages the members' rebased series, ignoring members with no data", () => {
    expect(equalWeightSeries([h(10, 20), h(100, 50), undefined], 2)).toEqual([100, 125]);
    expect(equalWeightSeries([undefined, h(5)], 2)).toBeNull();
  });
});

describe("equalWeightChange", () => {
  it("averages known changes", () => {
    expect(equalWeightChange([4, -1, null])).toBe(1.5);
    expect(equalWeightChange([null])).toBeNull();
  });
});

describe("chartPaths", () => {
  it("puts every series on one scale that includes the 100 baseline", () => {
    const { points, baselineY } = chartPaths([
      [100, 110],
      [100, 90],
    ]);
    expect(points).toEqual(["0.00,50.00 100.00,5.00", "0.00,50.00 100.00,95.00"]);
    expect(baselineY).toBe(50);
  });
  it("has no baseline without series", () => {
    expect(chartPaths([])).toEqual({ points: [], baselineY: null });
  });
});
