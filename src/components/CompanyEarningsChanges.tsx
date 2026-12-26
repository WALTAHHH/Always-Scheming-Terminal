"use client";

/** Fetches what this reader may see of a company's earnings comparison. The server decides (decision 031). */

import { useEffect, useState } from "react";
import EarningsChanges from "@/components/EarningsChanges";
import { useAccount } from "@/components/useAccount";
import { cutForFree, type EarningsAnswer } from "@/lib/earnings-changes";

/** Lets an admin, who gets everything, look at what a free reader gets. */
function AdminView({ asFree, onChange }: { asFree: boolean; onChange: (asFree: boolean) => void }) {
  const { isAdmin } = useAccount();
  if (!isAdmin) return null;
  return (
    <p className="mb-3 text-xs text-ast-muted">
      Admin: showing what {asFree ? "free" : "Pro"} readers get.{asFree && " Get Pro is switched off here."}{" "}
      <button type="button" onClick={() => onChange(!asFree)} className="text-ast-accent hover:underline">
        {asFree ? "Show Pro view" : "Show free view"}
      </button>
    </p>
  );
}

export default function CompanyEarningsChanges({ ticker }: { ticker: string }) {
  const [answer, setAnswer] = useState<EarningsAnswer | null>(null);
  const [asFree, setAsFree] = useState(false);

  useEffect(() => {
    let current = true;
    setAnswer(null);
    setAsFree(false);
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
  // The same cut the server makes, on an answer this reader already has in full.
  const preview = asFree && !answer.locked;
  const shown = preview ? cutForFree(answer.comparison) : answer;
  return (
    <EarningsChanges
      key={`${ticker} ${answer.comparison.current.date}`}
      comparison={shown.comparison ?? answer.comparison}
      locked={shown.locked}
      preview={preview}
      // Someone the server cut the answer for is not an admin, so nothing to switch.
      note={answer.locked ? null : <AdminView asFree={asFree} onChange={setAsFree} />}
    />
  );
}
