import { describe, expect, it } from "vitest";
import { chartPaths, equalWeightChange, equalWeightSeries, normalizedSeries, previousClose, seriesChange } from "./benchmarks";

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

describe("seriesChange", () => {
  it("reads the change off the end of a rebased series", () => {
    expect(seriesChange([100, 97.5])).toBeCloseTo(-2.5);
    expect(seriesChange(null)).toBeNull();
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
      [110, 120],
      [115, 120],
    ]);
    // Range 100..120: 100 sits at the bottom, 120 at the top.
    expect(points).toEqual(["0.00,50.00 100.00,5.00", "0.00,27.50 100.00,5.00"]);
    expect(baselineY).toBe(95);
  });
  it("has no baseline without series", () => {
    expect(chartPaths([])).toEqual({ points: [], baselineY: null });
  });
});

describe("previousClose", () => {
  it("backs the previous close out of price and day change", () => {
    expect(previousClose({ price: 105, changePercent: 5 })).toBeCloseTo(100);
    expect(previousClose(null)).toBeNull();
  });
  it("rebases a 1D line to it", () => {
    expect(normalizedSeries(h(102, 105), 2, 100)).toEqual([102, 105]);
  });
});
