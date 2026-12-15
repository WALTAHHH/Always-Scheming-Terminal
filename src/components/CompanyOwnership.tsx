"use client";

/**
 * "Owned by" / "Owns" lines in the company drawer header (migration 033).
 * Each name opens that company's drawer. A long list of holdings (Tencent)
 * shows the first few with a "+N more" toggle.
 */

import { useState } from "react";
import { currentLinks, describeLink, type OwnershipLink } from "@/lib/ownership";

const HOLDINGS_SHOWN = 6;

export interface CompanyOwnershipProps {
  owners?: OwnershipLink[];
  holdings?: OwnershipLink[];
  onOpen: (name: string) => void;
}

export default function CompanyOwnership({ owners, holdings, onOpen }: CompanyOwnershipProps) {
  const [allHoldings, setAllHoldings] = useState(false);
  const nowOwners = currentLinks(owners);
  const formerOwners = (owners ?? []).filter((l) => l.until);
  const nowHoldings = currentLinks(holdings);
  if (nowOwners.length === 0 && formerOwners.length === 0 && nowHoldings.length === 0) return null;

  const shownHoldings = allHoldings ? nowHoldings : nowHoldings.slice(0, HOLDINGS_SHOWN);
  const hidden = nowHoldings.length - shownHoldings.length;

  return (
    <dl className="mt-1.5 space-y-0.5 text-xs" data-testid="drawer-ownership">
      {nowOwners.length > 0 && <Line label="Owned by" links={nowOwners} onOpen={onOpen} />}
      {formerOwners.length > 0 && <Line label="Formerly" links={formerOwners} onOpen={onOpen} />}
      {nowHoldings.length > 0 && (
        <Line label="Owns" links={shownHoldings} onOpen={onOpen}>
          {hidden > 0 && (
            <button type="button" onClick={() => setAllHoldings(true)} className="text-ast-accent hover:underline">
              +{hidden} more
            </button>
          )}
        </Line>
      )}
    </dl>
  );
}

function Line({
  label,
  links,
  onOpen,
  children,
}: {
  label: string;
  links: OwnershipLink[];
  onOpen: (name: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5">
      <dt className="text-ast-muted">{label}</dt>
      <dd className="contents">
        {links.map((l, i) => (
          <span key={l.id} className="whitespace-nowrap">
            <button
              type="button"
              onClick={() => onOpen(l.entity.canonical_name)}
              className="text-ast-text hover:text-ast-accent hover:underline"
            >
              {l.entity.canonical_name}
            </button>
            <span className="text-ast-muted"> ({describeLink(l)})</span>
            {i < links.length - 1 || children ? <span className="text-ast-muted"> ·</span> : null}
          </span>
        ))}
        {children}
      </dd>
    </div>
  );
}
