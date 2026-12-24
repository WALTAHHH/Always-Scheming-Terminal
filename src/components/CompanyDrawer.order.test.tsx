/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DrawerContent } from "./CompanyDrawer";
import type { EntityData } from "@/lib/entity-client";

vi.mock("@/lib/supabase", () => ({
  createAuthBrowserClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
}));

const company = (over: Partial<EntityData> = {}): EntityData => ({
  id: "e1", canonical_name: "Roblox", entity_type: "company", ticker: "RBLX", exchange: "NYSE", is_public: true,
  description: "Platform", ir_url: null, sec_url: null, segment: null, market_cap_b: null, entity_aliases: [], ...over,
});
const story = (n: number) => ({ id: `s${n}`, title: `Story ${n}`, url: `https://e.com/${n}`, published_at: "2026-12-20T00:00:00Z", source: "Source", reports: 1 });
const signal = { id: "g1", signal_type: "regulatory", summary: "Regulator sues", reasoning: null, url: "https://e.com/g", published_at: "2026-12-22T00:00:00Z", report_count: 2 };
const quote = { ticker: "RBLX", price: 90, change: -5, changePercent: -5.3, marketCap: 1e9, previousClose: 95, fiftyTwoWeekHigh: 100, fiftyTwoWeekLow: 40, currency: "USD", exchange: "NYSE" };
const history = [{ date: "2026-11-23", close: 60 }, { date: "2026-12-10", close: 95 }, { date: "2026-12-22", close: 90 }];

let news: () => Response;
beforeEach(() => {
  news = () => Response.json({ signals: [signal], stories: [1, 2, 3, 4, 5, 6, 7].map(story) });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/company-news")) return news();
    if (url.startsWith("/api/stock")) return Response.json({ quote, history, fx: null });
    return Response.json({ comparison: null });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = (c: EntityData | null, resolving = false) =>
  render(<DrawerContent companyName="Roblox" companyData={c} resolving={resolving} onClose={() => {}} />);

describe("company drawer order", () => {
  it("reads price, signals, coverage, chart, then the letter changes", async () => {
    open(company());
    await screen.findByText("Regulator sues");
    const ids = [...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid"));
    const order = ["drawer-price", "drawer-signals", "drawer-coverage", "drawer-chart-section", "drawer-earnings-changes"];
    expect(ids.filter((id) => order.includes(id!))).toEqual(order);
  });

  it("shows five headlines, then the rest on request", async () => {
    open(company());
    await screen.findByText("Story 5");
    expect(screen.queryByText("Story 6")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    screen.getByText("Story 7");
  });

  it("hides the signals block when there are none", async () => {
    news = () => Response.json({ signals: [], stories: [] });
    open(company());
    await screen.findByText("No stories about this company yet.");
    expect(screen.queryByTestId("drawer-signals")).toBeNull();
  });

  it("says when coverage failed, and loads it again on request", async () => {
    news = () => Response.json({}, { status: 503 });
    open(company());
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(/No stories/)).toBeNull();
    news = () => Response.json({ signals: [], stories: [story(1)] });
    fireEvent.click(again);
    await screen.findByText("Story 1");
  });
});

describe("company drawer chart", () => {
  it("shows the return over the range, not the day's change", async () => {
    open(company());
    // Down 5.3% on the day, up 50% over the month.
    await waitFor(() => expect(screen.getByTestId("drawer-range-return").textContent).toBe("+50.0%"));
    expect(screen.getByTestId("drawer-range-return").className).toContain("text-ast-mint");
    screen.getByText("Nov 23");
    screen.getByText("High $95.00");
  });
});

describe("company drawer while looking a company up", () => {
  it("does not call it unknown or private until the answer is in", () => {
    open(null, true);
    screen.getByText("Loading Roblox...");
    expect(document.body.textContent).not.toMatch(/Private|no page/);
    cleanup();
    open(null);
    screen.getByText(/AST has no page for/);
  });
});
