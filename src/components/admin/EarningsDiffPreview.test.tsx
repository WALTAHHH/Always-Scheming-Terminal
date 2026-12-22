/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import EarningsDiffPreview from "./EarningsDiffPreview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const change = (title: string) => ({ kind: "New", title, before: "b", after: "a", quote_before: null, quote_after: "a" });

function fill() {
  render(<EarningsDiffPreview />);
  const button = screen.getByRole("button") as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Earlier document"), { target: { value: "old" } });
  fireEvent.change(screen.getByLabelText("Later document"), { target: { value: "new" } });
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gemini-3.8-flash" } });
  fireEvent.click(button);
}

it("sends both documents and shows kept and rejected changes", async () => {
  const f = vi.fn(async (..._args: Parameters<typeof fetch>) =>
    Response.json({ changes: [change("Kept one")], rejected: [{ change: change("Bad one"), reason: "Quote not found" }] })
  );
  vi.stubGlobal("fetch", f);
  fill();
  await screen.findByText("Kept one");
  screen.getByText("Rejected: Quote not found");
  screen.getByText("1 changes passed the checks, 1 rejected.");
  expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ earlier: "old", later: "new", model: "gemini-3.8-flash" });
});

it("shows the server's error", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Gemini 429" }, { status: 502 })));
  fill();
  await screen.findByText("Gemini 429");
});
