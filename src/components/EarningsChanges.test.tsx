/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import EarningsChanges from "./EarningsChanges";
import { DrawerContent } from "./CompanyDrawer";
import { COMPARED_TICKERS, earningsComparisonFor } from "@/lib/earnings-changes";
import type { EntityData } from "@/lib/entity-client";

afterEach(cleanup);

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
const drawer = (c: EntityData) =>
  renderToString(<DrawerContent companyName={c.canonical_name} companyData={c} onClose={() => {}} />);

describe("earnings comparisons", () => {
  it("covers the five trial companies, by ticker in any case", () => {
    expect(COMPARED_TICKERS).toEqual(["RBLX", "TTWO", "U", "PLTK", "NTES"]);
    expect(earningsComparisonFor("rblx")?.document).toBe("shareholder letter");
    expect(earningsComparisonFor("EA")).toBeNull();
    expect(earningsComparisonFor("constructor")).toBeNull();
    expect(earningsComparisonFor(null)).toBeNull();
  });

  it.each(COMPARED_TICKERS)("%s compares an older document with a newer one, over https", (ticker) => {
    const c = earningsComparisonFor(ticker)!;
    expect(c.previous.date < c.current.date).toBe(true);
    for (const d of [c.previous, c.current]) expect(new URL(d.url).protocol).toBe("https:");
    expect(new Set(c.changes.map((x) => x.title)).size).toBe(c.changes.length);
  });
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
  it("shows for Roblox and not for a company without a comparison", () => {
    expect(drawer(company({}))).toContain("drawer-earnings-changes");
    expect(drawer(company({ canonical_name: "Electronic Arts", ticker: "EA" }))).not.toContain("drawer-earnings-changes");
  });

  it("does not show on a subsidiary that carries its parent's ticker", () => {
    const owner = { id: "o", role: "controlling" as const, stake_pct: 100, since: null, until: null, source_url: null, entity: { id: "p", canonical_name: "Take-Two Interactive" } };
    expect(drawer(company({ canonical_name: "Zynga", ticker: "TTWO", owners: [owner] }))).not.toContain("drawer-earnings-changes");
  });
});
