/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EntityEditForm from "./EntityEditForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EntityEditForm", () => {
  it("saves a ticker for a newly public entity", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ ok: true, entity: { id: "e1", canonical_name: "Disney", ticker: "DIS", is_public: true, segment: null } }),
          { status: 200 }
        );
      })
    );
    const onSaved = vi.fn();
    render(
      <EntityEditForm
        entity={{ id: "e1", canonical_name: "Disney", ticker: null, is_public: false, segment: null }}
        onSaved={onSaved}
      />
    );
    const save = screen.getByRole("button", { name: "Save" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Publicly traded"));
    fireEvent.change(screen.getByLabelText("Ticker"), { target: { value: "dis" } });
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ ticker: "DIS", is_public: true })));
    expect(bodies).toEqual([{ id: "e1", is_public: true, ticker: "dis" }]);
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });
});
