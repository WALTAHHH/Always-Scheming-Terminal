/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TagsPanel from "./TagsPanel";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const added = { id: "t1", dimension: "theme", slug: "dev-tools", meaning: "Tools for developers", status: "active", items: 12 };
const suggestion = {
  dimension: "theme",
  slug: "3d-art-tools",
  meaning: "Tools for making 3D art",
  kind: "untagged",
  narrows: null,
  items: ["Blender add-on", "Houdini plugin", "Substance update", "ZBrush brush pack"].map((title, i) => ({ id: `i${i}`, title })),
};

function serve({ tags = [added], missing = false }: { tags?: unknown[]; missing?: boolean } = {}) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("tag-suggestions")) return Response.json({ suggestions: [suggestion], considered: { untagged: 90, tagged: 100 } });
    if (!init?.method || init.method === "GET") return Response.json({ tags, missing });
    if (init.method === "POST") return Response.json({ tag: {}, applied: { attempted: 4, tagged: 3, failed: 0 } }, { status: 201 });
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", f);
  return (method: string) => f.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === method && !String(c[0]).includes("tag-suggestions"));
}

describe("TagsPanel", () => {
  it("adds a suggestion under a new name, sending its items, and says how many got it", async () => {
    const writes = serve();
    render(<TagsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Suggest tags" }));
    await screen.findByText("Blender add-on");
    expect(screen.queryByText("ZBrush brush pack")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all 4" }));
    expect(screen.getByText("ZBrush brush pack")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Art Tools" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "category" } });
    fireEvent.click(screen.getByRole("button", { name: "Add as art-tools" }));
    await screen.findByText(/3 of 4 suggested items now carry it/);
    expect(JSON.parse(String((writes("POST")[0][1] as RequestInit).body))).toEqual({
      dimension: "category",
      slug: "art-tools",
      meaning: "Tools for making 3D art",
      item_ids: ["i0", "i1", "i2", "i3"],
    });
  });

  it("dismisses a suggestion", async () => {
    const writes = serve();
    render(<TagsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Suggest tags" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await screen.findByText(/won't be suggested again/);
    expect(JSON.parse(String((writes("POST")[0][1] as RequestInit).body))).toMatchObject({ action: "dismiss", slug: "3d-art-tools" });
  });

  it("renames an added tag and removes one only after a second click", async () => {
    const writes = serve();
    render(<TagsPanel />);
    await screen.findByText("Tools for developers");
    fireEvent.click(screen.getByRole("button", { name: "Rename or edit" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "creator tools" } });
    expect(screen.getByText(/Renames it to creator-tools on all 12 items/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(JSON.parse(String((writes("PATCH")[0][1] as RequestInit).body))).toEqual({ id: "t1", slug: "creator-tools", meaning: "Tools for developers" });

    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(writes("DELETE")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove from 12 items" }));
    await waitFor(() => expect(writes("DELETE")).toHaveLength(1));
    expect(String(writes("DELETE")[0][0])).toContain("?id=t1");
  });

  it("warns and blocks adding until migration 044 runs", async () => {
    serve({ tags: [], missing: true });
    render(<TagsPanel />);
    await screen.findByText(/Run migration 044/);
    fireEvent.click(screen.getByRole("button", { name: "Suggest tags" }));
    const add = (await screen.findByRole("button", { name: "Add tag" })) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
  });
});
