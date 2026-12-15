/// <reference types="vitest" />
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import CompanyOwnership from "./CompanyOwnership";
import { DrawerContent } from "./CompanyDrawer";
import type { OwnershipLink } from "@/lib/ownership";
import type { EntityData } from "@/lib/entity-client";

afterEach(cleanup);

const link = (name: string, over: Partial<OwnershipLink> = {}): OwnershipLink => ({
  id: name,
  role: "co-owner",
  stake_pct: null,
  since: null,
  until: null,
  source_url: null,
  entity: { id: name, canonical_name: name },
  ...over,
});

describe("CompanyOwnership", () => {
  it("shows both co-owners of Jagex and opens one on click", () => {
    const onOpen = vi.fn();
    render(
      <CompanyOwnership
        owners={[link("CVC Capital Partners", { since: "2024-04-30" }), link("Haveli Investments"), link("Carlyle", { role: "controlling", until: "2024-04-30" })]}
        onOpen={onOpen}
      />
    );
    const box = screen.getByTestId("drawer-ownership");
    expect(box.textContent).toContain("Owned by");
    expect(box.textContent).toContain("CVC Capital Partners (co-owner, since 2024)");
    expect(box.textContent).toContain("Formerly");
    expect(box.textContent).toContain("Carlyle (parent, until 2024)");
    fireEvent.click(screen.getByRole("button", { name: "Haveli Investments" }));
    expect(onOpen).toHaveBeenCalledWith("Haveli Investments");
  });

  it("shows six holdings, then +N more", () => {
    const many = Array.from({ length: 9 }, (_, i) => link(`Studio ${i + 1}`, { role: "minority" }));
    render(<CompanyOwnership holdings={many} onOpen={() => {}} />);
    expect(screen.queryByRole("button", { name: "Studio 7" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+3 more" }));
    expect(screen.getByRole("button", { name: "Studio 9" })).toBeTruthy();
  });

  it("renders nothing when there is no ownership", () => {
    const { container } = render(<CompanyOwnership owners={[]} holdings={[]} onOpen={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("drawer subsidiary note", () => {
  const twitch: EntityData = {
    id: "t",
    canonical_name: "Twitch",
    entity_type: "company",
    ticker: null,
    exchange: null,
    is_public: false,
    parent_id: null,
    description: null,
    ir_url: null,
    sec_url: null,
    segment: null,
    market_cap_b: null,
    entity_aliases: [],
    owners: [link("Amazon", { role: "controlling" })],
  };

  it("comes from the controlling owner, not parent_id", () => {
    const html = renderToString(<DrawerContent companyName="Twitch" companyData={twitch} onClose={() => {}} />);
    expect(html).toContain("Subsidiary of");
    expect(html).toContain("Amazon");
  });

  it("is absent for co-owners only", () => {
    const jagex = { ...twitch, canonical_name: "Jagex", owners: [link("CVC Capital Partners")], parent_id: "legacy" };
    const html = renderToString(<DrawerContent companyName="Jagex" companyData={jagex} onClose={() => {}} />);
    expect(html).not.toContain("Subsidiary of");
    expect(html).toContain("CVC Capital Partners");
  });
});
