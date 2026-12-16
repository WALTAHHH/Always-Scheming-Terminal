/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EntityOwnershipEditor from "./EntityOwnershipEditor";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const jagex = { id: "j", canonical_name: "Jagex" };
const options = [jagex, { id: "c", canonical_name: "CVC Capital Partners" }, { id: "h", canonical_name: "Haveli Investments" }];

function stubApi(owners: unknown[] = []) {
  const writes: Array<{ method: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        writes.push({ method: init.method, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ owners, holdings: [] }), { status: 200 });
    })
  );
  return writes;
}

describe("EntityOwnershipEditor", () => {
  it("adds a co-owner with a start date", async () => {
    const writes = stubApi();
    render(<EntityOwnershipEditor entity={jagex} options={options} />);
    await screen.findByText("No owners recorded.");
    fireEvent.click(screen.getByRole("button", { name: "Add an owner…" }));
    const owner = screen.getByLabelText("Owner") as HTMLSelectElement;
    expect([...owner.options].map((o) => o.textContent)).toEqual(["Choose an entity…", "CVC Capital Partners", "Haveli Investments"]);
    expect((screen.getByRole("button", { name: "Add owner" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(owner, { target: { value: "c" } });
    fireEvent.change(screen.getByLabelText("Since (optional)"), { target: { value: "2024-04-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Add owner" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      method: "POST",
      body: { owner_id: "c", owned_id: "j", role: "co-owner", stake_pct: null, since: "2024-04-30", source_url: null },
    });
  });

  it("ends a current owner and asks twice before removing", async () => {
    const writes = stubApi([
      { id: "r1", role: "co-owner", stake_pct: null, since: null, until: null, source_url: null, entity: { id: "c", canonical_name: "CVC Capital Partners" } },
    ]);
    render(<EntityOwnershipEditor entity={jagex} options={options} />);
    await screen.findByText(/CVC Capital Partners/);
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    await waitFor(() => expect(writes).toEqual([{ method: "PATCH", body: { id: "r1" } }]));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("button", { name: "Remove for good" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(writes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove for good" }));
    await waitFor(() => expect(writes[1]).toEqual({ method: "DELETE", body: { id: "r1" } }));
  });

  it("shows the server's message when the migration hasn't run", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs migration 033" }), { status: 503 })));
    render(<EntityOwnershipEditor entity={jagex} options={options} />);
    expect((await screen.findByRole("alert")).textContent).toContain("migration 033");
  });
});
