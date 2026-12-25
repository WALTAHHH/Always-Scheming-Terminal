import { describe, expect, it } from "vitest";
import type { WatchChange, WatchedCompany, WatchReport } from "./company-watch";
import { morningWindow, renderWatchEmail, seriousNews } from "./watch-email";

const at = (iso: string) => Date.parse(iso);
const WINDOW = { from: at("2026-12-23T13:00:00Z"), to: at("2026-12-24T13:00:00Z") };
const change = (id: string, over: Partial<WatchChange> = {}): WatchChange => ({
  id, kind: "regulatory", title: `Event ${id}.`, why: null, url: `https://e.com/${id}`, source: "Src", date: "2026-12-23T10:00:00Z",
  reports: 1, via: null, seriousSince: "2026-12-24T08:20:00Z", ...over,
});
const company = (name: string, changes: WatchChange[]): WatchedCompany => ({ id: name, name, ticker: null, changes, stories: [] });
const report = (changed: WatchedCompany[], quiet: WatchedCompany[] = []): WatchReport => ({
  since: "", until: "", lastChecked: null, stale: false, sources: { total: 1, failing: 0 }, changed, quiet,
});
const render = (r: WatchReport) => renderWatchEmail(seriousNews(r, WINDOW), r, "https://ast.test");

describe("morningWindow", () => {
  it("has fixed edges, so a late run covers the same day and the next one follows on", () => {
    expect(morningWindow(at("2026-12-24T13:00:00Z"))).toEqual(WINDOW);
    expect(morningWindow(at("2026-12-24T13:59:59Z"))).toEqual(WINDOW);
    expect(morningWindow(at("2026-12-25T13:30:00Z")).from).toBe(WINDOW.to);
  });
});

describe("seriousNews", () => {
  it("keeps serious events first held inside the window", () => {
    const r = report([company("Roblox", [
      change("new"), change("mild", { seriousSince: null }), change("told", { seriousSince: "2026-12-23T12:59:59Z" }),
      change("first", { seriousSince: "2026-12-23T13:00:00Z" }), change("next", { seriousSince: "2026-12-24T13:00:00Z" }),
    ])]);
    expect(seriousNews(r, WINDOW).map((n) => n.change.id)).toEqual(["new", "first"]);
  });

  it("lists an event about two followed companies once", () => {
    const news = seriousNews(report([company("Sony", [change("deal")]), company("Bungie", [change("deal")])]), WINDOW);
    expect(news).toHaveLength(1);
    expect(news[0].companies).toEqual(["Sony", "Bungie"]);
  });
});

describe("renderWatchEmail", () => {
  it("leads with the first event and adds the rest, and earlier news of the same company", () => {
    const { subject, html, text } = render(report(
      [
        company("Roblox", [change("a", { title: "The FTC sues over child safety.", why: "Fines could follow.", reports: 2 }), change("old", { seriousSince: null })]),
        company("Unity", [change("b", { via: "Weta" }), change("other", { seriousSince: null })]),
      ],
      [company("Sega", [])],
    ));
    expect(subject).toBe("Roblox: The FTC sues over child safety (+1 more)");
    for (const part of [html, text]) {
      expect(part).toContain("Fines could follow.");
      expect(part).toContain("Roblox · Src · 2 reports · Dec 23");
      expect(part).toContain("Unity (owns Weta)");
      expect(part).toMatch(/Also new[\s\S]*Event b[\s\S]*Also on Roblox this week[\s\S]*Event old/);
      expect(part).not.toContain("Event other");
      expect(part).toContain("https://ast.test/watch");
      expect(part).toContain("You follow 3 companies. This email is a trial, sent only to you.");
    }
  });

  it("does not repeat a company the headline already names", () => {
    expect(render(report([company("Roblox", [change("a", { title: "Roblox buys two studios." })])])).subject).toBe("Roblox buys two studios");
  });

  it("escapes what came from the web and drops links that are not web addresses", () => {
    const { html, text } = render(report([company("A&B", [change("a", { title: "<script>x</script>", why: "<img src=x>", url: "javascript:alert(1)" })])]));
    expect(html).not.toMatch(/<script|<img|javascript:/);
    expect(html).toContain("A&amp;B");
    expect(text).not.toContain("javascript:");
  });
});
