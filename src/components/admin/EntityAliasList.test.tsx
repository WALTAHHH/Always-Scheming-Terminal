/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EntityAliasList from "./EntityAliasList";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EntityAliasList", () => {
  it("removes an alias only after confirming, and never offers to remove the entity's own name", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        calls.push({ method: init?.method, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ ok: true, unlinked: 12, warning: null }), { status: 200 });
      })
    );
    const onRemoved = vi.fn();
    render(<EntityAliasList entityId="e1" canonicalName="Capcom" aliases={["Capcom", "Monster Hunter"]} onRemoved={onRemoved} />);
    expect(screen.queryByRole("button", { name: "Remove alias Capcom" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove alias Monster Hunter" }));
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("Monster Hunter", 12));
    expect(calls).toEqual([{ method: "DELETE", body: { entity_id: "e1", alias: "Monster Hunter" } }]);
    expect(screen.getByRole("status").textContent).toContain("12 tags back in the queue");
  });
});
