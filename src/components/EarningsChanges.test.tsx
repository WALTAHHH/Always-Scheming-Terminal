/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import EarningsChanges from "./EarningsChanges";
import { DrawerContent } from "./CompanyDrawer";
import { earningsComparisonFor } from "@/lib/earnings-written";
import type { EntityData } from "@/lib/entity-client";

vi.mock("@/components/useAccount", () => ({ useAccount: () => ({ isAdmin: false }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const company = (over: Partial<EntityData>): EntityData => ({
  id: "x",
  canonical_name: "Roblox",
  entity_type: "company",
  ticker: "RBLX",
  exchange: "NYSE",
  is_public: true,
  description: null,
  ir_url: null,
  sec_url: null,
  segment: null,
  market_cap_b: null,
  entity_aliases: [],
  ...over,
});

describe("EarningsChanges", () => {
  it("shows one change on phones, three on wider screens, and all on request", () => {
    render(<EarningsChanges comparison={earningsComparisonFor("RBLX")!} />);
    const classes = () => screen.getAllByRole("listitem", { hidden: true }).map((li) => li.className);
    const [first, second, third, fourth, fifth] = classes();
    expect(first).not.toContain("hidden");
    for (const c of [second, third]) expect(c).toContain("hidden sm:block");
    for (const c of [fourth, fifth]) expect(c).toMatch(/hidden(?! sm:block)/);
    const button = screen.getByRole("button");
    expect(button.textContent).toBe("Show 4 moreShow 2 more");
    fireEvent.click(button);
    for (const c of classes()) expect(c).not.toContain("hidden");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("links both documents with their dates", () => {
    render(<EarningsChanges comparison={earningsComparisonFor("TTWO")!} />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Q2 FY2027, Nov 9, 2026", "Q1 FY2027, Aug 7, 2026"]);
    for (const l of links) expect(l.getAttribute("rel")).toContain("noopener");
  });
});

describe("in the company drawer", () => {
  const opened = async (c: EntityData) => {
    const f = vi.fn(async (url: string) =>
      Response.json(url.startsWith("/api/earnings-changes") ? { comparison: earningsComparisonFor("RBLX"), locked: null } : {})
    );
    vi.stubGlobal("fetch", f);
    render(<DrawerContent companyName={c.canonical_name} companyData={c} onClose={() => {}} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    return f.mock.calls.filter(([url]) => url.startsWith("/api/earnings-changes")).map(([url]) => url);
  };

  it("asks for the company's own ticker", async () => {
    expect(await opened(company({}))).toEqual(["/api/earnings-changes?ticker=RBLX"]);
    screen.getByTestId("drawer-earnings-changes");
  });

  it("does not ask for a subsidiary that carries its parent's ticker", async () => {
    const owner = { id: "o", role: "controlling" as const, stake_pct: 100, since: null, until: null, source_url: null, entity: { id: "p", canonical_name: "Take-Two Interactive" } };
    expect(await opened(company({ canonical_name: "Zynga", ticker: "TTWO", owners: [owner] }))).toEqual([]);
    expect(screen.queryByTestId("drawer-earnings-changes")).toBeNull();
  });
});
