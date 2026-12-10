"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createAuthBrowserClient } from "@/lib/supabase";
import { Profile, UserPreferences } from "@/lib/database.types";
import {
  fetchWatchlist,
  unwatchEntity,
  type WatchlistEntry,
} from "@/lib/watchlist";
import TagPicker from "@/components/TagPicker";
import { Header } from "@/components/Header";
import ProfileNav from "@/components/profile/ProfileNav";
import {
  getInitialLoadState,
  isLoadablePreferencesPayload,
  LoadErrorBanner,
  type LoadState,
} from "./load-state";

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

// Default watchlist alert threshold (spec §2.3 + Matt's decision: 0.75, not 0.65).
// Mirrors the DB default on user_preferences.watchlist_min_score.
const DEFAULT_WATCHLIST_MIN_SCORE = 0.75;

// Exact empty-state copy for the Following section (spec §5.4). Kept as a
// literal constant so source-assertion/copy tests can match it verbatim.
const FOLLOWING_EMPTY_STATE =
  "You're not watching any companies yet. Open any company from the feed and tap ★ Watch.";

// Fallback label when an entity row cannot be resolved (deleted, or the detail
// lookup failed). The raw entity_id must never reach the UI — a UUID tells the
// user nothing and looks like a bug.
const UNKNOWN_COMPANY = "Unknown company";

