/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CompanyDrawerPortal, DrawerContent, markerPopupStyle, openCompanyDrawer } from "./CompanyDrawer";
import { resetStockClient } from "@/lib/stock-client";
import { earningsComparisonFor } from "@/lib/earnings-written";
import type { EntityData } from "@/lib/entity-client";

vi.mock("@/components/useAccount", () => ({ useAccount: () => ({ isAdmin: false }) }));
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
let fund: () => Response | Promise<Response>;
let stock: () => Response | Promise<Response>;
beforeEach(() => {
  resetStockClient();
  fund = () => Response.json({ quote: { ...quote, ticker: "ESPO", changePercent: 0.4 }, history: [{ date: "2026-11-23", close: 100 }, { date: "2026-12-22", close: 102 }] });
  stock = () => Response.json({ quote, history, fx: null });
  news = () => Response.json({ signals: [signal], stories: [1, 2, 3, 4, 5, 6, 7].map(story) });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/company-news")) return news();
    if (url.startsWith("/api/stock/ESPO")) return fund();
    if (url.startsWith("/api/stock")) return stock();
    return Response.json({ comparison: earningsComparisonFor("RBLX"), locked: null });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = (c: EntityData | null, resolving = false) =>
  render(<DrawerContent companyName="Roblox" companyData={c} resolving={resolving} onClose={() => {}} />);

/** Point at the first day on the chart ($60.00). */
function hoverStart() {
  const chart = document.querySelector('[data-testid="drawer-chart-box"] svg[viewBox]')!;
  chart.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
  fireEvent.mouseMove(chart, { clientX: 1 });
}

describe("company drawer order", () => {
  it("reads price, chart, signals, coverage, then the letter changes", async () => {
    open(company());
    await screen.findByText("Regulator sues");
    await screen.findByTestId("drawer-earnings-changes");
    const ids = [...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid"));
    const order = ["drawer-price", "drawer-chart-section", "drawer-signals", "drawer-coverage", "drawer-earnings-changes"];
    expect(ids.filter((id) => order.includes(id!))).toEqual(order);
  });

  it("shows five headlines, then the rest on request", async () => {
    open(company());
    await screen.findByText("Story 5");
    expect(screen.queryByText("Story 6")).toBeNull();
    screen.getByRole("button", { name: "Show 2 more" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    screen.getByText("Story 7");
    expect(document.activeElement?.textContent).toContain("Story 6");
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
    again.focus();
    fireEvent.click(again);
    await screen.findByText("Story 1");
    expect(document.activeElement?.textContent).toContain("Story 1");
  });

  it("leaves focus alone when the reader moved on during the retry", async () => {
    news = () => Response.json({}, { status: 503 });
    open(company());
    const again = await screen.findByRole("button", { name: "Try again" });
    const range = await screen.findByRole("button", { name: "3M" });
    await waitFor(() => expect((range as HTMLButtonElement).disabled).toBe(false));
    news = () => Response.json({ signals: [], stories: [story(1)] });
    range.focus();
    fireEvent.click(again);
    await screen.findByText("Story 1");
    expect(document.activeElement).toBe(range);
  });

  it("asks a signed-out reader to sign in", async () => {
    news = () => Response.json({ error: "Unauthorized" }, { status: 401 });
    open(company());
    await screen.findByText(/Sign in to see/);
  });
});

describe("company drawer layout", () => {
  const second = { ...signal, id: "g2", summary: "Second signal", url: "https://e.com/g2" };
  const stories = (n: number) => Array.from({ length: n }, (_, i) => story(i + 1));
  const beside = () => screen.getByTestId("drawer-chart-section").className.includes("lg:row-span-2");
  const list = () => screen.getByTestId("drawer-coverage").querySelector("ul")!;

  it("runs the headlines across the full width when two signals fill the space beside the chart", async () => {
    news = () => Response.json({ signals: [signal, second], stories: stories(8) });
    open(company());
    await screen.findByText("Story 6");
    expect(beside()).toBe(false);
    expect(list().className).toContain("lg:grid-cols-2");
    // Six on wide screens, five on phones, and each count is right.
    expect(screen.getByText("Story 6").closest("li")!.className).toBe("hidden lg:block");
    const coverage = within(screen.getByTestId("drawer-coverage"));
    expect(coverage.getByText("Show 3 more").className).toBe("lg:hidden");
    expect(coverage.getByText("Show 2 more").className).toBe("hidden lg:inline");
    fireEvent.click(coverage.getByText("Show 2 more"));
    expect(screen.getByText("Story 6").closest("li")!.className).toBe("");
    screen.getByText("Story 8");
  });

  it("offers the sixth headline on phones only when there are just six", async () => {
    news = () => Response.json({ signals: [signal, second], stories: stories(6) });
    open(company());
    expect((await screen.findByRole("button", { name: "Show 1 more" })).className).toContain("lg:hidden");
  });

  it("keeps the headlines beside the chart with one signal, or with none to run across", async () => {
    open(company());
    await screen.findByText("Story 5");
    expect(beside()).toBe(true);
    cleanup();
    news = () => Response.json({ signals: [signal, second], stories: [] });
    open(company());
    await screen.findByText("No other stories about this company.");
    expect(beside()).toBe(true);
  });

  it("uses the full width for a company with no chart", async () => {
    open(company({ ticker: null, is_public: false }));
    await screen.findByText("Story 5");
    expect(list().className).toContain("lg:grid-cols-2");
    expect(screen.queryByTestId("drawer-game-stocks")).toBeNull();
  });
});

describe("game stocks line", () => {
  const line = () => screen.queryByTestId("drawer-game-stocks")?.textContent;

  it("shows how the fund did over the chart's range", async () => {
    open(company());
    await waitFor(() => expect(line()).toBe("Game stocks overall (ESPO fund)+2.0%"));
    fireEvent.click(screen.getByRole("button", { name: "1D" }));
    await waitFor(() => expect(line()).toBe("Game stocks overall (ESPO fund)+0.4%"));
  });

  it("never shows the last range's figure under a new range", async () => {
    open(company());
    await waitFor(() => expect(line()).toContain("+2.0%"));
    fund = () => new Promise<Response>(() => {});
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    await screen.findByText("Price, 3 months");
    await screen.findByText("High $95.00");
    expect(line()).toBeUndefined();
  });

  it("asks for the fund again when a failed range is picked again", async () => {
    const good = { stock, fund };
    stock = fund = () => Response.json({ error: "busy" }, { status: 503 });
    open(company());
    await screen.findByText(/Price history didn't load/);
    ({ stock, fund } = good);
    fireEvent.click(screen.getByRole("button", { name: "1M" }));
    await waitFor(() => expect(line()).toContain("+2.0%"));
  });

  it("is left out when the fund doesn't load, and the chart still shows", async () => {
    fund = () => Response.json({ error: "busy" }, { status: 503 });
    open(company());
    await screen.findByText("High $95.00");
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/stock/ESPO?range=1mo", expect.anything()));
    expect(line()).toBeUndefined();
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

  it("never shows one range's figures under another range's name", async () => {
    open(company());
    await screen.findByText("High $95.00");
    stock = () => Response.json({ quote: null, history: [], error: "busy" }, { status: 429 });
    fireEvent.click(screen.getByRole("button", { name: "1Y" }));
    await screen.findByText(/Price history didn't load/);
    expect(screen.queryByTestId("drawer-range-return")).toBeNull();
    expect(screen.queryByText("High $95.00")).toBeNull();
    // The price itself is still good.
    screen.getByText("$90.00");
    stock = () => Response.json({ quote, history, fx: null });
    fireEvent.click(screen.getByRole("button", { name: "1Y" }));
    await screen.findByText("High $95.00");
  });

  it("drops the hovered price when the range changes", async () => {
    open(company());
    await screen.findByText("High $95.00");
    hoverStart();
    await screen.findByText("$60.00");
    stock = () => Response.json({ quote: null, history: [] }, { status: 429 });
    fireEvent.click(screen.getByRole("button", { name: "1Y" }));
    await screen.findByText(/Price history didn't load/);
    screen.getByText("$90.00");
  });

  it("says a delisted symbol has no history, not that a retry might help", async () => {
    stock = () => Response.json({ quote: null, history: [], unavailable: true });
    open(company());
    await screen.findByText("No price history for this range.");
  });

  it("marks one story a day, and says what the dots are only when there are some", async () => {
    open(company());
    await screen.findByText("stories");
    expect(document.querySelectorAll("[data-news-marker]")).toHaveLength(1);
    cleanup();
    news = () => Response.json({ signals: [], stories: [{ ...story(1), published_at: "2026-09-01T00:00:00Z" }] });
    open(company());
    await screen.findByText("High $95.00");
    await screen.findByText("Story 1");
    expect(screen.queryByText("stories")).toBeNull();
  });
});

describe("story pop-up on the chart", () => {
  it("opens away from the nearer edge, so the top of the scroller can't cut it off", () => {
    const high = markerPopupStyle(98, 12);
    expect(high.top).toBe("calc(12% + 8px)");
    expect(high.bottom).toBeUndefined();
    const low = markerPopupStyle(3, 88);
    expect(low.bottom).toBe("calc(12% + 8px)");
    expect(low.top).toBeUndefined();
    expect(low.left).toBe("clamp(0px, calc(3% - 100px), calc(100% - 200px))");
  });

  it("is placed that way when a dot is pressed", async () => {
    open(company());
    await screen.findByText("stories");
    fireEvent.click(document.querySelector("[data-news-marker]")!);
    const popup = screen.getByTestId("news-marker-popup");
    expect(popup.style.width).toBe("200px");
    expect(popup.className).not.toContain("max-w");
    within(popup).getByRole("link");
  });
});

describe("switching company", () => {
  const other = company({ id: "e2", canonical_name: "Unity", ticker: "U" });
  const show = (c: EntityData) => <DrawerContent companyName={c.canonical_name} companyData={c} onClose={() => {}} />;

  it("drops the first company's late answers", async () => {
    const late: (() => void)[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const mine = url.includes("e1") || url.includes("RBLX");
      const body = url.startsWith("/api/company-news")
        ? { signals: [], stories: [{ ...story(1), title: mine ? "Roblox story" : "Unity story" }] }
        : url.startsWith("/api/stock") ? { quote: { ...quote, price: mine ? 90 : 51 }, history, fx: null } : { comparison: null };
      return new Promise((ok) => (mine ? late.push(() => ok(Response.json(body))) : ok(Response.json(body))));
    }));
    const view = render(show(company()));
    await waitFor(() => expect(late.length).toBeGreaterThanOrEqual(2));
    view.rerender(show(other));
    await screen.findByText("Unity story");
    await screen.findByText("$51.00");
    late.forEach((answer) => answer());
    await new Promise((r) => setTimeout(r, 20));
    screen.getByText("Unity story");
    screen.getByText("$51.00");
    expect(document.body.textContent).not.toMatch(/Roblox story|\$90\.00/);
  });

  it("does not keep the last company's price while the next one loads", async () => {
    const view = render(show(company()));
    await screen.findByText("High $95.00");
    hoverStart();
    await screen.findByText("$60.00");
    stock = () => new Promise<Response>(() => {});
    view.rerender(show(other));
    await waitFor(() => expect(screen.queryByText(/\$[69]0\.00/)).toBeNull());
    stock = () => Response.json({ quote: { ...quote, price: 51 }, history, fx: null });
    view.rerender(show({ ...other, id: "e3" }));
    await screen.findByText("$51.00");
  });

  it("ignores a slow lookup once another company is open", async () => {
    let slow = () => {};
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.includes("alias=Roblox")) return new Promise((ok) => { slow = () => ok(Response.json({ data: company() })); });
      if (url.includes("alias=Unity")) return Promise.resolve(Response.json({ data: other }));
      return base(url);
    }));
    render(<CompanyDrawerPortal />);
    act(() => openCompanyDrawer("Roblox"));
    act(() => openCompanyDrawer("Unity"));
    await screen.findByText("U · NYSE");
    await act(async () => slow());
    screen.getByText("U · NYSE");
  });
});

describe("company drawer while looking a company up", () => {
  it("does not call it unknown or private until the answer is in", () => {
    open(null, true);
    screen.getByText("Loading Roblox...");
    expect(document.body.textContent).not.toMatch(/Private|Couldn/);
    cleanup();
    open(null);
    screen.getByText(/Couldn't load a page for/);
  });
});
