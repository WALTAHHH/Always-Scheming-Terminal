/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import EntityResolutionPanel, { findExactEntity } from "./EntityResolutionPanel";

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
});