// P0-1: writes are only ever allowed once the preferences GET has succeeded.
//   'loading' — request in flight; render the loading UI, no controls.
//   'ready'   — preferences loaded; every control may write.
//   'error'   — request failed (network throw, non-OK status, or a body with no
//               `preferences` object); render read-only + the Retry banner so a
//               later edit can never PATCH empty defaults over the real data.
// §6c: page-level loading skeleton — a header bar + 5 card shells, matching
// the admin `animate-pulse` pattern. Replaces the centred "Loading..." text.
function ProfileSkeleton() {
  return (
    <div data-testid="profile-skeleton" aria-hidden="true" className="animate-pulse">
      <div className="mb-6 h-7 w-40 rounded bg-ast-surface" />
      <div className="space-y-6">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="rounded-lg border border-ast-border bg-ast-surface p-6">
            <div className="mb-4 h-4 w-32 rounded bg-ast-bg" />
            <div className="mb-2 h-3 w-3/4 rounded bg-ast-bg/70" />
            <div className="h-3 w-1/2 rounded bg-ast-bg/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const router = useRouter();
  // P1-8/S6: createAuthBrowserClient() returns a new client on every call, so
  // calling it in the render body churned the load effect's `[router, supabase]`
  // dependency every render (a refetch loop). Memoise it so the client (and the
  // effect) stay stable across re-renders.
  const supabase = useMemo(() => createAuthBrowserClient(), []);

  // P0-1: gate every write on a successful load.
  const [loadState, setLoadState] = useState<LoadState>(getInitialLoadState);
  // Bumped by the banner's Retry button to re-run the load effect.
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [email, setEmail] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);

  // Form state
  const [displayName, setDisplayName] = useState("");
  const [interests, setInterests] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);
  // Interest save state (mirrors the segments/notification patterns).
  const [interestsStatus, setInterestsStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  // Segment save state (issue #112): explicit Save button + dirty tracking.
  // The checkbox list autosaved silently before, so users had no visible
  // trigger or confirmation that their selection was persisted.
  const [savedSegments, setSavedSegments] = useState<string[]>([]);
  const [segmentStatus, setSegmentStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  // Following / notification preferences (spec §5.4–§5.5).
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [unwatching, setUnwatching] = useState<string | null>(null);
  const [unwatchError, setUnwatchError] = useState<string | null>(null);
  // Full notification_prefs blob, round-tripped so we don't clobber other keys.
  const [notificationPrefs, setNotificationPrefs] = useState<
    Record<string, unknown>
  >({});
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [minScore, setMinScore] = useState(DEFAULT_WATCHLIST_MIN_SCORE);
  const [prefsStatus, setPrefsStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  // Only a fully-loaded page may mutate server state. Every write handler checks
  // this first (defence in depth) and every control renders disabled when it is
  // false, so a failed load can never PATCH empty defaults over real data.
  const writesDisabled = loadState !== "ready";

  useEffect(() => {
    const fetchData = async () => {
      setLoadState("loading");

      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        router.push("/auth/login");
        return;
      }

      setEmail(session.user.email || "");

      try {
        const response = await fetch("/api/user/preferences");

        // A non-OK response (401/403/500/…) must surface as an error state, not
        // silently leave the page on empty defaults.
        if (!response.ok) {
          throw new Error(`Failed to load preferences (${response.status})`);
        }

        const data = await response.json();

        // Treat a body without a `preferences` object as an error. An *empty*
        // preferences object (new user) is valid and loads as 'ready'.
        if (!isLoadablePreferencesPayload(data)) {
          throw new Error("Malformed preferences response");
        }

        const prefs = data.preferences;
        setProfile(data.profile ?? null);
        setPreferences(prefs as UserPreferences);
        setDisplayName(data.profile?.display_name || "");
        setInterests(Array.isArray(prefs.interests) ? (prefs.interests as string[]) : []);
        setSegments(Array.isArray(prefs.segments) ? (prefs.segments as string[]) : []);
        setSavedSegments(Array.isArray(prefs.segments) ? (prefs.segments as string[]) : []);

        // Hydrate notification preferences (spec §5.5). `watchlist_email` is
        // the single canonical weekly-digest gate — opt-in, so only an
        // explicit `true` shows the toggle ON (matching `isDigestEnabled`).
        // The legacy `digest` key is ignored.
        const blob = (prefs.notification_prefs ?? {}) as Record<string, unknown>;
        setNotificationPrefs(blob);
        setDigestEnabled(blob.watchlist_email === true);
        setMinScore(
          typeof prefs.watchlist_min_score === "number"
            ? (prefs.watchlist_min_score as number)
            : DEFAULT_WATCHLIST_MIN_SCORE
        );

        // Watched entities for the Following list (spec §5.4). Fails soft to [].
        const watched = await fetchWatchlist();
        setWatchlist(watched.data);

        // Success only after prefs hydrated — this is what unlocks writes.
        setLoadState("ready");
      } catch (err) {
        console.error("Failed to load profile preferences", err);
        setLoadState("error");
      }
    };

    fetchData();
    // Supabase client is memoised above and `router` is stable, so this effect
    // runs once (and again only when Retry bumps `reloadKey`) — never on a plain
    // re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, supabase, reloadKey]);

  // Auto-dismiss the "Saved" confirmation after a short delay.
  useEffect(() => {
    if (segmentStatus !== "saved") return;
    const timer = setTimeout(() => setSegmentStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [segmentStatus]);

  // Auto-dismiss the notification-prefs "Saved" confirmation.
  useEffect(() => {
    if (prefsStatus !== "saved") return;
    const timer = setTimeout(() => setPrefsStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [prefsStatus]);

  // Auto-dismiss the interest "Saved" confirmation.
  useEffect(() => {
    if (interestsStatus !== "saved") return;
    const timer = setTimeout(() => setInterestsStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [interestsStatus]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push("/auth/login");
    router.refresh();
  };

  const handleSaveDisplayName = async () => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    setSaving(true);
    try {
      const response = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ display_name: displayName }),
      });

      if (response.ok) {
        setProfile((prev) => prev ? { ...prev, display_name: displayName } : null);
      }
    } catch (err) {
      console.error("Failed to save display name", err);
    } finally {
      setSaving(false);
    }
  };

  // Persist the full interest selection (auto-saved, like before). The picker
  // only produces values that exist in the tag catalogue or that were already
  // saved, so a 400 means the catalogue changed under us — revert and surface it.
  const handleInterestsChange = async (next: string[]) => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    const previous = interests;
    setInterests(next);
    setInterestsStatus("saving");
    try {
      const response = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ interests: next }),
      });
      if (!response.ok) {
        throw new Error(`Failed to save interests (${response.status})`);
      }
      setInterestsStatus("saved");
    } catch (err) {
      console.error("Failed to save interests", err);
      setInterests(previous); // revert the optimistic update
      setInterestsStatus("error");
    }
  };

  // Toggle a segment locally only — the change is persisted when the user
  // clicks "Save preferences" (issue #112). Previously this autosaved with no
  // visible trigger or feedback.
  const handleToggleSegment = (segmentName: string) => {
    if (loadState !== "ready") return;
    setSegments((prev) =>
      prev.includes(segmentName)
        ? prev.filter((s) => s !== segmentName)
        : [...prev, segmentName]
    );
    setSegmentStatus("idle");
  };

  // True when the local segment selection differs from what is persisted.
  const segmentsDirty =
    segments.length !== savedSegments.length ||
    segments.some((s) => !savedSegments.includes(s));

  const handleSaveSegments = async () => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    setSegmentStatus("saving");
    try {
      const response = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments }),
      });

      if (!response.ok) {
        throw new Error(`Failed to save segments (${response.status})`);
      }

      setSavedSegments(segments);
      setSegmentStatus("saved");
    } catch (err) {
      console.error("Failed to save segments", err);
      setSegmentStatus("error");
    }
  };

  const getInitials = (emailOrName: string) => {
    const name = emailOrName.split("@")[0];
    return name.substring(0, 2).toUpperCase();
  };

  // --- Following list (spec §5.4) -----------------------------------------
  // The row stays visible (button disabled, label reads "unfollowing...")
  // until the DELETE settles, so the pending state is actually observable and
  // a failed unfollow needs no revert. Success removes the row.
  const handleUnwatch = async (entityId: string) => {
    if (loadState !== "ready") return;
    setUnwatchError(null);
    setUnwatching(entityId);

    const ok = await unwatchEntity(entityId);
    if (ok) {
      setWatchlist((prev) =>
        prev.filter((entry) => entry.entity_id !== entityId)
      );
    } else {
      setUnwatchError("Couldn't unfollow that company — please try again.");
    }
    setUnwatching(null);
  };

  // --- Notification preferences (spec §5.5) -------------------------------
  // Persist a partial update through the existing PATCH /api/user/preferences.
  const saveNotificationPrefs = async (payload: Record<string, unknown>) => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    setPrefsStatus("saving");
    try {
      const response = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`Failed to save preferences (${response.status})`);
      }
      setPrefsStatus("saved");
    } catch (err) {
      console.error("Failed to save notification preferences", err);
      setPrefsStatus("error");
    }
  };

  // Weekly digest on/off. `watchlist_email` is the single canonical gate read
  // by the fan-out + unsubscribe routes; the legacy `digest` key is dropped
  // from the blob so the UI and the backend can never disagree again.
  const handleToggleDigest = async () => {
    if (loadState !== "ready") return;
    const next = !digestEnabled;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { digest: _legacyDigest, ...rest } = notificationPrefs;
    const nextBlob = { ...rest, watchlist_email: next };
    setDigestEnabled(next);
    setNotificationPrefs(nextBlob);
    await saveNotificationPrefs({ notification_prefs: nextBlob });
  };

  const handleMinScoreChange = async (value: number) => {
    if (loadState !== "ready") return;
    setMinScore(value);
    await saveNotificationPrefs({ watchlist_min_score: value });
  };

  if (loadState === "loading") {
    return (
      <div className="min-h-screen bg-ast-bg">
        <Header />
        <div className="max-w-[976px] mx-auto px-4 pt-8 pb-24 sm:pb-8">
          <ProfileSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ast-bg">
      {/* pb-24 on <640px reserves room for the global FeedbackButton
          (fixed bottom-6 right-6) so the last card (Sign Out) is fully
          reachable at 390px; reclaims the normal 2rem on sm+ where the
          button does not overlap the single column. */}
      <Header />
      <div className="max-w-[976px] mx-auto px-4 pt-8 pb-24 sm:pb-8">
        {loadState === "error" && (
          <LoadErrorBanner onRetry={() => setReloadKey((k) => k + 1)} />
        )}

        <h1 className="text-2xl font-bold text-ast-text mb-6">Profile Settings</h1>

        {/* IA shell (§2): 200px anchor rail (lg+) + 24px gap + 720px content.
            On mobile the rail collapses to a sticky anchor strip. */}
        <div className="lg:flex lg:gap-6">
          <ProfileNav />
          <div className="min-w-0 flex-1 max-w-[720px] space-y-6">
          {/* 1. Identity */}
          <section id="basics" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">Identity</h2>
            
            <div className="flex items-center gap-4 mb-4">
              <div className="w-16 h-16 rounded-full bg-ast-accent/20 border-2 border-ast-accent/40 flex items-center justify-center text-ast-accent text-xl font-semibold">
                {getInitials(displayName || email)}
              </div>
              <div className="flex-1">
                <div className="text-sm text-ast-muted mb-1">Avatar</div>
                <div className="text-xs text-ast-muted">Initials from your name or email</div>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-ast-muted mb-2">
                  Display Name
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={writesDisabled}
                    aria-disabled={writesDisabled}
                    className="flex-1 px-3 py-2 bg-ast-bg border border-ast-border rounded text-ast-text focus:outline-none focus:ring-2 focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
                    placeholder="Your display name"
                  />
                  <button
                    onClick={handleSaveDisplayName}
                    disabled={saving || writesDisabled}
                    aria-disabled={saving || writesDisabled}
                    className="px-4 py-2 bg-ast-accent text-ast-bg rounded font-medium hover:bg-ast-accent/90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {saving ? "Saving..." : "Save"}
                  </button>
                </div>
                {displayName === email.split('@')[0] && (
                  <p className="text-xs text-ast-muted mt-2">
                    Auto-set from your email — feel free to update
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-ast-muted mb-2">
                  Email
                </label>
                <input
                  type="text"
                  value={email}
                  readOnly
                  className="w-full px-3 py-2 bg-ast-bg/50 border border-ast-border rounded text-ast-muted cursor-not-allowed"
                />
              </div>
            </div>
          </section>

          {/* 2. Interests */}
          <section id="interests" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">Interests</h2>
            <p className="text-sm text-ast-muted mb-4">
              Topics you care about — pick from the existing tags below.
            </p>

            <div
              aria-disabled={writesDisabled}
              data-testid="interests-controls"
              className={writesDisabled ? "opacity-50 pointer-events-none" : undefined}
            >
              <TagPicker selected={interests} onChange={handleInterestsChange} />
            </div>

            <div className="mt-3 flex items-center gap-3" aria-live="polite">
              {interestsStatus === "saving" && (
                <span className="text-sm text-ast-muted">Saving…</span>
              )}
              {interestsStatus === "saved" && (
                <span className="text-sm text-ast-accent" role="status">
                  ✓ Saved
                </span>
              )}
              {interestsStatus === "error" && (
                <span className="text-sm text-red-400" role="alert">
                  Failed to save — try again
                </span>
              )}
            </div>
          </section>

          {/* 3. Segments */}
          <section id="segments" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">Entity Segments</h2>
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
                    onChange={() => handleToggleSegment(segment.name)}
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
                onClick={handleSaveSegments}
                disabled={!segmentsDirty || segmentStatus === "saving" || writesDisabled}
                aria-disabled={!segmentsDirty || segmentStatus === "saving" || writesDisabled}
                className="px-4 py-2 bg-ast-accent text-ast-bg rounded font-medium hover:bg-ast-accent/90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {segmentStatus === "saving" ? "Saving..." : "Save preferences"}
              </button>

              {segmentStatus === "saved" && (
                <span className="text-sm text-ast-accent" role="status">
                  ✓ Saved
                </span>
              )}
              {segmentStatus === "error" && (
                <span className="text-sm text-red-400" role="alert">
                  Failed to save — try again
                </span>
              )}
              {segmentStatus === "idle" && segmentsDirty && (
                <span className="text-sm text-ast-muted">
                  Unsaved changes
                </span>
              )}
            </div>
          </section>

          {/* 4. Following (watched companies) — spec §5.4 */}
          <section id="companies" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">Following</h2>
            <p className="text-sm text-ast-muted mb-4">
              Companies you watch. When a high-importance signal lands on one, it
              shows up in your alerts and weekly digest.
            </p>

            {watchlist.length === 0 ? (
              <div
                className="text-sm text-ast-muted"
                data-testid="following-empty"
              >
                {FOLLOWING_EMPTY_STATE}
              </div>
            ) : (
              <>
                <ul className="space-y-2">
                  {watchlist.map((entry) => {
                    // Name first, never the id: an unresolved entity falls back
                    // to a human label but the row stays removable.
                    const name =
                      entry.entity?.canonical_name?.trim() || UNKNOWN_COMPANY;
                    const meta = [entry.entity?.ticker, entry.entity?.exchange]
                      .filter(
                        (part): part is string =>
                          typeof part === "string" && part.trim() !== ""
                      )
                      .join(" · ");
                    const pending = unwatching === entry.entity_id;

                    return (
                      <li
                        key={entry.entity_id}
                        className="flex items-center justify-between gap-3 p-3 bg-ast-bg/50 border border-ast-border/60 rounded"
                        data-testid="following-row"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-ast-text truncate">
                            {name}
                          </div>
                          {(meta || entry.entity?.entity_type) && (
                            <div className="flex items-center gap-2 mt-1 min-w-0">
                              {meta && (
                                <span className="text-xs text-ast-muted truncate">
                                  {meta}
                                </span>
                              )}
                              {entry.entity?.entity_type && (
                                <span className="shrink-0 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-border text-ast-muted">
                                  {entry.entity.entity_type}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUnwatch(entry.entity_id)}
                          disabled={pending || writesDisabled}
                          aria-disabled={pending || writesDisabled}
                          aria-label={`Unfollow ${name}`}
                          className="shrink-0 px-2 py-1 rounded text-xs text-ast-muted hover:text-red-400 hover:bg-ast-bg disabled:opacity-50 disabled:cursor-wait"
                        >
                          {pending ? "unfollowing..." : "✕"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {unwatchError && (
                  <p className="mt-3 text-sm text-red-400" role="alert">
                    {unwatchError}
                  </p>
                )}
              </>
            )}
          </section>

          {/* 5. Notifications — spec §5.5 (replaces the disabled stub) */}
          <section id="digest" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">
              Notifications
            </h2>
            <p className="text-sm text-ast-muted mb-4">
              Weekly email digest of high-importance signals for the companies
              you follow
            </p>

            <div className="space-y-5">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={digestEnabled}
                  onChange={handleToggleDigest}
                  disabled={writesDisabled}
                  aria-disabled={writesDisabled}
                  className="mt-1 w-4 h-4 rounded border-ast-border text-ast-accent focus:ring-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <div>
                  <div className="text-sm text-ast-text">
                    Weekly Watchlist Digest
                  </div>
                  <div className="text-xs text-ast-muted">
                    One email a week — the top signals on companies you follow
                  </div>
                </div>
              </label>

              <div>
                <label
                  htmlFor="watchlist-min-score"
                  className="block text-sm font-medium text-ast-muted mb-2"
                >
                  Alert threshold{" "}
                  <span className="text-ast-text">{minScore.toFixed(2)}</span>
                </label>
                <input
                  id="watchlist-min-score"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={minScore}
                  onChange={(e) => handleMinScoreChange(Number(e.target.value))}
                  disabled={writesDisabled}
                  aria-disabled={writesDisabled}
                  className="w-full accent-ast-accent disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <p className="text-xs text-ast-muted mt-2">
                  Only signals scoring {minScore.toFixed(2)} or higher are sent.
                  Default 0.75.
                </p>
              </div>

              {prefsStatus === "saved" && (
                <span className="text-sm text-ast-accent" role="status">
                  ✓ Saved
                </span>
              )}
              {prefsStatus === "error" && (
                <span className="text-sm text-red-400" role="alert">
                  Failed to save — try again
                </span>
              )}
            </div>
          </section>

          {/* 5. Subscription (stub) */}
          <section id="plan" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6 opacity-60">
            <h2 className="text-lg font-semibold text-ast-text mb-4">
              Subscription <span className="text-xs text-ast-pink ml-2">Coming soon</span>
            </h2>

            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-sm text-ast-text font-medium">Current Plan</div>
                <div className="text-xs text-ast-muted">{profile?.subscription_tier || "free"}</div>
              </div>
              <button
                disabled
                className="px-4 py-2 bg-ast-border text-ast-muted rounded font-medium cursor-not-allowed"
              >
                Upgrade to Pro
              </button>
            </div>

            <div className="text-xs text-ast-muted">
              Pro features: API access, priority support, custom feeds
            </div>
            <div className="mt-3">
              <Link
                href="/api-explorer"
                className="text-ast-accent hover:text-ast-accent/80 text-sm underline"
              >
                Open API Explorer →
              </Link>
            </div>
          </section>

          {/* 6. Account */}
          <section id="account" className="scroll-mt-28 bg-ast-surface border border-ast-border rounded-lg p-6">
            <h2 className="text-lg font-semibold text-ast-text mb-4">Account</h2>

            <button
              onClick={handleSignOut}
              className="px-4 py-2 bg-red-600 text-white rounded font-medium hover:bg-red-700"
            >
              Sign Out
            </button>
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}
