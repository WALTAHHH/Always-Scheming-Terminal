import type { SortKey } from "@/lib/companies-list";

/** The sort on screen: `reversed` flips a key's usual direction (A to Z for names, highest first for numbers). */
export interface SortState {
  sort: SortKey;
  reversed: boolean;
  /** Picking the key already in use flips its direction. */
  onSort: (key: SortKey) => void;
}

export function isAscending(key: SortKey, reversed: boolean): boolean {
  return (key === "name") !== reversed;
}

/** "A to Z", "Highest first" and their opposites. */
export function directionLabel(key: SortKey, reversed: boolean): string {
  if (key === "name") return reversed ? "Z to A" : "A to Z";
  return reversed ? "Lowest first" : "Highest first";
}

/** A column heading that sorts: every one carries an arrow, so it reads as a control. */
export function SortButton({
  label,
  sortKey,
  sort,
  reversed,
  onSort,
  className = "",
}: SortState & { label: string; sortKey: SortKey; className?: string }) {
  const on = sort === sortKey;
  const next = directionLabel(sortKey, on ? !reversed : false);
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      title={`Sort: ${next}`}
      className={`group uppercase tracking-wider cursor-pointer ${on ? "text-ast-accent" : "hover:text-ast-text"} ${className}`}
    >
      {label}
      <span aria-hidden="true" className={on ? "" : "opacity-60 group-hover:opacity-100"}>
        {on ? (isAscending(sortKey, reversed) ? " ↑" : " ↓") : " ↕"}
      </span>
    </button>
  );
}
