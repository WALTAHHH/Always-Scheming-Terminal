"use client";

/**
 * Interests card (spec §7 E2 extract, §7 R6 autosave).
 *
 * The /profile "Interests" section: the shared TagPicker plus the save-status
 * line. E2 extracted the markup out of `app/profile/page.tsx`; R6 moves the
 * save itself into this card via the shared save primitive (spec §3).
 *
 * Save model (spec §3, R6): a chip add/remove commits **immediately** — the
 * picker can only produce catalogue values, so there is no invalid intermediate
 * state to debounce. `useSaveField` serialises the writes (latest value wins),
 * rolls back to the last server-confirmed selection on failure (keeping the
 * attempted value behind Retry), and offers a 5 s **Undo** that re-commits the
 * previous selection — which is exactly the "Undo on remove" the spec asks for.
 *
 * The write itself stays in the page: this component receives the
 * server-confirmed selection (`initialValue`) and a `save` callback, so the
 * network call is still owned by the page's P0-1 guard.
 */

import ProfileCard from "./ProfileCard";
import TagPicker from "@/components/TagPicker";
import SaveStatus from "./SaveStatus";
import { useSaveField } from "./useSaveField";

export interface InterestsCardProps {
  /**
   * Server-confirmed interests from the preferences GET. Adopted once, when the
   * load resolves; the card owns the value from then on.
   */
  initialValue: string[];
  /**
   * Persist the full selection. Resolve on success (the PATCH returns no echoed
   * value), reject to trigger rollback + Retry.
   */
  save: (next: string[]) => Promise<string[] | void>;
  /** P0-1: true while writes are gated off (load failed) — the picker is inert. */
  writesDisabled: boolean;
}

export default function InterestsCard({
  initialValue,
  save,
  writesDisabled,
}: InterestsCardProps) {
  const field = useSaveField({
    initialValue,
    save,
    mode: "auto",
    enabled: !writesDisabled,
  });

  return (
    <ProfileCard title="Interests">
      {/* P2-6: the old helper told the user the tags were listed "below", but
          the picker shows no list until it is focused. Point at the real
          controls: the search field and the "Browse all tags" button. */}
      <p className="text-sm text-ast-muted mb-4">
        Topics you care about — type to search the tag list, or browse all tags.
      </p>

      <div
        aria-disabled={writesDisabled}
        data-testid="interests-controls"
        className={writesDisabled ? "opacity-50 pointer-events-none" : undefined}
      >
        <TagPicker selected={field.value} onChange={field.setValue} />
      </div>

      <div className="mt-3">
        <SaveStatus
          status={field.status}
          dirty={field.dirty}
          canUndo={field.canUndo}
          canRetry={field.canRetry}
          faded={field.faded}
          onUndo={field.undo}
          onRetry={field.retry}
          disabled={writesDisabled}
        />
      </div>
    </ProfileCard>
  );
}
