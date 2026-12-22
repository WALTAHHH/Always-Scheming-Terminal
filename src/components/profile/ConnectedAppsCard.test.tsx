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

  it("says when the list could not be loaded", async () => {
    serve({ apps: [], can_connect: true }, 500);
    render(<ConnectedAppsCard />);
    expect((await screen.findByRole("alert")).textContent).toBe("Could not load connected apps");
  });
});
