/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import EarningsDiffPreview from "./EarningsDiffPreview";

vi.mock("./EarningsDrafts", () => ({ default: ({ version }: { version: number }) => <p>drafts v{version}</p> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const change = (title: string) => ({ kind: "New", title, before: "b", after: "a", quote_before: null, quote_after: "a" });

function fill() {
  render(<EarningsDiffPreview />);
  const button = screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement;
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

it("saves the kept changes as a draft with the model that ran, then reloads the list", async () => {
  const f = vi.fn(async (..._args: Parameters<typeof fetch>) =>
    Response.json({ changes: [change("Kept one")], rejected: [{ change: change("Bad one"), reason: "x" }] })
  );
  vi.stubGlobal("fetch", f);
  fill();
  await screen.findByText("Kept one");
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gemini-3.5-flash-lite" } });
  fireEvent.change(screen.getByLabelText("Ticker"), { target: { value: "u" } });
  fireEvent.submit(screen.getByRole("button", { name: "Save as draft" }).closest("form")!);
  await screen.findByText(/Saved as a draft/);
  screen.getByText("drafts v1");
  expect(f.mock.calls[1][0]).toBe("/api/admin/earnings-comparisons");
  expect(JSON.parse(String(f.mock.calls[1][1]?.body))).toMatchObject({ ticker: "U", model: "gemini-3.8-flash", found: [change("Kept one")] });
});
