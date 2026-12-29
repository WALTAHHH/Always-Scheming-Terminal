import { describe, expect, it } from "vitest";
import { cleanStoryUrl, isFrontPage, isHandSource, matchSource, readDate, readPage, storyUrlKey } from "./story-link";

const NOW = Date.parse("2026-12-29T04:00:00Z");
const URL1 = "https://www.example.com/news/big-deal";
const page = (head: string, url = URL1) => readPage(`<html><head>${head}</head><body>text</body></html>`, url, NOW);

describe("links", () => {
  it("drops tracking and the fragment, keeps what names the page", () => {
    expect(cleanStoryUrl(" https://www.example.com/a?utm_source=x&id=7&fbclid=1#top ")).toBe("https://www.example.com/a?id=7");
    expect(cleanStoryUrl("example.com/a")).toBe("https://example.com/a");
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "hello", "", "http://localhost/a", "https://user:pw@example.com/a"])(
    "refuses %s",
    (raw) => expect(cleanStoryUrl(raw)).toBeNull()
  );

  it("treats spellings of one link as equal, and two videos as different", () => {
    const key = storyUrlKey("https://www.example.com/a/?b=2&a=1");
    for (const same of ["http://example.com/a?a=1&b=2", "https://EXAMPLE.com/a/?a=1&b=2&utm_campaign=z#x"]) {
      expect(storyUrlKey(same)).toBe(key);
    }
    expect(storyUrlKey("https://youtube.com/watch?v=1")).not.toBe(storyUrlKey("https://youtube.com/watch?v=2"));
  });

  it("knows a front page", () => {
    expect(isFrontPage("https://example.com/")).toBe(true);
    expect(isFrontPage("https://example.com/?p=12")).toBe(false);
  });
});

describe("readPage", () => {
  it("reads title, summary, date, site and address from meta tags in any attribute order", () => {
    expect(
      page(`<title>x</title>
        <meta content="Sony &amp; Kadokawa agree a deal | Example News" property="og:title">
        <meta property='og:site_name' content='Example News'/>
        <meta property="og:description" content="It's > done">
        <meta property="article:published_time" content="2026-12-28T10:00:00+02:00">
        <link href="/news/big-deal?utm_source=c" rel="canonical">`)
    ).toEqual({
      title: "Sony & Kadokawa agree a deal",
      body: "It's > done",
      publishedAt: "2026-12-28T08:00:00.000Z",
      siteName: "Example News",
      author: null,
      canonicalUrl: "https://www.example.com/news/big-deal",
    });
  });

  it("falls back to JSON-LD, also inside @graph, and past a broken block", () => {
    const seen = page(`<script type="application/ld+json">{broken</script>
      <script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":["NewsArticle"],"headline":"H","description":"D","datePublished":"2026-12-01","author":[{"name":"Ann"}]}]}</script>`);
    expect(seen).toMatchObject({ title: "H", body: "D", publishedAt: "2026-12-01T00:00:00.000Z", author: "Ann" });
  });

  it("takes the date from the link when the page has none", () => {
    expect(page("<title>T</title>", "https://e.com/2026/12/05/x").publishedAt).toBe("2026-12-05T00:00:00.000Z");
    expect(page("<title>T</title>").publishedAt).toBeNull();
  });

  it.each(["Just a moment...", "Access Denied", "Log in", "404 Not Found"])("does not take %s for a story", (t) => {
    expect(page(`<title>${t}</title><meta name="description" content="d">`)).toMatchObject({ title: null, body: null });
  });

  it("ignores a canonical address on another site or a front page", () => {
    expect(page('<link rel="canonical" href="https://other.com/a">').canonicalUrl).toBeNull();
    expect(page('<link rel="canonical" href="https://example.com/">').canonicalUrl).toBeNull();
  });

  it("does not trust a date far ahead", () => {
    expect(readDate("2027-03-01", NOW)).toBeNull();
    expect(readDate("nonsense", NOW)).toBeNull();
    // A clock or time zone a few hours ahead counts as now.
    expect(readDate("2026-12-29T09:00:00Z", NOW)).toBe("2026-12-29T04:00:00.000Z");
  });
});

describe("matchSource", () => {
  const source = (id: string, url: string, over = {}) => ({ id, name: id, url, feed_url: `${url}/feed`, source_type: "news", active: true, ...over });

  it("finds the site's source, and the one whose path the link is under", () => {
    const all = [source("site", "https://www.example.com"), source("games", "https://example.com/games")];
    expect(matchSource("https://example.com/news/a", all)?.id).toBe("site");
    expect(matchSource("https://example.com/games/a", all)?.id).toBe("games");
    expect(matchSource("https://other.com/a", all)).toBeNull();
  });

  it("skips a source that is off, because its stories are hidden", () => {
    expect(matchSource("https://example.com/a", [source("off", "https://example.com", { active: false })])).toBeNull();
  });

  it("does not credit a shared site's story to one channel on it", () => {
    const all = [source("channel", "https://youtube.com/@one")];
    expect(matchSource("https://youtube.com/watch?v=1", all)).toBeNull();
    expect(matchSource("https://youtube.com/@one/x", all)?.id).toBe("channel");
  });

  it("reuses the source made for an earlier link", () => {
    const hand = source("hand", "https://example.com", { feed_url: "manual:example.com" });
    expect(isHandSource(hand.feed_url)).toBe(true);
    expect(matchSource("https://www.example.com/b", [hand])?.id).toBe("hand");
  });
});
