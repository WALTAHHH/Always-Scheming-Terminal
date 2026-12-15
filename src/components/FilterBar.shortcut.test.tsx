// @vitest-environment jsdom

// The "/" shortcut in KeyboardNav dispatches `ast-shortcut` with key "search".
// FilterBar used to ignore that key, so "/" did nothing. It now opens the
// filter drawer and focuses its search box.

import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { FilterBar } from "./FilterBar";

afterEach(cleanup);

describe("FilterBar — search shortcut", () => {
  it("focuses the feed search box when the search shortcut fires", async () => {
    render(<FilterBar sources={[{ name: "Naavik" }]} tagCounts={{}} onFilterChange={() => {}} />);

    const input = await screen.findByLabelText("Search the feed");
    expect(document.activeElement).not.toBe(input);

    act(() => {
      window.dispatchEvent(new CustomEvent("ast-shortcut", { detail: { key: "search" } }));
    });

    await waitFor(() => expect(document.activeElement).toBe(input));
    // The drawer slid open (it stays mounted off-screen while closed).
    expect(input.closest(".translate-x-0")).not.toBeNull();
  });
});
