// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SavedFiltersSection } from "./SavedFilters";
import { EMPTY_FILTERS, type FilterState, type SavedFilter } from "@/lib/feed-filters";

const tencent: FilterState = { ...EMPTY_FILTERS, companies: ["Tencent"] };
const saved = (over: Partial<SavedFilter> = {}): SavedFilter => ({
  id: "f1",
  name: "Tencent",
  filters: tencent,
  description: "Company: Tencent",
  created_at: null,
  updated_at: null,
  ...over,
});

let fetchMock: ReturnType<typeof vi.fn>;
let list: SavedFilter[];

beforeEach(() => {
  list = [saved()];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) return new Response(JSON.stringify({ data: list }), { status: 200 });
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ data: saved({ id: "f2", name: body.name, filters: body.filters, description: "Theme: ai" }) }), { status: 201 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SavedFiltersSection", () => {
  it("does not load until the drawer opens", () => {
    render(<SavedFiltersSection filters={EMPTY_FILTERS} onApply={() => {}} open={false} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("applies a saved set in one tap and marks the one in use", async () => {
    const onApply = vi.fn();
    const { rerender } = render(<SavedFiltersSection filters={EMPTY_FILTERS} onApply={onApply} open />);
    const button = await screen.findByRole("button", { name: /^Apply saved filter Tencent/ });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(onApply).toHaveBeenCalledWith(tencent);
    rerender(<SavedFiltersSection filters={tencent} onApply={onApply} open />);
    expect(screen.getByRole("button", { name: /^Apply saved filter Tencent/ }).getAttribute("aria-pressed")).toBe("true");
    // The current filters are already saved, so there is nothing to save.
    expect(screen.queryByText("+ Save these filters")).toBeNull();
  });

  it("saves the current filters under a name", async () => {
    const ai = { ...EMPTY_FILTERS, themes: ["ai"] };
    render(<SavedFiltersSection filters={ai} onApply={() => {}} open />);
    fireEvent.click(await screen.findByText("+ Save these filters"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "AI news" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: /^Apply saved filter AI news/ });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ name: "AI news", filters: ai });
  });

  it("shows the server's reason when a save is refused", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(JSON.stringify({ error: 'You already have a saved filter called "x".' }), { status: 409 })
        : new Response(JSON.stringify({ data: [] }), { status: 200 })
    );
    render(<SavedFiltersSection filters={{ ...EMPTY_FILTERS, themes: ["ai"] }} onApply={() => {}} open />);
    fireEvent.click(await screen.findByText("+ Save these filters"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already have/);
  });

  it("deletes a set", async () => {
    render(<SavedFiltersSection filters={EMPTY_FILTERS} onApply={() => {}} open />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete saved filter Tencent" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Apply saved filter Tencent/ })).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith("/api/user/saved-filters/f1", { method: "DELETE" });
  });
});
