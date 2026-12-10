"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createAuthBrowserClient } from "@/lib/supabase";
import { Profile, UserPreferences } from "@/lib/database.types";
import {
  fetchWatchlist,
  unwatchEntity,
  type WatchlistEntry,
} from "@/lib/watchlist";
import IdentityCard from "@/components/profile/IdentityCard";
import InterestsCard from "@/components/profile/InterestsCard";
import SegmentsCard from "@/components/profile/SegmentsCard";
import FollowingCard from "@/components/profile/FollowingCard";
import NotificationsCard from "@/components/profile/NotificationsCard";
import { useSaveField } from "@/components/profile/useSaveField";
import {
  getInitialLoadState,
  isLoadablePreferencesPayload,
  LoadErrorBanner,
  type LoadState,
} from "./load-state";

// Default watchlist alert threshold (spec §2.3 + Matt's decision: 0.75, not 0.65).
// Mirrors the DB default on user_preferences.watchlist_min_score.
const DEFAULT_WATCHLIST_MIN_SCORE = 0.75;

// P0-1: writes are only ever allowed once the preferences GET has succeeded.
//   'loading' — request in flight; render the loading UI, no controls.
//   'ready'   — preferences loaded; every control may write.
//   'error'   — request failed (network throw, non-OK status, or a body with no
//               `preferences` object); render read-only + the Retry banner so a
//               later edit can never PATCH empty defaults over the real data.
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
  // Full notification_prefs blob, round-tripped so toggling the digest never
  // clobbers other keys. Held in a ref: the digest save merges into the latest
  // blob without the save lifecycle re-rendering on every write.
  const notificationPrefsRef = useRef<Record<string, unknown>>({});
  // Server-confirmed values loaded from preferences. The editable copies are
  // owned by the useSaveField hooks below (spec §3: one save model).
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [minScore, setMinScore] = useState(DEFAULT_WATCHLIST_MIN_SCORE);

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
        notificationPrefsRef.current = blob;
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

  // --- Notification preferences (spec §5.5, §4) ---------------------------
  // Persist a partial update through the existing PATCH /api/user/preferences.
  // It THROWS on failure (rather than swallowing it) so the shared useSaveField
  // hook can roll back to the last server-confirmed value (spec §3 rule 4).
  const saveNotificationPrefs = async (payload: Record<string, unknown>) => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    const response = await fetch("/api/user/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`Failed to save preferences (${response.status})`);
    }
  };

  // Weekly digest on/off. `watchlist_email` is the single canonical gate read by
  // the fan-out + unsubscribe routes; the legacy `digest` key is dropped from
  // the blob so the UI and the backend can never disagree again. Merges into the
  // latest round-tripped blob so no other notification_prefs key is clobbered.
  const saveDigest = async (next: boolean): Promise<boolean> => {
    if (loadState !== "ready") return next;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { digest: _legacyDigest, ...rest } = notificationPrefsRef.current;
    const nextBlob = { ...rest, watchlist_email: next };
    await saveNotificationPrefs({ notification_prefs: nextBlob });
    notificationPrefsRef.current = nextBlob;
    return next;
  };

  // Relevance level (spec §4a): the selected preset stores `watchlist_min_score`.
  const saveRelevance = async (next: number): Promise<number> => {
    if (loadState !== "ready") return next;
    await saveNotificationPrefs({ watchlist_min_score: next });
    return next;
  };

  // Commit-on-click autosave + 5 s Undo (spec §3 / §4). One hook per control so
  // each renders its own status line next to itself. Writes are gated on a
  // successful load (rule 5), so a failed GET leaves both controls read-only.
  const digestField = useSaveField<boolean>({
    initialValue: digestEnabled,
    save: saveDigest,
    enabled: loadState === "ready",
  });
  const relevanceField = useSaveField<number>({
    initialValue: minScore,
    save: saveRelevance,
    enabled: loadState === "ready",
  });

  if (loadState === "loading") {
    return (
      <div className="min-h-screen bg-ast-bg flex items-center justify-center">
        <div className="text-ast-muted">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ast-bg">
      {/* pb-24 on <640px reserves room for the global FeedbackButton
          (fixed bottom-6 right-6) so the last card (Sign Out) is fully
          reachable at 390px; reclaims the normal 2rem on sm+ where the
          button does not overlap the single column. */}
      <div className="max-w-3xl mx-auto px-4 pt-8 pb-24 sm:pb-8">
        {loadState === "error" && (
          <LoadErrorBanner onRetry={() => setReloadKey((k) => k + 1)} />
        )}

        <button
          onClick={() => router.push("/")}
          className="inline-flex items-center gap-2 px-3 py-1.5 mb-6 rounded border border-ast-border text-sm text-ast-text hover:border-ast-accent hover:text-ast-accent transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Terminal
        </button>
        <h1 className="text-2xl font-bold text-ast-text mb-6">Profile Settings</h1>

        <div className="space-y-6">
          {/* 1. Identity */}
          <IdentityCard
            displayName={displayName}
            email={email}
            initials={getInitials(displayName || email)}
            saving={saving}
            writesDisabled={writesDisabled}
            onDisplayNameChange={setDisplayName}
            onSave={handleSaveDisplayName}
          />

          {/* 2. Interests */}
          <InterestsCard
            interests={interests}
            status={interestsStatus}
            writesDisabled={writesDisabled}
            onChange={handleInterestsChange}
          />

          {/* 3. Segments */}
          <SegmentsCard
            segments={segments}
            dirty={segmentsDirty}
            status={segmentStatus}
            writesDisabled={writesDisabled}
            onToggle={handleToggleSegment}
            onSave={handleSaveSegments}
          />

          {/* 4. Following (watched companies) — spec §5.4 */}
          <FollowingCard
            watchlist={watchlist}
            unwatching={unwatching}
            unwatchError={unwatchError}
            writesDisabled={writesDisabled}
            onUnwatch={handleUnwatch}
          />

          {/* 5. Notifications — spec §5.5 (replaces the disabled stub) */}
          <NotificationsCard
            digest={digestField}
            relevance={relevanceField}
            writesDisabled={writesDisabled}
          />

          {/* 5. Subscription (stub) */}
          <section className="bg-ast-surface border border-ast-border rounded-lg p-6 opacity-60">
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
          <section className="bg-ast-surface border border-ast-border rounded-lg p-6">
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
  );
}
