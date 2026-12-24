/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import CompanyEarningsChanges from "./CompanyEarningsChanges";
import { earningsComparisonFor } from "@/lib/earnings-changes";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const doc = (date: string) => ({ period: "Q", date, url: "https://e.com" });
const published = (date: string) => ({
  comparison: { document: "earnings release", previous: doc("2026-01-01"), current: doc(date), changes: [{ kind: "New", title: "From the table", before: "b", after: "a" }] },
});
const serve = (body: unknown, status = 200) => {
  const f = vi.fn(async (..._args: Parameters<typeof fetch>) => Response.json(body, { status }));
  vi.stubGlobal("fetch", f);
  return f;
};
const written = earningsComparisonFor("RBLX")!;

it("shows a newer published comparison instead of the one in code", async () => {
  const f = serve(published("2027-02-04"));
  render(<CompanyEarningsChanges ticker="RBLX" />);
  await screen.findByText("From the table");
  expect(screen.queryByText(written.changes[0].title)).toBeNull();
  expect(String(f.mock.calls[0][0])).toContain("ticker=RBLX");
});

it("keeps the one in code when the published one is older or the call fails", async () => {
  for (const f of [serve(published("2026-05-01")), serve({ error: "Unavailable" }, 503)]) {
    vi.stubGlobal("fetch", f);
    render(<CompanyEarningsChanges ticker="RBLX" />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    screen.getByText(written.changes[0].title);
    cleanup();
  }
});

it("shows nothing for a company with neither, then its published one", async () => {
  serve({ comparison: null });
  const { container } = render(<CompanyEarningsChanges ticker="EA" />);
  expect(container.innerHTML).toBe("");
  cleanup();
  serve(published("2026-11-01"));
  render(<CompanyEarningsChanges ticker="EA" />);
  await screen.findByText("From the table");
});
