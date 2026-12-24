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
