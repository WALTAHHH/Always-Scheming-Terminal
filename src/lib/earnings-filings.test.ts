import { describe, expect, it, vi } from "vitest";
import { documentUrl, filingText, latestReport, listFilings, parseFilings, periodFor, reportBefore, secClient } from "./earnings-filings";
import { FILING_COMPANIES } from "./filing-companies";

const base = "https://www.sec.gov/Archives/edgar/data/1";
const entry = (date: string, id: string, items = "items 2.02 and 9.01") =>
  `<entry><content><filing-date>${date}</filing-date><filing-href>${base}/${id}-index.htm</filing-href><items-desc>${items}</items-desc></content></entry>`;
const index = (id: string, type = "EX-99.1") =>
  `<table><tr><th>Seq</th></tr><tr><td>1</td><td>8-K</td><td><a href="/ix?doc=/Archives/edgar/data/1/main.htm">m</a></td><td>8-K</td></tr>
   <tr class="evenRow"><td>2</td><td>EX-99.1</td><td><a href="/Archives/edgar/data/1/${id}.htm">x</a></td><td>${type}</td></tr></table>`;
const report = (words = "Reports Third Quarter Results") => `<html><body><p>${words}</p>${"<p>Revenue rose again.</p>".repeat(900)}</body></html>`;
const pages = (map: Record<string, string>) =>
  vi.fn(async (url: string) => {
    if (url.includes("browse-edgar")) return map.feed;
    const page = map[url.slice(base.length + 1)];
    if (page === undefined) throw new Error(`Unexpected ${url}`);
    return page;
  });
const us = FILING_COMPANIES.find((c) => c.ticker === "U")!;
const foreign = FILING_COMPANIES.find((c) => c.ticker === "NTES")!;

describe("periodFor", () => {
  // Filing dates and quarters of real reports.
  it.each([
    ["2026-11-05", 12, "Q3 2026"],
    ["2026-02-11", 12, "Q4 2025"],
    ["2026-03-02", 12, "Q4 2025"],
    ["2026-05-21", 12, "Q1 2026"],
    ["2026-11-09", 3, "Q2 FY2027"],
    ["2026-08-07", 3, "Q1 FY2027"],
    ["2026-05-21", 3, "Q4 FY2026"],
    ["2026-02-03", 3, "Q3 FY2026"],
  ])("%s with a year ending in month %i is %s", (date, yearEnd, period) => {
    expect(periodFor(date, yearEnd)).toBe(period);
  });

  it("names the year the way the company does", () => {
    // Sony's year to March 2027 is its FY2026.
    expect(periodFor("2026-11-05", 3, true)).toBe("Q2 FY2026");
    expect(periodFor("2026-05-08", 3, true)).toBe("Q4 FY2025");
  });
});

describe("filingText", () => {
  it("keeps rows on a line, decodes entities and drops markup, scripts and invisible characters", () => {
    const html = `<DOCUMENT><TYPE>EX-99.1<HTML><HEAD><TITLE>skip</TITLE></HEAD><BODY><p>AT&amp;T&#8217;s\nsales&nbsp;grew</p><script>if (a<b) x()</script>
      <!-- note --><table><tr><td>Revenue</td><td>$</td><td>596.6</td></tr></table><div>\u200bLast&#x2014;line</div></BODY></HTML>`;
    expect(filingText(html)).toBe("AT&T’s sales grew\nRevenue $ 596.6\nLast—line");
  });
});

