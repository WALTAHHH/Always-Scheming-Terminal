/**
 * Which side of the desktop home page the feed sits on. "feed-left" (the
 * default) puts the feed on the left and signals on the right; "signals-left"
 * swaps them. Kept in this browser's localStorage, like the theme and ticker
 * speed, so it applies at once and needs no account write.
 */

export type PanelSide = "feed-left" | "signals-left";

export const PANEL_SIDES: { value: PanelSide; label: string }[] = [
  { value: "feed-left", label: "Feed left" },
  { value: "signals-left", label: "Signals left" },
];

export const DEFAULT_PANEL_SIDE: PanelSide = "feed-left";
export const PANEL_SIDE_KEY = "ast.layout.side";

export function parsePanelSide(value: string | null | undefined): PanelSide {
  return value === "signals-left" ? "signals-left" : DEFAULT_PANEL_SIDE;
}

export function otherSide(side: PanelSide): PanelSide {
  return side === "feed-left" ? "signals-left" : "feed-left";
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readPanelSide(store: StorageLike | null = storage()): PanelSide {
  try {
    return parsePanelSide(store?.getItem(PANEL_SIDE_KEY));
  } catch {
    return DEFAULT_PANEL_SIDE;
  }
}

export function writePanelSide(side: PanelSide, store: StorageLike | null = storage()): void {
  try {
    store?.setItem(PANEL_SIDE_KEY, side);
  } catch {
    // Storage may be unavailable (private mode); the choice still applies now.
  }
}
