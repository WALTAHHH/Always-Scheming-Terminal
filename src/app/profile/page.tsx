"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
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
import FollowingCard, {
  type UnwatchFailure,
} from "@/components/profile/FollowingCard";
import NotificationsCard from "@/components/profile/NotificationsCard";
import SubscriptionCard from "@/components/profile/SubscriptionCard";
import AccountCard from "@/components/profile/AccountCard";
import ApiKeysCard from "@/components/profile/ApiKeysCard";
import ConnectedAppsCard from "@/components/profile/ConnectedAppsCard";
import DisplayCard from "@/components/profile/DisplayCard";
import { avatarIconFromStored, type AvatarIconId } from "@/lib/avatar-icons";
import { announceProfile, forgetStoredProfile } from "@/components/useAccount";
import { validateDisplayName } from "@/lib/display-name";
import { useUnsavedGuard } from "@/components/profile/useUnsavedGuard";
import { Header } from "@/components/Header";
import ProfileNav from "@/components/profile/ProfileNav";
import { useSaveField } from "@/components/profile/useSaveField";
import {
  getInitialLoadState,
  isLoadablePreferencesPayload,
  LoadErrorBanner,
  type LoadState,
} from "./load-state";

// Default watchlist alert threshold: 0.65 since the rubric-v2 rescale (decision 010, migration 034).
// Mirrors the DB default on user_preferences.watchlist_min_score.
const DEFAULT_WATCHLIST_MIN_SCORE = 0.65;

