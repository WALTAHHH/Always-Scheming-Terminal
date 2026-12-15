/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import EntityResolutionPanel, { ADD_ALIAS_HINT, NEW_ENTITY_HINT, findExactEntity } from "./EntityResolutionPanel";

const pipeline = {
  entityResolution: {
    total: 100,
    resolved: 80,
    resolvedPct: 80,
    topUnresolved: [
      { value: "Riot", count: 17, candidates: ["Tencent", "Riot Games"] },
      { value: "nintendo", count: 9, candidates: [] },
    ],
  },
};

function mockFetch() {
  const posts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.startsWith("/api/admin/pipeline")) return new Response(JSON.stringify(pipeline), { status: 200 });
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    })
  );
  return posts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("findExactEntity", () => {
  it("matches a canonical name ignoring case", () => {
    expect(findExactEntity("nintendo", ["Sony", "Nintendo"])).toBe("Nintendo");
    expect(findExactEntity("Riot", ["Riot Games"])).toBeNull();
  });
});

describe("EntityResolutionPanel", () => {
  it("shows coverage and one row per unresolved tag", async () => {
    mockFetch();
    render(<EntityResolutionPanel entityNames={["Nintendo"]} />);
    expect(await screen.findByText("80.0%")).toBeTruthy();
    expect(screen.getAllByTestId("unresolved-row")).toHaveLength(2);
    expect(screen.getByText("2 to review")).toBeTruthy();
  });

  it("a candidate chip opens the form prefilled but does not save on its own", async () => {
    const posts = mockFetch();
    render(<EntityResolutionPanel entityNames={[]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Map Riot to Riot Games" }));
    const input = screen.getByLabelText("Entity for Riot") as HTMLInputElement;
    expect(input.value).toBe("Riot Games");
    expect(posts).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Save alias" }));
    await waitFor(() => expect(posts).toEqual([{ alias: "Riot", canonical_name: "Riot Games" }]));
    await screen.findByText('"Riot" → "Riot Games" saved');
  });

  it("an exact-name tag maps in one click and calls onAliasSaved", async () => {
    const posts = mockFetch();
    const onSaved = vi.fn();
    render(<EntityResolutionPanel entityNames={["Nintendo"]} onAliasSaved={onSaved} />);
    const rows = await screen.findAllByTestId("unresolved-row");
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Map to Nintendo" }));
    await waitFor(() => expect(posts).toEqual([{ alias: "nintendo", canonical_name: "Nintendo" }]));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("creates a new entity for a tag with no match and removes the row", async () => {
    const posts: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push({ url, body: JSON.parse(String(init.body)) });
          return new Response(JSON.stringify({ ok: true, entity: "Riot", linked: 17, warning: null }), { status: 201 });
        }
        if (url.startsWith("/api/admin/pipeline")) return new Response(JSON.stringify(pipeline), { status: 200 });
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      })
    );
    const onAliasSaved = vi.fn();
    render(<EntityResolutionPanel entityNames={[]} onAliasSaved={onAliasSaved} />);
    fireEvent.click(await screen.findByRole("button", { name: "New entity for Riot" }));
    const form = screen.getByRole("form", { name: "New entity for Riot" });
    expect((within(form).getByLabelText("Entity name") as HTMLInputElement).value).toBe("Riot");
    fireEvent.click(within(form).getByRole("button", { name: "Create entity" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain('Created "Riot" · 17 tags linked'));
    expect(posts).toEqual([
      { url: "/api/admin/entities", body: { canonical_name: "Riot", entity_type: "company", segment: null, is_public: false, ticker: "" } },
    ]);
    expect(onAliasSaved).toHaveBeenCalled();
  });

  it("explains Add alias and New entity in a visible helper line and on hover", async () => {
    mockFetch();
    render(<EntityResolutionPanel entityNames={[]} />);
    const add = (await screen.findAllByRole("button", { name: "Add alias" }))[0];
    const create = screen.getAllByRole("button", { name: /^New entity for/ })[0];
    const help = document.getElementById("resolution-fix-help")!;
    expect(help.textContent).toContain(ADD_ALIAS_HINT);
    expect(help.textContent).toContain(NEW_ENTITY_HINT);
    expect(add.getAttribute("title")).toBe(ADD_ALIAS_HINT);
    expect(create.getAttribute("title")).toBe(NEW_ENTITY_HINT);
    expect(add.getAttribute("aria-describedby")).toBe("resolution-fix-help");
  });
});
