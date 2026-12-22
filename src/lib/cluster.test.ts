import { describe, expect, it } from "vitest";
import { groupByStory } from "./cluster";
import type { FeedItem } from "./database.types";

const item = (id: string, source: string, origin: string | null, title = id): FeedItem =>
  ({ id, title, origin_cluster_id: origin, sources: { name: source, url: "", source_type: "rss" } }) as FeedItem;

describe("groupByStory()", () => {
  it("groups reports by their stored story, newest first in front", () => {
    const got = groupByStory([
      item("c", "GI", "a", "Electronic Arts to become part of Savvy Entertainment"),
      item("x", "GI", null, "Nintendo raises prices"),
      item("b", "VGC", "a", "PIF confirms merger"),
      item("a", "PG", null, "Savvy names Andrew Wilson chief"),
    ]);
    expect(got.map((c) => [c.lead.id, ...c.related.map((r) => r.id)])).toEqual([["c", "b", "a"], ["x"]]);
    expect(got[0]).toMatchObject({ id: "c", sourceCount: 3, sourceNames: ["GI", "VGC", "PG"], isMultiSource: true });
    expect(got[1]).toMatchObject({ sourceCount: 1, isMultiSource: false });
  });

  it("ignores alike titles when the items are separate stories", () => {
    const got = groupByStory([
      item("a", "GI", null, "GTA 6 Dirty Work walkthrough"),
      item("b", "VGC", null, "GTA 6 Doggie Bag walkthrough"),
    ]);
    expect(got).toHaveLength(2);
  });

  it("groups repeats whose first report is not in the list", () => {
    const got = groupByStory([item("c", "GI", "gone"), item("b", "GI", "gone")]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: "c", sourceCount: 1, isMultiSource: false });
  });
});
