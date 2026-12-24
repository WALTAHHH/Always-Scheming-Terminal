"use client";

import { useEffect, useState } from "react";
import { CompanyTray } from "@/components/CompanyTray";
import { CompanyTrayBoundary } from "@/components/ErrorBoundary";
import type { FeedItem } from "@/lib/database.types";

const WIDE = "(min-width: 1024px)";

/** The sortable table on wide screens, the phone list below 1024px. */
export function CompaniesView({ items }: { items: FeedItem[] }) {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  if (wide === null) return <p className="px-3 py-4 text-xs text-ast-muted animate-pulse">Loading companies…</p>;
  return (
    <CompanyTrayBoundary>
      <CompanyTray items={items} variant={wide ? "table" : "list"} />
    </CompanyTrayBoundary>
  );
}
