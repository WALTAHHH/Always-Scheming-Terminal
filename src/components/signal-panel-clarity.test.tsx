// @vitest-environment jsdom

// UX audit proposal 6: a clearer signals panel. Relevance reads as 0–100,
// Deals is a chip instead of a second list, and feed rows lead with companies.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { SignalPanel, relevancePercent } from "./SignalPanel";
import { orderedTagChips } from "./FeedRow";
import { SIGNAL_MIN_SCORE } from "@/lib/signal-scoring";

const signals = [
  { id: "s1", signal_type: "earnings", summary: "Take-Two lifts guidance", investment_relevance_score: 0.734, companies: ["Take-Two"], title: "", url: "https://example.com/1", published_at: null, created_at: null },
  { id: "s2", signal_type: "layoffs", summary: "Studio cuts staff", investment_relevance_score: 0.6, companies: [], title: "", url: "https://example.com/2", published_at: null, created_at: null },
  { id: "s3", signal_type: "acquisition", summary: "Krafton buys studio", investment_relevance_score: 0.9, companies: ["Krafton"], title: "", url: "https://example.com/3", published_at: null, created_at: null },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/v1/signals")) return new Response(JSON.stringify({ signals }));
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("relevancePercent", () => {
  it("shows the 0–1 score as a whole number out of 100", () => {
    expect(relevancePercent(0.734)).toBe(73);
    expect(relevancePercent(1)).toBe(100);
    expect(relevancePercent(1.4)).toBe(100);
    expect(relevancePercent(-0.2)).toBe(0);
  });
});

describe("SignalPanel", () => {
  it("labels relevance in words and has no second Deals list", async () => {
    render(<SignalPanel items={[]} />);
    const scores = await screen.findAllByTestId("signal-relevance");
    expect(scores.map((s) => s.textContent)).toContain("Relevance 73");
    expect(screen.queryByText(/DEALS ·/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Analysis" })).toBeNull();
    expect(screen.queryByRole("button", { name: "News" })).toBeNull();
  });

  it("narrows to acquisitions, fundraising and earnings with the Deals chip", async () => {
    render(<SignalPanel items={[]} />);
    await screen.findByText("Studio cuts staff");
    fireEvent.click(screen.getByRole("button", { name: "Deals" }));
    expect(screen.queryByText("Studio cuts staff")).toBeNull();
    expect(screen.getByText("Take-Two lifts guidance")).toBeTruthy();
    expect(screen.getByText("Krafton buys studio")).toBeTruthy();
    expect(screen.getByText(/SIGNALS · 2/)).toBeTruthy();
  });

  it("opens on Deals from a deep link", async () => {
    render(<SignalPanel items={[]} initialFilter="deals" />);
    await screen.findByText("Krafton buys studio");
    expect(screen.queryByText("Studio cuts staff")).toBeNull();
  });
});

describe("feed row tags", () => {
  it("put companies first, whatever order the tags were stored in", () => {
    const chips = orderedTagChips({
      category: ["earnings"],
      platform: ["mobile"],
      theme: ["live-services"],
      company: ["Roblox"],
    });
    expect(chips.map((c) => c.value)).toEqual(["Roblox", "earnings", "mobile", "live-services"]);
  });
});

describe("signals briefing", () => {
  it("puts the most relevant signal first and shows the top three as cards", async () => {
    render(<SignalPanel items={[]} />);
    await screen.findByText("Krafton buys studio");
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Krafton buys studio", "Take-Two lifts guidance", "Studio cuts staff"]);
  });

  it("shows the extractor's reasoning and the report count on a card", async () => {
    const withWhy = [
      { ...signals[2], reasoning: "Largest deal of the quarter.", report_count: 3 },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).startsWith("/api/v1/signals")
          ? new Response(JSON.stringify({ signals: withWhy }))
          : new Response("{}", { status: 404 })
      )
    );
    render(<SignalPanel items={[]} />);
    expect(await screen.findByText("Largest deal of the quarter.")).toBeTruthy();
    expect(screen.getByText("3 reports")).toBeTruthy();
  });

  it("offers This week when Today has nothing (undated signals sit in the week view)", async () => {
    render(<SignalPanel items={[]} />);
    await screen.findByText("Krafton buys studio");
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByText(/Nothing in the last 24 hours/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show this week" }));
    expect(screen.getByText("Krafton buys studio")).toBeTruthy();
  });

  it("opens a top card from a real link the keyboard can reach", async () => {
    render(<SignalPanel items={[]} />);
    const link = await screen.findByRole("link", { name: "Krafton buys studio" });
    expect(link.getAttribute("href")).toBe("https://example.com/3");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("lists signals older than the window under Older, and says so when the week is empty", async () => {
    const old = signals.map((x) => ({ ...x, published_at: "2020-01-01T00:00:00Z" }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).startsWith("/api/v1/signals")
          ? new Response(JSON.stringify({ signals: old }))
          : new Response("{}", { status: 404 })
      )
    );
    render(<SignalPanel items={[]} />);
    expect(await screen.findByText("Nothing this week.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Older than this week \(3\)/ }));
    expect(screen.getByText("Krafton buys studio")).toBeTruthy();
  });

  it("explains the ranking behind the 'ranked by impact' button", async () => {
    render(<SignalPanel items={[]} />);
    await screen.findByText("Krafton buys studio");
    expect(screen.queryByText("How signals are ranked")).toBeNull();
    const btn = screen.getByRole("button", { name: /ranked by impact/i });
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("How signals are ranked")).toBeTruthy();
    expect(screen.getByText(/halves every 36 hours/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`relevance of ${SIGNAL_MIN_SCORE * 100} or more out of\\s+100`))).toBeTruthy();
    expect(screen.getByText(/about importance, not age/)).toBeTruthy();
  });
});
