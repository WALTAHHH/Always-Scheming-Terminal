// @vitest-environment jsdom

// Themes and categories outside the fixed lists (frontier themes from the AI
// tagger, tags added in Admin > Tags) show in the filter once an item has one.

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FilterBar } from "./FilterBar";

afterEach(cleanup);

describe("FilterBar — tags outside the fixed lists", () => {
  it("lists themes and categories that items carry", () => {
    render(
      <FilterBar
        sources={[]}
        tagCounts={{ theme: { "dev-tools": 3, "world-models": 2 }, category: { postmortem: 1 } }}
        onFilterChange={() => {}}
      />
    );
    // Each section is collapsed until its header is clicked; the count is
    // the fixed list plus the seen values.
    fireEvent.click(screen.getByText("Theme"));
    fireEvent.click(screen.getByText("Category"));
    for (const value of ["dev-tools", "world-models", "postmortem", "esports", "earnings"]) {
      expect(screen.getByText(value)).toBeTruthy();
    }
  });

  it("leaves out built-in names an admin renamed or turned off, and lists the new name once items carry it", () => {
    render(
      <FilterBar
        sources={[]}
        tagCounts={{ theme: { "machine-learning": 4 }, category: { analysis: 2 } }}
        hiddenTags={{ theme: ["ai", "blockchain"], category: ["opinion"] }}
        onFilterChange={() => {}}
      />
    );
    fireEvent.click(screen.getByText("Theme"));
    fireEvent.click(screen.getByText("Category"));
    for (const value of ["machine-learning", "analysis", "esports", "earnings"]) expect(screen.getByText(value)).toBeTruthy();
    for (const value of ["ai", "blockchain", "opinion"]) expect(screen.queryByText(value)).toBeNull();
  });
});
