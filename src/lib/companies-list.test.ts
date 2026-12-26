import { describe, expect, it } from "vitest";
import type { EntityData } from "./entity-client";
import type { FeedItem } from "./database.types";
import {
  buildListOptions,
  companiesInList,
  defaultList,
  mapLimited,
  mentionCounts,
  rangeChangePercent,
  sortRows,
  formatMarketCap,
} from "./companies-list";

function ent(id: string, name: string, ticker: string | null, segment: string | null, extra: Partial<EntityData> = {}): EntityData {
  return {
    id, canonical_name: name, entity_type: "company", ticker, exchange: null, is_public: !!ticker,
    description: null, ir_url: null, sec_url: null, segment, market_cap_b: null,
    entity_aliases: [], ...extra,
  };
}

const W = "Major Western Publishers";
const A = "Major Asian Publishers";
const entities = [
  ent("tt", "Take-Two Interactive", "TTWO", W, { entity_aliases: [{ alias: "Take-Two", alias_type: "short" } as never] }),
  ent("ea", "Electronic Arts", "EA", W),
  ent("nx", "Nexon", "3659.T", A),
  ent("kr", "Krafton", "259960.KS", A),
  ent("ss", "Supercell", null, null),
  ent("one", "Lonely Co", "LONE", "Investment / Holding"),
];

describe("buildListOptions", () => {
  it("offers My list (signed in), All, then segments with 2+ companies, using short labels", () => {
    const opts = buildListOptions(entities, new Set(["tt", "ss"]));
    expect(opts.map((o) => `${o.label}:${o.count}`)).toEqual(["★ My list:2", "All:5", "Asian:2", "Western:2"]);
  });

  it("leaves My list out when signed out", () => {
    expect(buildListOptions(entities, null)[0].id).toBe("all");
  });
});

describe("companiesInList", () => {
  it("keeps private companies in My list but not in All or segments", () => {
    const watched = new Set(["tt", "ss"]);
    expect(companiesInList("mine", entities, watched).map((e) => e.id)).toEqual(["tt", "ss"]);
    expect(companiesInList("all", entities, watched).map((e) => e.id)).not.toContain("ss");
    expect(companiesInList(`segment:${A}`, entities, watched).map((e) => e.id)).toEqual(["nx", "kr"]);
  });

  it("leaves watched games and people out of My list and its count", () => {
    const withGame = [...entities, ent("gta", "GTA VI", null, null, { entity_type: "game" })];
    const watched = new Set(["tt", "gta"]);
    expect(companiesInList("mine", withGame, watched).map((e) => e.id)).toEqual(["tt"]);
    expect(buildListOptions(withGame, watched)[0].count).toBe(1);
  });

  it("opens on My list only when it has companies", () => {
    expect(defaultList(new Set(["tt"]))).toBe("mine");
    expect(defaultList(new Set())).toBe("all");
    expect(defaultList(null)).toBe("all");
  });
});

describe("rangeChangePercent", () => {
  const quote = { price: 110, change: 1, changePercent: 0.9, currency: "USD", marketCap: 1 };
  const history = [{ date: "a", close: 100 }, { date: "b", close: 105 }, { date: "c", close: 110 }];
  it("uses the day change for 1D and first-to-last close otherwise", () => {
    expect(rangeChangePercent("1d", quote, history)).toBe(0.9);
    expect(rangeChangePercent("1mo", quote, history)).toBeCloseTo(10);
  });
  it("returns null without enough data", () => {
    expect(rangeChangePercent("1mo", quote, [{ date: "a", close: 100 }])).toBeNull();
    expect(rangeChangePercent("1d", null, history)).toBeNull();
  });
});

describe("mentionCounts", () => {
  const now = Date.UTC(2026, 11, 15);
  const item = (daysAgo: number, companies: string[]) =>
    ({ published_at: new Date(now - daysAgo * 86_400_000).toISOString(), ingested_at: null, tags: { company: companies } }) as unknown as FeedItem;
  it("counts stories from the last 7 days by name, alias or ticker, once per story", () => {
    const counts = mentionCounts(
      [item(1, ["Take-Two", "Take-Two Interactive"]), item(2, ["TTWO"]), item(9, ["Take-Two"]), item(1, ["Nexon"])],
      entities,
      now
    );
    expect(counts.get("tt")).toBe(2);
    expect(counts.get("nx")).toBe(1);
  });
});

describe("sortRows", () => {
  const row = (id: string, change: number | null, mentions = 0, mcap: number | null = null) => ({
    entity: entities.find((e) => e.id === id)!, change, mentions, marketCapB: mcap,
  });
  it("puts the biggest first and rows without a value last", () => {
    const rows = [row("tt", 2), row("ea", null), row("nx", 8), row("kr", -3)];
    expect(sortRows(rows, "change").map((r) => r.entity.id)).toEqual(["nx", "tt", "kr", "ea"]);
  });
  it("sorts by mentions, market cap and name", () => {
    const rows = [row("tt", 0, 1, 30), row("ea", 0, 5, 40), row("nx", 0, 3, null)];
    expect(sortRows(rows, "mentions").map((r) => r.entity.id)).toEqual(["ea", "nx", "tt"]);
    expect(sortRows(rows, "mcap").map((r) => r.entity.id)).toEqual(["ea", "tt", "nx"]);
    expect(sortRows(rows, "name").map((r) => r.entity.id)).toEqual(["ea", "nx", "tt"]);
  });
  it("turns the order round, keeping rows without a value last", () => {
    const rows = [row("tt", 2), row("ea", null), row("nx", 8), row("kr", -3)];
    expect(sortRows(rows, "change", true).map((r) => r.entity.id)).toEqual(["kr", "tt", "nx", "ea"]);
    expect(sortRows(rows, "name", true).map((r) => r.entity.id)).toEqual(["tt", "nx", "kr", "ea"]);
  });
  it("sorts by the day change, with unknown days last", () => {
    const rows = [
      { ...row("tt", 9), day: -1 },
      { ...row("ea", 1), day: 3 },
      { ...row("nx", 5), day: null },
    ];
    expect(sortRows(rows, "day").map((r) => r.entity.id)).toEqual(["ea", "tt", "nx"]);
  });
});

describe("formatMarketCap", () => {
  it("shows billions, and trillions from 1,000B", () => {
    expect(formatMarketCap(31.4)).toBe("31B");
    expect(formatMarketCap(1.46)).toBe("1.5B");
    expect(formatMarketCap(1520)).toBe("1.5T");
    expect(formatMarketCap(null)).toBe("–");
    expect(formatMarketCap(0)).toBe("–");
  });
});

describe("mapLimited", () => {
  it("never runs more than the limit at once and keeps order", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return n * 2;
    });
    expect(peak).toBe(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
});
