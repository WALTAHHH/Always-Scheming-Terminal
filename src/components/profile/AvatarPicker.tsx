"use client";

/**
 * The avatar on the /profile "Identity" card: the person's initials, or one of
 * a few plain icons (decision 059). Saves on click like the other autosave
 * controls, with the shared Saving / Saved · Undo / Retry line.
 */

import { AvatarIcon } from "@/components/AvatarIcon";
import { AVATAR_ICONS, type AvatarIconId } from "@/lib/avatar-icons";
import SaveStatus from "./SaveStatus";
import type { SaveField } from "./useSaveField";
import { FIELD_LABEL } from "./styles";

export interface AvatarPickerProps {
  /** The picked icon; null is initials. */
  avatar: SaveField<AvatarIconId | null>;
  initials: string;
  writesDisabled: boolean;
}

const CIRCLE =
  "rounded-full flex items-center justify-center font-mono font-semibold";

export default function AvatarPicker({ avatar, initials, writesDisabled }: AvatarPickerProps) {
  const options = [{ id: null, label: "Initials" }, ...AVATAR_ICONS];

  return (
    <div className="flex items-start gap-4 mb-4">
      <div
        className={`${CIRCLE} w-12 h-12 sm:w-14 sm:h-14 shrink-0 bg-ast-accent/20 border-2 border-ast-accent/40 text-ast-accent text-base`}
        data-testid="avatar-preview"
      >
        {avatar.value ? <AvatarIcon id={avatar.value} className="w-6 h-6 sm:w-7 sm:h-7" /> : initials}
      </div>
      <fieldset className="flex-1 min-w-0" disabled={writesDisabled} aria-disabled={writesDisabled}>
        <legend className={FIELD_LABEL}>Avatar</legend>
        <div className="flex flex-wrap gap-2">
          {options.map(({ id, label }) => (
            <label
              key={label}
              title={label}
              className={`relative ${writesDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="avatar-icon"
                value={id ?? "initials"}
                aria-label={label}
                checked={avatar.value === id}
                onChange={() => avatar.setValue(id)}
                className="peer sr-only"
              />
              <span
                className={`${CIRCLE} w-9 h-9 border border-ast-border text-xs text-ast-muted transition-colors hover:text-ast-text peer-checked:border-ast-accent peer-checked:bg-ast-accent/15 peer-checked:text-ast-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ast-accent`}
              >
                {id ? <AvatarIcon id={id} className="w-5 h-5" /> : initials}
              </span>
            </label>
          ))}
        </div>
        <SaveStatus
          status={avatar.status}
          canUndo={avatar.canUndo}
          canRetry={avatar.canRetry}
          faded={avatar.faded}
          onUndo={avatar.undo}
          onRetry={avatar.retry}
          disabled={writesDisabled}
          className="mt-2"
        />
      </fieldset>
    </div>
  );
}
