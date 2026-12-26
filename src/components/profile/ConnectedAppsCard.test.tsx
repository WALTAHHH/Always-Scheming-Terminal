/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ConnectedAppsCard from "./ConnectedAppsCard";

const claude = { id: "c1", name: "Claude", created_at: "2026-12-20T12:00:00Z", last_used_at: null };

function serve(answer: { apps: unknown[]; can_connect: boolean }, status = 200) {
  const deleted: string[] = [];
  const fetched = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      deleted.push(url);
      answer = { ...answer, apps: [] };
      return new Response(JSON.stringify({ ok: true }));
    }
    return new Response(JSON.stringify(status === 200 ? { ...answer, server_url: "https://x.test/api/mcp" } : { error: "Could not load connected apps" }), { status });
  });
  vi.stubGlobal("fetch", fetched);
  return { deleted, fetched };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectedAppsCard", () => {
  it("shows the address and links to the steps for someone who may connect", async () => {
    serve({ apps: [], can_connect: true });
    render(<ConnectedAppsCard />);
    expect((await screen.findByRole("link", { name: "Show me the steps" })).getAttribute("href")).toBe("/developers#apps");
    expect(screen.getByText("https://x.test/api/mcp")).toBeTruthy();
  });

  it("shows nothing to someone who has no app and may not connect one", async () => {
    const { fetched } = serve({ apps: [], can_connect: false });
    const { container } = render(<ConnectedAppsCard />);
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("gives the address to add when nothing is connected yet", async () => {
    serve({ apps: [], can_connect: true });
    render(<ConnectedAppsCard />);
    expect(await screen.findByText("No connected apps.")).toBeTruthy();
    expect(screen.getByText("https://x.test/api/mcp")).toBeTruthy();
  });

  it("disconnects after a confirmation, and not without one", async () => {
    const { deleted } = serve({ apps: [claude], can_connect: true });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(<ConnectedAppsCard />);
    const button = await screen.findByRole("button", { name: /Disconnect Claude/ });
    fireEvent.click(button);
    expect(deleted).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    expect(await screen.findByText("No connected apps.")).toBeTruthy();
    expect(deleted).toEqual(["/api/user/connected-apps/c1"]);
  });

  it("says so when the app is connected more than once", async () => {
    serve({ apps: [claude, { ...claude, id: "c2" }], can_connect: true });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    render(<ConnectedAppsCard />);
    fireEvent.click((await screen.findAllByRole("button", { name: /Disconnect Claude/ }))[0]);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Only this connection ends"));
  });

  it("takes an ended app off the list even when loading again fails", async () => {
    let loads = 0;
    vi.stubGlobal("confirm", () => true);
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return new Response(JSON.stringify({ error: "App not found" }), { status: 404 });
      return loads++ === 0
        ? new Response(JSON.stringify({ apps: [claude], can_connect: true, server_url: "x" }))
        : new Response(JSON.stringify({ error: "Could not load connected apps" }), { status: 500 });
    });
    render(<ConnectedAppsCard />);
    fireEvent.click(await screen.findByRole("button", { name: /Disconnect Claude/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Disconnect Claude/ })).toBeNull();
  });

  it("stays away from someone who is signed out", async () => {
    serve({ apps: [], can_connect: true }, 401);
    const { container } = render(<ConnectedAppsCard />);
    await new Promise((r) => setTimeout(r, 5));
    expect(container.innerHTML).toBe("");
  });

  it("says when the list could not be loaded", async () => {
    serve({ apps: [], can_connect: true }, 500);
    render(<ConnectedAppsCard />);
    expect((await screen.findByRole("alert")).textContent).toBe("Could not load connected apps");
  });
});
