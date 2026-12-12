"use client";

/**
 * E2 — `InterestsCard` (spec §7 E2, IA §2 "Interests").
 *
 * The /profile "Interests" section: the shared TagPicker plus the inline
 * save-status line (Saving… / ✓ Saved / Failed to save).
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The selected interests, the
 * save status and the PATCH handler stay in the page; this component receives
 * values + callbacks as props.
 */

import ProfileCard from "./ProfileCard";
import TagPicker from "@/components/TagPicker";

export interface InterestsCardProps {
  /** Currently selected interests (the TagPicker's value). */
  interests: string[];
  /** Save state of the last interest commit. */
  status: "idle" | "saving" | "saved" | "error";
  /** P0-1: true while writes are gated off (load failed) — the picker is inert. */
  writesDisabled: boolean;
  /** Fired with the next full selection when the picker changes. */
  onChange: (next: string[]) => void;
}

export default function InterestsCard({
  interests,
  status,
  writesDisabled,
  onChange,
}: InterestsCardProps) {
  return (
    <ProfileCard title="Interests">
      <p className="text-sm text-ast-muted mb-4">
        Topics you care about — pick from the existing tags below.
      </p>

      <div
        aria-disabled={writesDisabled}
        data-testid="interests-controls"
        className={writesDisabled ? "opacity-50 pointer-events-none" : undefined}
      >
        <TagPicker selected={interests} onChange={onChange} />
      </div>

      <div className="mt-3 flex items-center gap-3" aria-live="polite">
        {status === "saving" && (
          <span className="text-sm text-ast-muted">Saving…</span>
        )}
        {status === "saved" && (
          <span className="text-sm text-ast-accent" role="status">
            ✓ Saved
          </span>
        )}
        {status === "error" && (
          <span className="text-sm text-red-400" role="alert">
            Failed to save — try again
          </span>
        )}
      </div>
    </ProfileCard>
  );
}
