/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CompanyEarningsChanges from "./CompanyEarningsChanges";
import { cutForFree } from "@/lib/earnings-changes";
import { earningsComparisonFor } from "@/lib/earnings-written";

const account = vi.hoisted(() => ({ isAdmin: false }));
// Like the real hook: nobody is an admin until the answer arrives.
vi.mock("@/components/useAccount", async () => {
  const { useEffect, useState } = await import("react");
  return {
    useAccount: () => {
      const [isAdmin, setIsAdmin] = useState(false);
      useEffect(() => {
        const t = setTimeout(() => setIsAdmin(account.isAdmin), 5);
        return () => clearTimeout(t);
      }, []);
      return { isAdmin };
    },
  };
});

afterEach(() => { cleanup(); account.isAdmin = false; vi.unstubAllGlobals(); });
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
  screen.getByText(/1 measured differently, 1 new, 1 direction changed, 1 slower\./);
  screen.getByText(/\$29 a month/);
  expect(screen.getByRole("link", { name: "See plans" }).getAttribute("href")).toBe("/pricing");
  screen.getByRole("button", { name: "Get Pro" });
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

it("never leaves one company's changes under another's name", async () => {
  const other = earningsComparisonFor("TTWO")!;
  const replies: Record<string, (res: Response) => void> = {};
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>((ok) => { replies[url.split("ticker=")[1]] = ok; })));
  const reply = (ticker: string, body: unknown, status = 200) => act(async () => replies[ticker](Response.json(body, { status })));

  const view = render(<CompanyEarningsChanges ticker="RBLX" />);
  view.rerender(<CompanyEarningsChanges ticker="TTWO" />);
  await reply("TTWO", { comparison: other, locked: null });
  await reply("RBLX", { comparison: full, locked: null });
  screen.getByText(other.changes[0].title);
  expect(screen.queryByText(full.changes[0].title)).toBeNull();

  view.rerender(<CompanyEarningsChanges ticker="EA" />);
  expect(view.container.innerHTML).toBe("");
  await reply("EA", { error: "Unavailable" }, 503);
  expect(view.container.innerHTML).toBe("");
});

it("starts folded again when the next company's changes arrive", async () => {
  serve({ comparison: full, locked: null });
  const view = render(<CompanyEarningsChanges ticker="RBLX" />);
  fireEvent.click(await screen.findByRole("button", { name: /Show/ }));
  expect(screen.queryByRole("button", { name: /Show/ })).toBeNull();
  serve({ comparison: earningsComparisonFor("PLTK"), locked: null });
  view.rerender(<CompanyEarningsChanges ticker="PLTK" />);
  await screen.findByRole("button", { name: /Show/ });
});

it("lets an admin switch to the free view and back, and nobody else", async () => {
  serve({ comparison: full, locked: null });
  account.isAdmin = true;
  render(<CompanyEarningsChanges ticker="RBLX" />);
  fireEvent.click(await screen.findByRole("button", { name: "Show free view" }));
  screen.getByText("4 more changes in this letter");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  // Still there at once: the way back must not wait on another account check.
  screen.getByText(/showing what free readers get/);
  expect((screen.getByRole("button", { name: "Get Pro" }) as HTMLButtonElement).matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Show Pro view" }));
  expect(screen.queryByTestId("earnings-locked")).toBeNull();
  expect(screen.getAllByRole("listitem", { hidden: true })).toHaveLength(full.changes.length);
  cleanup();

  account.isAdmin = false;
  render(<CompanyEarningsChanges ticker="RBLX" />);
  await screen.findByText(full.changes[0].title);
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByRole("button", { name: "Show free view" })).toBeNull();
});

it("starts each company in the Pro view, and leaves Get Pro on for a real free reader", async () => {
  account.isAdmin = true;
  serve({ comparison: full, locked: null });
  const { rerender } = render(<CompanyEarningsChanges ticker="RBLX" />);
  fireEvent.click(await screen.findByRole("button", { name: "Show free view" }));
  rerender(<CompanyEarningsChanges ticker="TTWO" />);
  await screen.findByRole("button", { name: "Show free view" });
  expect(screen.queryByTestId("earnings-locked")).toBeNull();
  cleanup();

  serve(cutForFree(full));
  render(<CompanyEarningsChanges ticker="RBLX" />);
  expect((await screen.findByRole("button", { name: "Get Pro" })).matches(":disabled")).toBe(false);
});
