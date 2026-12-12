"use client";

/**
 * E2 — `SegmentsCard` (spec §7 E2, IA §2 "Industry segments").
 *
 * The /profile "Entity Segments" section: the checkbox list of industry
 * segments and the explicit "Save preferences" trigger (issue #112 — the save
 * model is deliberately NOT autosave; keep the button).
 *
 * Pure presentational extraction of the markup that used to live inline in
 * `app/profile/page.tsx` — no behaviour change. The selection, the dirty flag
 * and the toggle/save handlers stay in the page; this component receives
 * values + callbacks as props. The segment catalogue (`SEGMENTS`) moves here
 * with the markup, since only this card renders it.
 */

import ProfileCard from "./ProfileCard";

// 9 segments from company-list-v1.md
const SEGMENTS = [
  { name: 'Platform Holders & Big Tech', description: 'Microsoft (Xbox), Sony (PlayStation), Nintendo, Apple, Google, Meta, Valve, Epic, Roblox' },
  { name: 'Major Western Publishers', description: 'EA, Take-Two, Ubisoft, Embracer, CD Projekt, Devolver' },
  { name: 'Major Asian Publishers', description: 'Tencent, NetEase, Nexon, Krafton, Bandai Namco, Capcom, Square Enix, Sega, miHoYo, Sea Limited' },
  { name: 'Mobile-First / F2P Specialists', description: 'Supercell, AppLovin, Scopely, Scopely Explore, Dream Games, Voodoo' },
  { name: 'PC/Console Studios & Indies', description: 'Larian, Annapurna, Riot, FromSoftware, Activision Blizzard, Bethesda, Bungie' },
  { name: 'Mid-Market / European Publishers', description: 'Paradox, Keywords Studios, Team17, Warner Bros Games, Frontier, Embracer labels' },
  { name: 'Infrastructure / Middleware / Services', description: 'Unity, Discord, Xsolla, Overwolf, ironSource, Twitch, Niantic Spatial' },
  { name: 'Investment / Holding / Corporate', description: 'Savvy Games Group, Kadokawa, tencent holding stakes, private equity' },
];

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
  return (
    <ProfileCard title="Entity Segments">
      <p className="text-sm text-ast-muted mb-4">
        Industry segments you want to follow
      </p>

      <div className="space-y-2">
        {SEGMENTS.map((segment) => (
          <label
            key={segment.name}
            className="flex items-center gap-3 p-2 hover:bg-ast-bg/50 rounded cursor-pointer"
          >
            <input
              type="checkbox"
              checked={segments.includes(segment.name)}
              onChange={() => onToggle(segment.name)}
              disabled={writesDisabled}
              aria-disabled={writesDisabled}
              className="w-4 h-4 rounded border-ast-border text-ast-accent focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <div className="flex-1">
              <div className="text-sm text-ast-text">{segment.name}</div>
              <div className="text-xs text-ast-muted">{segment.description}</div>
            </div>
          </label>
        ))}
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
          className="px-4 py-2 bg-ast-accent text-ast-bg rounded font-medium hover:bg-ast-accent/90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {status === "saving" ? "Saving..." : "Save preferences"}
        </button>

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
        {status === "idle" && dirty && (
          <span className="text-sm text-ast-muted">
            Unsaved changes
          </span>
        )}
      </div>
    </ProfileCard>
  );
}
