import { describe, expect, it } from "vitest";
import { chartPaths, COMPANY_COLORS, equalWeightChange, equalWeightSeries, fundChangeOver, normalizedSeries, previousClose, seriesChange, toggleCharted } from "./benchmarks";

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

describe("toggleCharted", () => {
  it("keeps each line's colour when another is removed, and gives the free one to the next", () => {
    const three = ["a", "b", "c"].reduce(toggleCharted, []);
    const without = toggleCharted(three, "b");
    expect(without).toEqual([three[0], three[2]]);
    expect(toggleCharted(without, "d").at(-1)).toEqual({ id: "d", color: COMPANY_COLORS[1] });
  });
  it("adds nothing once every colour is taken", () => {
    const full = COMPANY_COLORS.map((color, i) => ({ id: `c${i}`, color }));
    expect(toggleCharted(full, "extra")).toBe(full);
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

describe("fundChangeOver", () => {
  const on = (...points: [string, number][]) => points.map(([date, close]) => ({ date, close }));
  const usd = { changePercent: 9, currency: "USD" };
  const fund = { quote: { changePercent: 0.5, currency: "USD" }, history: on(["2024-01-01", 50], ["2026-01-01", 100], ["2026-02-01", 110]) };

  it("starts where the company's own chart starts, not where the fund's does", () => {
    const company = { quote: usd, history: on(["2026-01-02", 10], ["2026-02-01", 5]) };
    expect(fundChangeOver("all", company, fund)).toBeCloseTo(10);
  });
  it("uses the first point of the first day and the last of the last on an hourly chart", () => {
    const hourly = { history: on(["2026-02-02", 100], ["2026-02-02", 101], ["2026-02-06", 103], ["2026-02-06", 104]) };
    expect(fundChangeOver("1w", { quote: usd, history: on(["2026-02-02", 1], ["2026-02-06", 2]) }, hourly)).toBeCloseTo(4);
  });
  it("is null when the fund has no price near either end", () => {
    expect(fundChangeOver("1mo", { history: on(["2025-12-20", 1], ["2026-02-01", 2]) }, fund)).toBeNull();
    expect(fundChangeOver("1mo", { history: on(["2026-01-01", 1], ["2026-02-20", 2]) }, fund)).toBeNull();
    expect(fundChangeOver("1mo", { history: on(["2026-02-01", 1]) }, fund)).toBeNull();
  });
  it("compares one day only for US dollar listings", () => {
    expect(fundChangeOver("1d", { quote: usd, history: [] }, fund)).toBe(0.5);
    expect(fundChangeOver("1d", { quote: usd, history: [] }, { ...fund, quote: { changePercent: 0, currency: "USD" } })).toBeNull();
    expect(fundChangeOver("1d", { quote: { changePercent: 1, currency: "JPY" }, history: [] }, fund)).toBeNull();
  });
});