describe("reading the SEC's pages", () => {
  it("lists filings newest first and ignores links elsewhere", () => {
    const xml = entry("2026-08-06", "a") + entry("2026-11-05", "b") + entry("2026-11-06", "c").replace(base, "https://evil.example");
    expect(parseFilings(xml).map((f) => f.date)).toEqual(["2026-11-05", "2026-08-06"]);
  });

  it("finds exhibit 99.1 by its type, not its description", () => {
    expect(documentUrl(index("r"))).toBe(`${base}/r.htm`);
    expect(documentUrl(index("r", "EX-99.2"))).toBeNull();
  });

  it("reads Sony's results presentation from the filing itself, past its other filings that day", async () => {
    const sony = FILING_COMPANIES.find((c) => c.ticker === "SONY")!;
    const main = (id: string) => index(id, "6-K").replace(/<tr><td>1<.*?<\/tr>/, "");
    const cover = `<html><p>${"FORM 6-K cover page. ".repeat(60)}</p>`;
    const body = "<p>Sales rose this quarter.</p>".repeat(900);
    const feed = entry("2026-11-05", "s2", "") + entry("2026-11-05", "p2", "") + entry("2026-07-31", "p1", "");
    const sec = pages({
      feed,
      "s2-index.htm": main("s2"), "s2.htm": `${cover}<p>Consolidated Financial Summary for the Second Quarter</p>${body}<p>See the presentation material for the earnings announcement.</p>`,
      "p2-index.htm": main("p2"), "p2.htm": `${cover}<p>Results (the presentation material for the earnings announcement)</p>${body}`,
      "p1-index.htm": main("p1"), "p1.htm": `${cover}<p>Results (the presentation material for the earnings announcement)</p>${body}`,
    });
    const filings = await listFilings(sony, sec);
    const later = await latestReport(sony, filings, "", sec);
    expect(later).toMatchObject({ period: "Q2 FY2026", url: `${base}/p2.htm` });
    expect(await reportBefore(sony, filings, later!, sec)).toMatchObject({ period: "Q1 FY2026", date: "2026-07-31" });
  });

  it("accepts a shorter report only from a company known for them", async () => {
    const short = `<html><p>Results for the third quarter</p>${"<p>Bookings rose again.</p>".repeat(520)}</html>`;
    const sec = pages({ feed: entry("2026-11-19", "g"), "g-index.htm": index("g"), "g.htm": short });
    const gdev = FILING_COMPANIES.find((c) => c.ticker === "GDEV")!;
    const read = async (company: typeof gdev) => latestReport(company, await listFilings(company, sec), "", sec);
    expect(await read(gdev)).toMatchObject({ period: "Q3 2026" });
    expect(await read(foreign)).toBeNull();
  });

  it("keeps only US filings marked as results", async () => {
    const feed = entry("2026-11-05", "a") + entry("2026-11-20", "b", "items 5.02 and 9.01");
    expect((await listFilings(us, pages({ feed }))).map((f) => f.date)).toEqual(["2026-11-05"]);
    expect(await listFilings(foreign, pages({ feed }))).toHaveLength(2);
    await expect(listFilings(us, pages({ feed: "<feed/>" }))).rejects.toThrow("no filings");
  });

  it("skips notices, then finds the report of the quarter before", async () => {
    const feed = entry("2026-12-05", "n3") + entry("2026-12-04", "n1") + entry("2026-11-19", "r2") + entry("2026-08-28", "n2") + entry("2026-08-20", "r1") + entry("2026-05-21", "r0");
    const sec = pages({
      feed,
      "n3-index.htm": index("n3"), "n3.htm": report("A long circular on the annual meeting"),
      "n1-index.htm": index("n1"), "n1.htm": "<html><p>Return for the quarter</p></html>",
      "r2-index.htm": index("r2"), "r2.htm": report(),
      "n2-index.htm": "<table></table>",
      "r1-index.htm": index("r1"), "r1.htm": report("Second Quarter Results"),
    });
    const filings = await listFilings(foreign, sec);
    const later = await latestReport(foreign, filings, "", sec);
    expect(later).toMatchObject({ period: "Q3 2026", date: "2026-11-19", url: `${base}/r2.htm` });
    expect(await reportBefore(foreign, filings, later!, sec)).toMatchObject({ period: "Q2 2026", date: "2026-08-20" });
    expect(await latestReport(foreign, filings, "2026-12-20", sec)).toBeNull();
  });

  it("does not compare across a missing quarter", async () => {
    const sec = pages({ feed: entry("2026-11-05", "r2") + entry("2026-05-07", "r0"), "r2-index.htm": index("r2"), "r2.htm": report() });
    const filings = await listFilings(us, sec);
    const later = await latestReport(us, filings, "", sec);
    expect(await reportBefore(us, filings, later!, sec)).toBeNull();
  });
});

describe("secClient", () => {
  it("names itself, retries once and then gives up", async () => {
    const ok = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 })).mockResolvedValueOnce(new Response("page"));
    expect(await secClient(ok as typeof fetch, 0)("https://www.sec.gov/x")).toBe("page");
    expect(ok.mock.calls[0][1].headers["User-Agent"]).toContain("@always-scheming.fyi");
    const down = vi.fn(async () => new Response("", { status: 403 }));
    await expect(secClient(down as typeof fetch, 0)("https://www.sec.gov/x")).rejects.toThrow("SEC 403");
    expect(down).toHaveBeenCalledTimes(2);
    const broken = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(secClient(broken as typeof fetch, 0)("https://www.sec.gov/x")).rejects.toThrow("SEC did not answer");
  });
});
