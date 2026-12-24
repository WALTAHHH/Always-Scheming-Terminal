/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import CompanyEarningsChanges from "./CompanyEarningsChanges";
import { cutForFree } from "@/lib/earnings-changes";
import { earningsComparisonFor } from "@/lib/earnings-written";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const serve = (body: unknown, status = 200) => {
  const f = vi.fn(async (..._args: Parameters<typeof fetch>) => Response.json(body, { status }));
  vi.stubGlobal("fetch", f);
  return f;
};
const full = earningsComparisonFor("RBLX")!;

it("shows a Pro reader every change and no lock", async () => {
  const f = serve({ comparison: full, locked: null });
  render(<CompanyEarningsChanges ticker="RBLX" />);
  await screen.findByText(full.changes[0].title);
  expect(screen.getAllByRole("listitem", { hidden: true })).toHaveLength(full.changes.length);
  expect(screen.queryByTestId("earnings-locked")).toBeNull();
  expect(String(f.mock.calls[0][0])).toContain("ticker=RBLX");
});

it("shows anyone else one change, how many are locked, and how to ask for Pro", async () => {
  serve(cutForFree(full));
  render(<CompanyEarningsChanges ticker="RBLX" />);
  await screen.findByText("Long-term growth target not repeated");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  screen.getByText("4 more changes in this letter");
  screen.getByText(/1 measured differently, 1 new, 1 direction changed, 1 slower\. Pro is not on sale yet/);
  screen.getByRole("button", { name: "I want Pro" });
  expect(screen.queryByRole("button", { name: /Show/ })).toBeNull();
});

it("shows nothing when there is none or the call fails", async () => {
  for (const f of [serve({ comparison: null, locked: null }), serve({ error: "Unavailable" }, 503)]) {
    vi.stubGlobal("fetch", f);
    const { container } = render(<CompanyEarningsChanges ticker="EA" />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
    cleanup();
  }
});