// a11y (WCAG 2.4.1 — axe `skip-link`, "Bypass Blocks"): a keyboard/AT user must
// be able to jump past the repeated Header chrome straight to the page's main
// content. This link is the FIRST focusable element on the page, is visually
// hidden until it receives focus (Tailwind `sr-only` → `not-sr-only` on :focus,
// so sighted keyboard users see it the moment they Tab), and targets the single
// `<main id="main">` this page owns.
//
// Deliberately PROFILE-ONLY rather than in the shared Header: no other route in
// the app renders an element with `id="main"` (admin / api-explorer / login /
// home all use a bare `<main>` with no id), so a site-wide skip link would be a
// dead fragment on every page but this one.
function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded focus:border focus:border-ast-border focus:bg-ast-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ast-text focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ast-accent"
    >
      Skip to main content
    </a>
  );
}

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
      <div className="mb-6 h-4 w-32 rounded bg-ast-surface" />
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
  const [email, setEmail] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);

  // Form state
  const [displayName, setDisplayName] = useState("");
  // F4: last server-confirmed display name — the rollback target on failure and
  // the baseline for the "Unsaved changes" / dirty affordance.
  const [savedDisplayName, setSavedDisplayName] = useState("");
  // F4: display-name save lifecycle (Saving… / ✓ Saved / Couldn't save — Retry).
  const [displayNameStatus, setDisplayNameStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [interests, setInterests] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);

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
  // R4: keep the failing row's id with the message so FollowingCard can offer
  // a Retry that re-fires the DELETE for that exact entity.
  const [unwatchError, setUnwatchError] = useState<UnwatchFailure | null>(null);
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
        const nm = data.profile?.display_name || "";
        setDisplayName(nm);
        setSavedDisplayName(nm);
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

  // F4: auto-dismiss the display-name "Saved" confirmation.
  useEffect(() => {
    if (displayNameStatus !== "saved") return;
    const timer = setTimeout(() => setDisplayNameStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [displayNameStatus]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    forgetStoredProfile();
    router.push("/auth/login");
    router.refresh();
  };

  const handleSaveDisplayName = async () => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    // F4: validate client-side first using the SHARED rules — an invalid value
    // never leaves the browser. The server re-validates as the authority.
    const validation = validateDisplayName(displayName);
    if (!validation.ok) {
      setDisplayNameStatus("error");
      setDisplayNameError(validation.error);
      return;
    }
    setDisplayNameStatus("saving");
    setDisplayNameError(null);
    try {
      const response = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ display_name: validation.value }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Couldn't save your display name.");
      }

      // Reflect the trimmed value the server stored.
      setDisplayName(validation.value);
      setSavedDisplayName(validation.value);
      announceProfile({ displayName: validation.value });
      setProfile((prev) => prev ? { ...prev, display_name: validation.value } : null);
      setDisplayNameStatus("saved");
    } catch (err) {
      console.error("Failed to save display name", err);
      setDisplayNameStatus("error");
      setDisplayNameError(
        err instanceof Error ? err.message : "Couldn't save your display name."
      );
    }
  };

  // F4: the display name differs from the last server-confirmed value.
  const displayNameDirty = displayName !== savedDisplayName;

  // R6: write the full interest selection. The InterestsCard owns the optimistic
  // value, the serialised in-flight queue and the 5s Undo via useSaveField; this
  // handler is only the network call. It must reject on failure so the hook can
  // roll back to the last server-confirmed selection and surface Retry.
  const saveInterests = async (next: string[]): Promise<string[] | void> => {
    // P0-1: never PATCH unless the real preferences loaded.
    if (loadState !== "ready") return;
    const response = await fetch("/api/user/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interests: next }),
    });
    if (!response.ok) {
      throw new Error(`Failed to save interests (${response.status})`);
    }
    // PATCH responds { success: true } with no echoed value → return void so the
    // hook keeps the attempted selection as the confirmed one.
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

  // F3 (P0-2): display name and segments are the two explicit-Save controls
  // (Matt, Dec 10), so a navigation away while either has uncommitted edits
  // silently discards them. `displayNameDirty` (defined above) is true while the
  // field differs from the server-confirmed name — including the window while a
  // save is in flight, since `savedDisplayName` only adopts the new value on
  // success. The guard arms only while one of these two edits is pending;
  // committed autosave controls (chips, digest toggle, relevance level) never
  // trigger it.
  const unsavedEdits = displayNameDirty || segmentsDirty;
  useUnsavedGuard(unsavedEdits);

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
      setUnwatchError({
        entityId,
        message: "Couldn't unfollow that company — please try again.",
      });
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

  // Avatar: one of a few icons, or null for initials (decision 059).
  const saveAvatar = async (next: AvatarIconId | null): Promise<void> => {
    if (loadState !== "ready") return;
    await saveNotificationPrefs({ avatar_icon: next });
    announceProfile({ avatarIcon: next });
  };

  // Commit-on-click autosave + 5 s Undo (spec §3 / §4). One hook per control so
  // each renders its own status line next to itself. Writes are gated on a
  // successful load (rule 5), so a failed GET leaves both controls read-only.
  const avatarField = useSaveField<AvatarIconId | null>({
    initialValue: avatarIconFromStored(profile?.avatar_url),
    save: saveAvatar,
    enabled: loadState === "ready",
  });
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
      <div className="min-h-screen bg-ast-bg">
        <SkipLink />
        <Header page="Settings" />
        <main id="main" className="max-w-[976px] mx-auto px-4 pt-8 pb-24 sm:pb-8">
          <ProfileSkeleton />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ast-bg">
      {/* pb-24 on <640px reserves room for the global FeedbackButton
          (fixed bottom-6 right-6) so the last card (Sign Out) is fully
          reachable at 390px; reclaims the normal 2rem on sm+ where the
          button does not overlap the single column. */}
      <SkipLink />
      <Header page="Settings" />
      {/* a11y (axe landmark-one-main + region): every page section must sit in
          a landmark. One <main> wraps the whole profile content — the anchor
          rail and all cards — so no page content is left outside a landmark.
          There is exactly one <main> in this document (Header supplies none). */}
      <main id="main" className="max-w-[976px] mx-auto px-4 pt-8 pb-24 sm:pb-8">
        {loadState === "error" && (
          <LoadErrorBanner onRetry={() => setReloadKey((k) => k + 1)} />
        )}

        <h1 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text mb-6">
          Settings
        </h1>

        {/* IA shell (§2): 200px anchor rail (lg+) + 24px gap + 720px content.
            On mobile the rail collapses to a sticky anchor strip. */}
        <div className="lg:flex lg:gap-6">
          <ProfileNav />
          <div className="min-w-0 flex-1 max-w-[720px] space-y-6">
          {/* 1. Identity — #basics */}
          <section id="basics" tabIndex={-1} className="scroll-mt-28">
          <IdentityCard
            displayName={displayName}
            email={email}
            initials={getInitials(displayName || email)}
            avatar={avatarField}
            writesDisabled={writesDisabled}
            status={displayNameStatus}
            error={displayNameError}
            dirty={displayNameDirty}
            onDisplayNameChange={(value) => {
              setDisplayName(value);
              // A fresh edit supersedes the previous save result.
              if (displayNameStatus !== "idle") setDisplayNameStatus("idle");
              if (displayNameError) setDisplayNameError(null);
            }}
            onSave={handleSaveDisplayName}
          />
          </section>

          {/* 2. Interests — #interests */}
          <section id="interests" tabIndex={-1} className="scroll-mt-28">
          <InterestsCard
            initialValue={interests}
            save={saveInterests}
            writesDisabled={writesDisabled}
          />
          </section>

          {/* 3. Segments — #segments */}
          <section id="segments" tabIndex={-1} className="scroll-mt-28">
          <SegmentsCard
            segments={segments}
            dirty={segmentsDirty}
            status={segmentStatus}
            writesDisabled={writesDisabled}
            onToggle={handleToggleSegment}
            onSave={handleSaveSegments}
          />
          </section>

          {/* 4. Following (watched companies) — #companies, spec §5.4 */}
          <section id="companies" tabIndex={-1} className="scroll-mt-28">
          <FollowingCard
            watchlist={watchlist}
            unwatching={unwatching}
            unwatchError={unwatchError}
            writesDisabled={writesDisabled}
            onUnwatch={handleUnwatch}
          />
          </section>

          {/* 5. Notifications — #digest, spec §5.5 (replaces the disabled stub) */}
          <section id="digest" tabIndex={-1} className="scroll-mt-28">
          <NotificationsCard
            digest={digestField}
            relevance={relevanceField}
            hasFollowing={watchlist.length > 0}
            writesDisabled={writesDisabled}
          />
          </section>

          {/* Display (this browser only: ticker speed) — #display */}
          <section id="display" tabIndex={-1} className="scroll-mt-28">
          <DisplayCard />
          </section>

          {/* 6. Subscription (stub) — #plan */}
          <section id="plan" tabIndex={-1} className="scroll-mt-28">
          <SubscriptionCard tier={profile?.subscription_tier} />
          <div className="mt-4">
            <ApiKeysCard />
          </div>
          <ConnectedAppsCard className="mt-4" />
          </section>

          {/* 7. Account — #account */}
          <section id="account" tabIndex={-1} className="scroll-mt-28">
          <AccountCard onSignOut={handleSignOut} email={email} />
          </section>
          </div>
        </div>
      </main>
    </div>
  );
}
