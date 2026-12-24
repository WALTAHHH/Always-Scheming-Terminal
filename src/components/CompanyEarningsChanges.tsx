"use client";

/**
 * Picks the comparison to show for a company: the newest published one, or the
 * hand-written one in code when that is newer or nothing is published.
 */

import { useEffect, useState } from "react";
import EarningsChanges from "@/components/EarningsChanges";
import { earningsComparisonFor, type EarningsComparison } from "@/lib/earnings-changes";

export default function CompanyEarningsChanges({ ticker }: { ticker: string }) {
  const [published, setPublished] = useState<EarningsComparison | null>(null);

  useEffect(() => {
    let current = true;
    setPublished(null);
    fetch(`/api/earnings-changes?ticker=${encodeURIComponent(ticker)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (current && data?.comparison) setPublished(data.comparison as EarningsComparison);
      })
      .catch(() => {
        /* the hand-written comparison, if any, stays */
      });
    return () => {
      current = false;
    };
  }, [ticker]);

  const written = earningsComparisonFor(ticker);
  const comparison = published && (!written || published.current.date >= written.current.date) ? published : written;
  return comparison ? <EarningsChanges key={`${ticker} ${comparison.current.date}`} comparison={comparison} /> : null;
}
