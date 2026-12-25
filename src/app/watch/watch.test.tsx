// @vitest-environment jsdom
import { NextResponse } from "next/server";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WatchReport } from "@/lib/company-watch";

const { requireAdmin, loadWatchReport, openCompanyDrawer } = vi.hoisted(() => ({
  requireAdmin: vi.fn(), loadWatchReport: vi.fn(), openCompanyDrawer: vi.fn(),
}));
vi.mock("@/lib/admin-auth", () => ({ requireAdmin }));
vi.mock("@/lib/company-watch", () => ({ loadWatchReport }));
vi.mock("@/lib/supabase", () => ({ createServerClient: () => "db" }));
vi.mock("@/components/Header", () => ({ Header: () => null }));
vi.mock("@/components/CompanyDrawer", () => ({ CompanyDrawerPortal: () => null, openCompanyDrawer }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));

import WatchPage from "./page";

const story = { id: "s", title: "A review", url: "https://e.com/s", source: "Src", published_at: "2026-12-22T10:00:00Z" };
const quiet = { id: "n", name: "Nintendo", ticker: null, changes: [], stories: [story] };
const changed = {
  id: "t", name: "Take-Two", ticker: "TTWO", stories: [],
  changes: [{ id: "c", kind: "shutdown", title: "A game closes", why: null, url: "https://e.com/c", source: "Src", date: "2026-12-21T10:00:00Z", reports: 4, via: "Zynga", seriousSince: null }],
};
const report = (over: Partial<WatchReport> = {}): WatchReport => ({
  since: "2026-12-17T06:00:00Z", until: "2026-12-24T06:00:00Z", lastChecked: "2026-12-24T05:00:00Z", stale: false,
  sources: { total: 53, failing: 0 }, changed: [], quiet: [], segments: [], ...over,
});
async function open(answer: WatchReport | Error, days?: string) {
  requireAdmin.mockResolvedValue({ userId: "me" });
  if (answer instanceof Error) loadWatchReport.mockRejectedValue(answer);
  else loadWatchReport.mockResolvedValue(answer);
  await show(days);
}
async function show(days?: string) {
  const page = await WatchPage({ searchParams: Promise.resolve({ days }) });
  await act(async () => { render(page); });
}

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("/watch", () => {
  it.each([401, 403])("is not found for a reader who gets %i, and reads nothing", async (status) => {
    requireAdmin.mockResolvedValue(NextResponse.json({}, { status }));
    await expect(WatchPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    expect(loadWatchReport).not.toHaveBeenCalled();
  });

  it("reads both periods of the signed-in admin's own list, and opens on the one in the address", async () => {
    await open(report());
    expect(loadWatchReport.mock.calls).toEqual([7, 30].map((days) => ["db", "me", days, expect.any(Number), { withSegments: true }]));
    expect(screen.getByText("You don’t follow any companies yet")).toBeTruthy();
    expect(screen.getByText("7 days").getAttribute("aria-pressed")).toBe("true");
    cleanup();
    await open(report(), "30");
    expect(screen.getByText("30 days").getAttribute("aria-pressed")).toBe("true");
  });

  it("switches period without another read", async () => {
    requireAdmin.mockResolvedValue({ userId: "me" });
    loadWatchReport.mockImplementation(async (_db, _user, days) => (days === 30 ? report({ changed: [changed] }) : report({ quiet: [quiet] })));
    await show();
    expect(screen.queryByText("A game closes")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText("30 days")); });
    expect(screen.getByText("A game closes")).toBeTruthy();
    expect(window.location.search).toBe("?days=30");
    await act(async () => { fireEvent.click(screen.getByText("7 days")); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing material for your 1 company");
    expect(window.location.search).toBe("");
    expect(loadWatchReport).toHaveBeenCalledTimes(2);
  });

  it("says it is still checking while a period loads, never that nothing happened", async () => {
    requireAdmin.mockResolvedValue({ userId: "me" });
    loadWatchReport.mockImplementation((_db, _user, days) => (days === 30 ? new Promise(() => {}) : Promise.resolve(report({ quiet: [quiet] }))));
    await show();
    await act(async () => { fireEvent.click(screen.getByText("30 days")); });
    expect(screen.getByRole("status").textContent).toContain("Reading the last 30 days");
    expect(screen.getByText("30 days").getAttribute("aria-pressed")).toBe("true");
    expect(document.body.textContent).not.toMatch(/nothing material/i);
  });

  it("shows what changed first, then the quiet companies with their stories", async () => {
    await open(report({ changed: [changed], quiet: [quiet] }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("1 of your 2 companies changed");
    expect(screen.getByText("A game closes").getAttribute("href")).toBe("https://e.com/c");
    expect(screen.getByText("SHUT DOWN")).toBeTruthy();
    expect(screen.getByText("4 reports")).toBeTruthy();
    expect(screen.getByText("Counted here because Take-Two owns Zynga.")).toBeTruthy();
    expect(screen.getByText("Nothing material")).toBeTruthy();
    expect(screen.getByText("1 story")).toBeTruthy();
    fireEvent.click(screen.getByText("Nintendo"));
    expect(openCompanyDrawer).toHaveBeenCalledWith("Nintendo");
  });

  it("never says nothing material when the news was not collected", async () => {
    await open(report({ quiet: [quiet], stale: true }));
    expect(screen.getByRole("alert").textContent).toContain("has not collected news since");
    expect(screen.getByText("Not checked")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/nothing material/i);
  });

  it("says so when the report fails to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open(new Error("down"));
    expect(screen.getByText("Company watch could not load")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/nothing material/i);
  });

  it("sends a missed story, and keeps the text when sending fails", async () => {
    await open(report({ quiet: [quiet] }));
    fireEvent.click(screen.getByText("Did we miss something?"));
    const box = screen.getByLabelText(/What did we miss/) as HTMLTextAreaElement;
    const send = vi.fn<(url: string, init: { body: FormData }) => Promise<Response>>(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", send);
    fireEvent.change(box, { target: { value: "FTC sues Roblox" } });
    fireEvent.submit(box.form!);
    await screen.findByText("That did not send. Please try again.");
    expect(box.value).toBe("FTC sues Roblox");
    send.mockResolvedValue(new Response(null, { status: 200 }));
    fireEvent.submit(box.form!);
    await waitFor(() => expect(screen.getByText("Sent. Thank you.")).toBeTruthy());
    expect(send.mock.calls[1][1].body.get("message")).toBe("FTC sues Roblox");
    expect(box.value).toBe("");
  });

  it("sends a test of the morning email and says what happened", async () => {
    const send = vi.fn(async () => Response.json({ sent: false, reason: "nothing" }));
    vi.stubGlobal("fetch", send);
    await open(report({ quiet: [quiet] }));
    fireEvent.click(screen.getByText("Send me a test of the morning email"));
    await screen.findByText(/None of your companies changed/);
    expect(send).toHaveBeenCalledWith("/api/admin/watch-email", { method: "POST" });
    send.mockResolvedValue(Response.json({ sent: true }));
    fireEvent.click(screen.getByText("Send me a test of the morning email"));
    await screen.findByText(/^Sent\./);
    send.mockResolvedValue(Response.json({ sent: false }, { status: 502 }));
    fireEvent.click(screen.getByText("Send me a test of the morning email"));
    await screen.findByText(/did not send/);
  });

  it("lists segment news apart from the followed companies, ten at a time", async () => {
    const event = (n: number) => ({
      change: { ...changed.changes[0], id: `e${n}`, title: `Event ${n}`, url: `https://e.com/${n}`, via: null }, companies: ["Roblox"], segment: "Big Platforms",
    });
    await open(report({ quiet: [quiet], segments: Array.from({ length: 12 }, (_, i) => event(i + 1)) }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing material for your 1 company");
    const section = screen.getByRole("region", { name: "In segments you follow" });
    expect(section.textContent).toContain("Big Platforms");
    expect(screen.getByText("Event 1").getAttribute("href")).toBe("https://e.com/1");
    expect(screen.getByText("Event 10").closest("details")).toBeNull();
    expect(screen.getByText("Event 11").closest("details")!.textContent).toContain("2 more");
    fireEvent.click(screen.getAllByText("Roblox")[0]);
    expect(openCompanyDrawer).toHaveBeenCalledWith("Roblox");
    cleanup();
    await open(report({ quiet: [quiet] }));
    expect(screen.queryByText("In segments you follow")).toBeNull();
  });
});
