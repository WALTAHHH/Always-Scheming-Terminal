import { describe, it, expect } from "vitest";
import Parser from "rss-parser";
import { feedItemExcerpt, fillMissingBodies, htmlToText, truncateExcerpt, BODY_EXCERPT_MAX } from "./feed-text";

const parser = new Parser();

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>T</title><link>https://example.com</link><description>d</description>
<item>
  <title>Studio raises $10m</title>
  <link>https://example.com/a</link>
  <description><![CDATA[<p>The studio &amp; its <b>investors</b> said&nbsp;today.</p>]]></description>
  <content:encoded><![CDATA[<p>Full article text that is much longer.</p>]]></content:encoded>
</item>
<item>
  <title>Only encoded</title>
  <link>https://example.com/b</link>
  <content:encoded><![CDATA[<div><p>Encoded only body.</p><script>alert(1)</script></div>]]></content:encoded>
</item>
<item>
  <title>Nothing</title>
  <link>https://example.com/c</link>
</item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><id>x</id><updated>2026-12-01T00:00:00Z</updated>
<entry><title>Atom summary</title><id>1</id><link href="https://example.com/1"/><updated>2026-12-01T00:00:00Z</updated>
  <summary type="html">&lt;p&gt;Summary &lt;em&gt;teaser&lt;/em&gt;&lt;/p&gt;</summary>
</entry>
<entry><title>Atom content</title><id>2</id><link href="https://example.com/2"/><updated>2026-12-01T00:00:00Z</updated>
  <content type="html">&lt;p&gt;Atom content body&lt;/p&gt;</content>
</entry>
</feed>`;

describe("feedItemExcerpt with real rss-parser output", () => {
  it("reads the RSS description, stripped of HTML", async () => {
    const feed = await parser.parseString(RSS);
    expect(feedItemExcerpt(feed.items[0])).toBe("The studio & its investors said today.");
  });

  it("falls back to content:encoded when there is no description", async () => {
    const feed = await parser.parseString(RSS);
    expect(feedItemExcerpt(feed.items[1])).toBe("Encoded only body.");
  });

  it("returns null when the feed gives no text", async () => {
    const feed = await parser.parseString(RSS);
    expect(feedItemExcerpt(feed.items[2])).toBeNull();
  });

  it("reads an Atom summary and an Atom content", async () => {
    const feed = await parser.parseString(ATOM);
    expect(feedItemExcerpt(feed.items[0])).toBe("Summary teaser");
    expect(feedItemExcerpt(feed.items[1])).toBe("Atom content body");
  });

  it("rss-parser never sets the fields ingest used to read", async () => {
    // Guards the June 2026 regression: a rename turned contentSnippet into
    // bodySnippet, a field rss-parser does not have.
    const feed = await parser.parseString(RSS);
    const item = feed.items[0] as Record<string, unknown>;
    expect(item.bodySnippet).toBeUndefined();
    expect(item.body).toBeUndefined();
  });
});

describe("htmlToText", () => {
  it("decodes numeric and named entities", () => {
    expect(htmlToText("Pok&#233;mon &#x2014; &ldquo;hi&rdquo;")).toBe("Pokémon — “hi”");
  });
  it("keeps words apart across block tags", () => {
    expect(htmlToText("<p>one</p><p>two</p>")).toBe("one two");
  });
  it("drops scripts, styles and comments", () => {
    expect(htmlToText("a<style>.x{}</style><!-- c -->b<script>x()</script>")).toBe("a b");
  });
});

describe("truncateExcerpt", () => {
  it("leaves short text alone", () => {
    expect(truncateExcerpt("short")).toBe("short");
  });
  it("cuts long text at a word break within the limit", () => {
    const long = "word ".repeat(400).trim();
    const out = truncateExcerpt(long);
    expect(out.length).toBeLessThanOrEqual(BODY_EXCERPT_MAX);
    expect(out.endsWith("word…")).toBe(true);
  });
  it("cuts text with no spaces at the limit", () => {
    const out = truncateExcerpt("x".repeat(2000));
    expect(out.length).toBe(BODY_EXCERPT_MAX);
  });
});

describe("fillMissingBodies", () => {
  // A stand-in for the Supabase client: `stored` maps external_id to the body
  // in the database. It records every select and update.
  function fakeClient(stored: Map<string, string | null>) {
    const selects: string[][] = [];
    const updates: { id: string; body: string; guardedOnNull: boolean }[] = [];
    const client = {
      from: () => ({
        select: () => {
          const q = {
            eq: () => q,
            is: () => q,
            in: (_col: string, ids: string[]) => {
              selects.push(ids);
              const data = ids.filter((id) => stored.has(id) && stored.get(id) === null).map((id) => ({ id, external_id: id }));
              return Promise.resolve({ data, error: null });
            },
          };
          return q;
        },
        update: ({ body }: { body: string }) => ({
          eq: (_col: string, id: string) => ({
            is: (col: string, value: null) => {
              updates.push({ id, body, guardedOnNull: col === "body" && value === null });
              return Promise.resolve({ error: null });
            },
          }),
        }),
      }),
    };
    return { client, selects, updates };
  }

  it("fills only rows stored with a null body, guarded on null", async () => {
    const stored = new Map<string, string | null>([
      ["a", null],
      ["b", "already set"],
    ]);
    const { client, updates } = fakeClient(stored);
    const filled = await fillMissingBodies(client, "src", [
      { external_id: "a", body: "new a" },
      { external_id: "b", body: "new b" },
      { external_id: "c", body: "not stored" },
    ]);
    expect(filled).toBe(1);
    expect(updates).toEqual([{ id: "a", body: "new a", guardedOnNull: true }]);
  });

  it("skips feed rows with no excerpt and queries in chunks of 25", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ external_id: `x${i}`, body: i === 0 ? null : "t" }));
    const { client, selects } = fakeClient(new Map());
    await fillMissingBodies(client, "src", rows);
    expect(selects.map((s) => s.length)).toEqual([25, 25, 9]);
    expect(selects.flat()).not.toContain("x0");
  });
});
