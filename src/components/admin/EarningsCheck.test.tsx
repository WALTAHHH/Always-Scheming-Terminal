/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import EarningsCheck from "./EarningsCheck";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function run(status: number, body: unknown) {
  const f = vi.fn(async (..._args: Parameters<typeof fetch>) => Response.json(body, { status }));
  vi.stubGlobal("fetch", f);
  const onDrafted = vi.fn();
  render(<EarningsCheck tickers={["RBLX", "U"]} onDrafted={onDrafted} />);
  fireEvent.change(screen.getByLabelText("Company"), { target: { value: "U" } });
  fireEvent.click(screen.getByRole("button"));
  return { f, onDrafted };
}

it("drafts the chosen company and reloads the list", async () => {
  const { f, onDrafted } = run(200, { outcome: { ticker: "U", status: "drafted", period: "Q3 2026", changes: 8 } });
  await screen.findByText(/Drafted U Q3 2026: 8 changes/);
  expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ ticker: "U" });
  expect(onDrafted).toHaveBeenCalledOnce();
});

it("says when there is one already, without reloading", async () => {
  const { onDrafted } = run(200, { outcome: { ticker: "U", status: "already drafted", period: "Q3 2026" } });
  await screen.findByText("U Q3 2026 already has a comparison below.");
  expect(onDrafted).not.toHaveBeenCalled();
});

it("shows why it failed", async () => {
  run(502, { outcome: { ticker: "U", status: "failed", error: "Gemini 429" } });
  await screen.findByText("Gemini 429");
});
