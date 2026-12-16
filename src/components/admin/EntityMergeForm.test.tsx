/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EntityMergeForm from "./EntityMergeForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EntityMergeForm", () => {
  it("only merges after a target is chosen and the merge is confirmed", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ok: true, result: { tags_moved: 4 } }), { status: 200 });
      })
    );
    const onMerged = vi.fn();
    const explore = { id: "s", canonical_name: "Scopely Explore" };
    render(
      <EntityMergeForm
        entity={explore}
        options={[explore, { id: "t", canonical_name: "Scopely" }, { id: "u", canonical_name: "Sega" }]}
        onMerged={onMerged}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Make this an alias/ }));
    const select = screen.getByLabelText(/an alias of/) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Choose an entity…", "Scopely", "Sega"]);
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: "t" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Merge into Scopely" }));
    await waitFor(() => expect(onMerged).toHaveBeenCalledWith("t", { tags_moved: 4 }));
    expect(calls).toEqual([{ source_id: "s", target_id: "t" }]);
  });
});
