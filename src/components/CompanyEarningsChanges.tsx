"use client";

/** Fetches what this reader may see of a company's earnings comparison. The server decides (decision 031). */

import { useEffect, useState } from "react";
import EarningsChanges from "@/components/EarningsChanges";
import type { EarningsAnswer } from "@/lib/earnings-changes";

export default function CompanyEarningsChanges({ ticker }: { ticker: string }) {
  const [answer, setAnswer] = useState<EarningsAnswer | null>(null);

  useEffect(() => {
    let current = true;
    setAnswer(null);
    fetch(`/api/earnings-changes?ticker=${encodeURIComponent(ticker)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (current) setAnswer(data);
      })
      .catch(() => {
        /* most companies have none, so a failure shows nothing */
      });
    return () => {
      current = false;
    };
  }, [ticker]);

  if (!answer?.comparison) return null;
  return (
    <EarningsChanges
      key={`${ticker} ${answer.comparison.current.date}`}
      comparison={answer.comparison}
      locked={answer.locked}
    />
  );
}
