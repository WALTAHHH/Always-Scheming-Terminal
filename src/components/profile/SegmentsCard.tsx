"use client";

/**
 * R2 — `SegmentsCard` (spec §5 + §7 R2, issue #33).
 *
 * The /profile "Entity Segments" section: a 2-column grid of segment cards,
 * each showing the label, a one-line definition and DB-derived "e.g." examples,
 * plus the explicit "Save preferences" trigger (issue #112 — the save model is
 * deliberately NOT autosave; keep the button).
 *
 * Data sources (spec §5 "Data-source question", hybrid):
 *  - The segment catalogue (id/label/definition) is product copy and lives in
 *    `src/lib/segments.ts` — the single source of truth. This card imports it;
 *    it does NOT hold a second copy (the old inline `SEGMENTS` array is gone).
 *  - The "e.g." examples are derived from the DB at runtime
 *    (`entities where segment = <entitySegment> order by market_cap_b desc`)
 *    so they can never drift from membership. There is no hard-coded company
 *    roster any more.
 *
 * Selection state, the dirty flag and the toggle/save handlers stay in the
 * page and arrive as props (unchanged from E2).
 */

import { useEffect, useMemo, useState } from "react";
import ProfileCard from "./ProfileCard";
import { CHOICE_INPUT } from "./styles";
import { SEGMENTS, displayIdForEntitySegment } from "@/lib/segments";
import { createAuthBrowserClient } from "@/lib/supabase";

/** Rows pulled per load, grouped client-side (entities is a small ~77-row table). */
const EXAMPLE_FETCH_LIMIT = 500;
/** Examples kept per segment from the DB. */
const EXAMPLE_LIMIT = 6;
/** Examples shown inline before the "+N more" disclosure. */
const EXAMPLE_SHOWN = 3;

export interface SegmentsCardProps {
  /** Currently selected segment names (local, possibly unsaved). */
  segments: string[];
  /** True when the local selection differs from what is persisted. */
  dirty: boolean;
  /** Save state of the explicit segment save. */
  status: "idle" | "saving" | "saved" | "error";
  /** P0-1: true while writes are gated off (load failed) — every control is inert. */
  writesDisabled: boolean;
  /** Fired when a segment checkbox is toggled. */
  onToggle: (segmentName: string) => void;
  /** Fired by the explicit "Save preferences" button. */
  onSave: () => void;
}

export default function SegmentsCard({
  segments,
  dirty,
  status,
  writesDisabled,
  onToggle,
  onSave,
}: SegmentsCardProps) {
  // P1-8: createAuthBrowserClient() returns a new client per call, so memoise.
  const supabase = useMemo(() => createAuthBrowserClient(), []);
  // segment id → example company names, most valuable first.
  const [examples, setExamples] = useState<Record<string, string[]>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from("entities")
          .select("canonical_name, segment, market_cap_b")
          .order("market_cap_b", { ascending: false, nullsFirst: false })
          .limit(EXAMPLE_FETCH_LIMIT);
        if (cancelled || !data) return;

        const grouped: Record<string, string[]> = {};
        for (const row of data) {
          const id = displayIdForEntitySegment(row.segment);
          if (!id) continue; // unknown/legacy membership value — ignore.
          const list = (grouped[id] ??= []);
          if (list.length < EXAMPLE_LIMIT) list.push(row.canonical_name);
        }
        setExamples(grouped);
      } catch {
        // Examples are decorative; a failed lookup must never break the card.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return (
    <ProfileCard title="Entity Segments">
      <p className="text-sm text-ast-muted mb-4">
        Pick the groups you want to follow. They shape your digest and the
        default feed filter.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {SEGMENTS.map((segment) => {
          const names = examples[segment.id] ?? [];
          const shown = names.slice(0, EXAMPLE_SHOWN);
          const more = names.length - shown.length;
          return (
            <label
              key={segment.id}
              className={`flex items-start gap-3 p-3 border rounded hover:bg-ast-bg/50 cursor-pointer focus-within:ring-1 focus-within:ring-ast-accent transition-colors ${
                segments.includes(segment.id)
                  ? "border-ast-accent/60 bg-ast-accent/5"
                  : "border-ast-border"
              }`}
            >
              <input
                type="checkbox"
                checked={segments.includes(segment.id)}
                onChange={() => onToggle(segment.id)}
                disabled={writesDisabled}
                aria-disabled={writesDisabled}
                className={`mt-0.5 w-4 h-4 shrink-0 ${CHOICE_INPUT} disabled:opacity-50 disabled:cursor-not-allowed`}
              />
              <div className="flex-1">
                <div className="text-xs font-semibold text-ast-text">
                  {segment.label}
                </div>
                <div className="text-[11px] leading-snug text-ast-muted mt-0.5">
                  {segment.definition}
                </div>
                {shown.length > 0 && (
                  <div className="text-[11px] text-ast-muted mt-1">
                    e.g. {shown.join(", ")}
                    {more > 0 ? ` +${more} more` : ""}
                  </div>
                )}
              </div>
            </label>
          );
        })}
      </div>

      {/* Explicit save trigger for segments (issue #112).
          Kept as an explicit button (do not change the save model).
          Rendered in normal flow directly under the segment list —
          deliberately NOT sticky/positioned — so it can never overlay
          the first segment row on desktop or mobile. */}
      <div className="mt-4 pt-4 border-t border-ast-border flex items-center gap-3">
        <button
          onClick={onSave}
          disabled={!dirty || status === "saving" || writesDisabled}
          aria-disabled={!dirty || status === "saving" || writesDisabled}
          className="px-4 py-2 rounded border border-ast-accent bg-ast-accent text-ast-bg text-xs font-mono font-semibold uppercase tracking-wider hover:bg-ast-accent/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-ast-bg disabled:bg-transparent disabled:border-ast-border disabled:text-ast-muted disabled:cursor-not-allowed"
        >
          {status === "saving" ? "Saving..." : "Save preferences"}
        </button>

        {status === "saved" && (
          <span className="text-xs text-ast-accent" role="status">
            ✓ Saved
          </span>
        )}
        {status === "error" && (
          <span className="text-xs text-red-400" role="alert">
            Failed to save — try again
          </span>
        )}
        {status === "idle" && dirty && (
          <span className="text-xs text-ast-muted">
            Unsaved changes
          </span>
        )}
      </div>
    </ProfileCard>
  );
}
