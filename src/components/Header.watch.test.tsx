// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ isAdmin: false }));
vi.mock("./useAccount", () => ({
  useAccount: () => ({ email: "x@example.com", displayName: null, isAdmin: account.isAdmin, sessionChecked: true, initials: "X", signOut: vi.fn() }),
}));
vi.mock("./TickerBar", () => ({ TickerBar: () => null }));
vi.mock("./AccountMenu", () => ({ AccountMenu: () => null }));

import { Header } from "./Header";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the bell's link to company watch", () => {
  it.each([[true, 1], [false, 0]])("admin %s: %i link", async (isAdmin, links) => {
    account.isAdmin = isAdmin;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ unread: 0, alerts: [] })));
    render(<Header />);
    fireEvent.click(screen.getByLabelText("Alerts"));
    await waitFor(() => expect(screen.getByText("No unread alerts.")).toBeTruthy());
    const found = screen.queryAllByText(/Company watch/);
    expect(found).toHaveLength(links);
    if (links) expect(found[0].getAttribute("href")).toBe("/watch");
  });
});

describe("an alert in the bell", () => {
  it.each([
    [{ source: "segment", segment: "Major Asian Publishers" }, "Roblox (RBLX) · in Major Asian Publishers, a segment you follow ↗"],
    [{ source: "segment", segment: null }, "Roblox (RBLX) · in a segment you follow ↗"],
    [{ source: "watchlist", segment: null }, "Roblox (RBLX) · a company you follow ↗"],
  ])("says why it was sent: %o", async (why, line) => {
    const alert = { id: "a", signal: { summary: "Brands leave" }, entity: { canonical_name: "Roblox", ticker: "RBLX" }, ...why };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ unread: 1, alerts: [alert] })));
    render(<Header />);
    fireEvent.click(screen.getByLabelText(/^Alerts/));
    await waitFor(() => expect(screen.getByText("Brands leave")).toBeTruthy());
    expect(screen.getByText(line)).toBeTruthy();
  });
});
