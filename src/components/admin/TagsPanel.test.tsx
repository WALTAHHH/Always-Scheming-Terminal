/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const builtin = (over: Record<string, unknown>) => ({
  dimension: "theme", builtin: "esports", slug: "esports", meaning: "competitive gaming, tournaments and leagues",
  status: "active", locked: false, id: null, items: 30, ...over,
});
const builtins = [
  builtin({}),
  builtin({ builtin: "ai", slug: "machine-learning", meaning: "AI in games", id: "b1", items: 200 }),
  builtin({ builtin: "blockchain", slug: "blockchain", meaning: "web3 games", id: "b2", status: "off", items: 0 }),
  builtin({ dimension: "category", builtin: "earnings", slug: "earnings", meaning: "financial results", locked: true, items: 50 }),
];

function serve({ tags = [added], missing = false, editable = true }: { tags?: unknown[]; missing?: boolean; editable?: boolean } = {}) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("tag-suggestions")) return Response.json({ suggestions: [suggestion], considered: { untagged: 90, tagged: 100 } });
    if (!init?.method || init.method === "GET") return Response.json({ tags, builtins: missing ? [] : builtins, builtinsEditable: editable, missing });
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
    const row = screen.getByText("Tools for developers").closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Rename or edit" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "creator tools" } });
    expect(screen.getByText(/Renames it to creator-tools on all 12 items/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(JSON.parse(String((writes("PATCH")[0][1] as RequestInit).body))).toEqual({ id: "t1", slug: "creator-tools", meaning: "Tools for developers" });

    fireEvent.click(await within(screen.getByText("Tools for developers").closest("li")!).findByRole("button", { name: "Remove" }));
    expect(writes("DELETE")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove: take off 12 items" }));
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

  it("lists built-in tags with counts, renamed ones with their code name, turned-off ones last", async () => {
    serve();
    render(<TagsPanel />);
    await screen.findByText("AI in games");
    const rows = screen.getAllByTestId("tag-row").map((r) => r.textContent ?? "");
    expect(rows[0]).toMatch(/^dev-tools · added · 12 items/);
    expect(rows.find((r) => r.startsWith("machine-learning"))).toMatch(/built-in \(was ai\) · 200 items/);
    expect(rows.find((r) => r.startsWith("esports"))).toMatch(/built-in · 30 items/);
    expect(rows.indexOf(rows.find((r) => r.startsWith("blockchain"))!)).toBe(3);
    expect(rows.find((r) => r.startsWith("blockchain"))).toMatch(/· off/);
    expect(rows.find((r) => r.startsWith("earnings"))).toMatch(/name used by signals or scores/);
  });

  it("starts with every section closed, showing its count, and keeps one open after a tag is saved", async () => {
    const writes = serve({ tags: [added, { ...added, id: "t2", slug: "old-idea", status: "dismissed" }] });
    render(<TagsPanel />);
    const themes = (await screen.findByText(/Themes .* · 4$/)).closest("details")!;
    const categories = screen.getByText(/Categories .* · 1$/).closest("details")!;
    const dismissed = screen.getByText("Dismissed (1)").closest("details")!;
    expect([themes, categories, dismissed].map((d) => d.open)).toEqual([false, false, false]);

    fireEvent.click(themes.querySelector("summary")!);
    await waitFor(() => expect(themes.open).toBe(true));
    expect(categories.open).toBe(false);

    const row = within(themes).getByText("Tools for developers").closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Rename or edit" }));
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("GET")).toHaveLength(2));
    expect(themes.isConnected).toBe(true);
    expect(themes.open).toBe(true);
  });

  it("renames a built-in tag by its code name, turns one off after a second click, and turns one back on", async () => {
    const writes = serve();
    render(<TagsPanel />);
    const esports = (await screen.findByText("competitive gaming, tournaments and leagues")).closest("li")!;
    fireEvent.click(within(esports).getByRole("button", { name: "Rename or edit" }));
    fireEvent.change(within(esports).getByLabelText("Name"), { target: { value: "Competitive gaming" } });
    fireEvent.click(within(esports).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(JSON.parse(String((writes("PATCH")[0][1] as RequestInit).body))).toEqual({
      dimension: "theme", builtin: "esports", slug: "competitive-gaming", meaning: "competitive gaming, tournaments and leagues",
    });

    const ml = screen.getByText("AI in games").closest("li")!;
    fireEvent.click(within(ml).getByRole("button", { name: "Turn off" }));
    expect(writes("PATCH")).toHaveLength(1);
    fireEvent.click(within(ml).getByRole("button", { name: "Turn off: take off 200 items" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(2));
    expect(JSON.parse(String((writes("PATCH")[1][1] as RequestInit).body))).toEqual({ id: "b1", status: "off" });

    fireEvent.click(within(screen.getByText("web3 games").closest("li")!).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(3));
    expect(JSON.parse(String((writes("PATCH")[2][1] as RequestInit).body))).toEqual({ id: "b2", status: "active" });
  });

  it("says a rename is running and hides the old name until the reloaded list is in", async () => {
    const answers: ((r: Response) => void)[] = [];
    let name = "dev-tools";
    let held = false;
    const list = () => Response.json({ tags: [{ ...added, slug: name }], builtins, builtinsEditable: true, missing: false });
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) =>
      held ? new Promise<Response>((done) => answers.push(done)) : Promise.resolve(init?.method === "GET" ? list() : Response.json({ ok: true }))
    ));
    render(<TagsPanel />);
    const row = (await screen.findByText("Tools for developers")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Rename or edit" }));
    fireEvent.change(within(row).getByLabelText("Name"), { target: { value: "creator tools" } });
    held = true;
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    const running = "Renaming dev-tools to creator-tools on 12 items…";
    expect(row.textContent).toBe(running);

    name = "creator-tools";
    answers[0](Response.json({ ok: true }));
    await waitFor(() => expect(answers).toHaveLength(2));
    // Saved, but the list on screen is still the old one.
    expect(row.textContent).toBe(running);

    answers[1](list());
    await waitFor(() => expect(row.textContent).toMatch(/^creator-tools · added · 12 items/));
    expect(screen.queryByText(running)).toBeNull();
  });

  it("puts the form back with the reason when a rename is refused", async () => {
    serve();
    render(<TagsPanel />);
    const row = (await screen.findByText("Tools for developers")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Rename or edit" }));
    fireEvent.change(within(row).getByLabelText("Name"), { target: { value: "esports" } });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "That name is already used" }, { status: 409 })));
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect((await within(row).findByRole("alert")).textContent).toBe("That name is already used");
    expect((within(row).getByLabelText("Name") as HTMLInputElement).value).toBe("esports");
  });

  it("lets a signal category be reworded only", async () => {
    const writes = serve();
    render(<TagsPanel />);
    const earnings = (await screen.findByText("financial results")).closest("li")!;
    expect(within(earnings).queryByRole("button", { name: "Turn off" })).toBeNull();
    fireEvent.click(within(earnings).getByRole("button", { name: "Edit meaning" }));
    expect((within(earnings).getByLabelText("Name") as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(within(earnings).getByLabelText(/Meaning/), { target: { value: "quarterly or yearly results" } });
    fireEvent.click(within(earnings).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("PATCH")).toHaveLength(1));
    expect(JSON.parse(String((writes("PATCH")[0][1] as RequestInit).body))).toEqual({
      dimension: "category", builtin: "earnings", meaning: "quarterly or yearly results",
    });
  });

  it("folds a tag into another of the same type and sends the target's new meaning", async () => {
    const writes = serve();
    render(<TagsPanel />);
    const row = (await screen.findByText("Tools for developers")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Fold into…" }));
    const select = within(row).getByLabelText("Fold dev-tools into") as HTMLSelectElement;
    // Not itself, not a turned-off tag, not a category.
    expect([...select.options].map((o) => o.text)).toEqual(["Pick a tag", "esports", "machine-learning"]);
    expect((within(row).getByRole("button", { name: "Fold" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: select.options[2].value } });
    expect(within(row).getByText(/12 items move to machine-learning/)).toBeTruthy();
    const meaning = within(row).getByLabelText(/What machine-learning means now/) as HTMLTextAreaElement;
    expect(meaning.value).toBe("AI in games");
    fireEvent.change(meaning, { target: { value: "AI in games and tools for developers" } });
    fireEvent.click(within(row).getByRole("button", { name: "Fold into machine-learning" }));
    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    expect(JSON.parse(String((writes("POST")[0][1] as RequestInit).body))).toEqual({
      action: "fold", from: { id: "t1" }, into: { id: "b1" }, meaning: "AI in games and tools for developers",
    });
  });

  it("offers no fold for a tag whose name code reads", async () => {
    serve();
    render(<TagsPanel />);
    const earnings = (await screen.findByText("financial results")).closest("li")!;
    expect(within(earnings).queryByRole("button", { name: "Fold into…" })).toBeNull();
  });

  it("folds a dismissed tag, and lists folded ones apart with where they went", async () => {
    const writes = serve({ tags: [added,
      { id: "d1", dimension: "theme", slug: "vr-games", meaning: "VR games", status: "dismissed", items: 0 },
      { id: "d2", dimension: "theme", slug: "ai-coding", meaning: "AI coding", status: "dismissed", merged_into: "b1", items: 0 }] });
    render(<TagsPanel />);
    await screen.findByText("Folded into another tag (1)");
    expect(screen.getByText("Dismissed (1)")).toBeTruthy();
    expect(screen.getByText("ai-coding · theme · now machine-learning")).toBeTruthy();
    const row = screen.getByText("vr-games · theme").closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Fold into…" }));
    const select = within(row).getByLabelText("Fold vr-games into") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: [...select.options].find((o) => o.text === "esports")!.value } });
    fireEvent.click(within(row).getByRole("button", { name: "Fold into esports" }));
    await waitFor(() => expect(writes("POST")).toHaveLength(1));
    // Meaning unchanged, so it is not sent.
    expect(JSON.parse(String((writes("POST")[0][1] as RequestInit).body))).toEqual({
      action: "fold", from: { id: "d1" }, into: { dimension: "theme", builtin: "esports" },
    });
  });

  it("before migration 045, built-in tags show but only added tags can be edited", async () => {
    serve({ editable: false });
    render(<TagsPanel />);
    await screen.findByText(/Run migration 045/);
    const esports = screen.getByText("competitive gaming, tournaments and leagues").closest("li")!;
    expect((within(esports).getByRole("button", { name: "Rename or edit" }) as HTMLButtonElement).disabled).toBe(true);
    const devTools = screen.getByText("Tools for developers").closest("li")!;
    expect((within(devTools).getByRole("button", { name: "Rename or edit" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
