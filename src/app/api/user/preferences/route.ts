import { NextRequest, NextResponse } from "next/server";
import { createAuthServerClient } from "@/lib/supabase-server";
import { createServerClient } from "@/lib/supabase";
import { avatarIconToStored, isAvatarIconId } from "@/lib/avatar-icons";
import { validateDisplayName } from "@/lib/display-name";
import { isKnownSegmentId } from "@/lib/segments";

const PAGE_SIZE = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

/**
 * Every existing theme tag value.
 *
 * Interests must be picked from the tag catalogue (no free text), so PATCH
 * validates the submitted array against these values. Mirrors the aggregation
 * used by GET /api/tags/themes: prefer the `theme_tag_counts()` RPC (migration
 * 021), else page through content_tags with `.range()` so we never stop at the
 * PostgREST 1000-row cap.
 */
async function loadThemeValues(client: AnyClient): Promise<string[]> {
  const values = new Set<string>();

  const rpc = await client.rpc("theme_tag_counts");
  if (!rpc?.error && Array.isArray(rpc?.data)) {
    for (const row of rpc.data as { value: string }[]) {
      if (row?.value) values.add(row.value);
    }
    return Array.from(values);
  }

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from("content_tags")
      .select("value")
      .eq("dimension", "theme")
      .order("value", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = (data ?? []) as { value: string | null }[];
    for (const row of rows) if (row.value) values.add(row.value);
    if (rows.length < PAGE_SIZE) break;
  }
  return Array.from(values);
}

export async function GET(req: NextRequest) {
  const supabase = await createAuthServerClient();

  // Get the authenticated user
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Fetch user profile and preferences
  const [profileResult, prefsResult] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("user_preferences")
      .select("*")
      .eq("user_id", user.id)
      .single(),
  ]);

  if (profileResult.error) {
    return NextResponse.json(
      { error: "Failed to fetch profile" },
      { status: 500 }
    );
  }

  // Preferences might not exist yet (create on first GET)
  let preferences = prefsResult.data;
  if (prefsResult.error && prefsResult.error.code === "PGRST116") {
    // Not found - create default preferences
    const { data: newPrefs, error: createError } = await (supabase as any)
      .from("user_preferences")
      .insert({ user_id: user.id })
      .select()
      .single();

    if (createError) {
      return NextResponse.json(
        { error: "Failed to create preferences" },
        { status: 500 }
      );
    }
    preferences = newPrefs;
  } else if (prefsResult.error) {
    return NextResponse.json(
      { error: "Failed to fetch preferences" },
      { status: 500 }
    );
  }

  return NextResponse.json({
    profile: profileResult.data,
    preferences,
    email: user.email,
  });
}

export async function PATCH(req: NextRequest) {
  const supabase = await createAuthServerClient();

  // Get the authenticated user
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const {
    display_name,
    avatar_icon,
    interests,
    segments,
    notification_prefs,
    digest_frequency,
    watchlist_min_score,
    theme,
  } = body;

  // Interests must be chosen from the existing theme tag catalogue — free text
  // is no longer accepted from the picker. Validate against the catalogue plus
  // whatever is already saved for this user, so previously-saved "legacy"
  // interests (tags that have since disappeared from the visible catalogue)
  // survive a save instead of being rejected or silently dropped. Anything
  // failing both checks is rejected with 400 + the offending values.
  if (interests !== undefined) {
    if (
      !Array.isArray(interests) ||
      interests.some((interest: unknown) => typeof interest !== "string")
    ) {
      return NextResponse.json(
        { error: "interests must be an array of strings" },
        { status: 400 }
      );
    }

    const service = createServerClient();
    let allowed: Set<string>;
    try {
      const [existingThemes, storedResult] = await Promise.all([
        loadThemeValues(service as AnyClient),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from("user_preferences")
          .select("interests")
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);
      const stored: string[] = Array.isArray(storedResult?.data?.interests)
        ? storedResult.data.interests
        : [];
      allowed = new Set<string>([...existingThemes, ...stored]);
    } catch {
      return NextResponse.json(
        { error: "Failed to validate interests" },
        { status: 500 }
      );
    }

    const unknown = (interests as string[]).filter(
      (interest) => !allowed.has(interest)
    );
    if (unknown.length > 0) {
      return NextResponse.json(
        { error: "Unknown interests", unknown },
        { status: 400 }
      );
    }
  }

  // Segments must be drawn from the canonical catalogue in `lib/segments.ts`
  // (spec §5 / §7 R7). Like interests, whatever is *already stored* for this
  // user is also accepted, so a previously-saved string still validates: a save
  // can never silently drop a legacy / drifted selection, and re-saving an
  // unchanged selection always succeeds (Matt's decision #6: the stored string
  // stays the id, no migration).
  if (segments !== undefined) {
    if (
      !Array.isArray(segments) ||
      segments.some((segment: unknown) => typeof segment !== "string")
    ) {
      return NextResponse.json(
        { error: "segments must be an array of strings" },
        { status: 400 }
      );
    }

    let storedSegments: string[] = [];
    try {
      const { data, error } = await (supabase as any)
        .from("user_preferences")
        .select("segments")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      storedSegments = Array.isArray(data?.segments) ? data.segments : [];
    } catch {
      return NextResponse.json(
        { error: "Failed to validate segments" },
        { status: 500 }
      );
    }

    const unknown = (segments as string[]).filter(
      (segment) => !isKnownSegmentId(segment) && !storedSegments.includes(segment)
    );
    if (unknown.length > 0) {
      return NextResponse.json(
        { error: "Unknown segments", unknown },
        { status: 400 }
      );
    }
  }

  // Notification preferences are merged server-side, never replaced wholesale
  // (spec §4b / §7 R7). The client round-trips the whole blob, so a stale tab
  // (e.g. one opened before a one-click unsubscribe wrote `watchlist_email:
  // false`) could clobber keys changed elsewhere if we trusted its blob. The
  // incoming object is spread *over* the stored blob, so only keys the client
  // actually controls change and everything else survives. Validated before any
  // write, so an invalid payload can't leave a partial update behind.
  let mergedNotificationPrefs: Record<string, unknown> | undefined;
  if (notification_prefs !== undefined) {
    if (
      notification_prefs === null ||
      typeof notification_prefs !== "object" ||
      Array.isArray(notification_prefs)
    ) {
      return NextResponse.json(
        { error: "notification_prefs must be an object" },
        { status: 400 }
      );
    }

    let current: Record<string, unknown> = {};
    try {
      const { data, error } = await (supabase as any)
        .from("user_preferences")
        .select("notification_prefs")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      const storedBlob = data?.notification_prefs;
      if (
        storedBlob &&
        typeof storedBlob === "object" &&
        !Array.isArray(storedBlob)
      ) {
        current = storedBlob as Record<string, unknown>;
      }
    } catch {
      return NextResponse.json(
        { error: "Failed to update preferences" },
        { status: 500 }
      );
    }

    mergedNotificationPrefs = {
      ...current,
      ...(notification_prefs as Record<string, unknown>),
    };
  }

  // Update the profile's display name and avatar when provided.
  //
  // F4 / issue #34: the display name is validated here too, using the same
  // rules the client applies (`lib/display-name.ts`). The client gates its Save
  // button, but the server is the authority — a value sent by a stale tab or a
  // direct request must not reach the DB unvalidated. The trimmed value is what
  // gets stored, so "Tester" and "Tester " are the same name.
  const profileUpdate: Record<string, unknown> = {};
  if (display_name !== undefined) {
    const name = validateDisplayName(display_name);
    if (!name.ok) {
      return NextResponse.json(
        { error: name.error, field: "display_name" },
        { status: 400 }
      );
    }
    profileUpdate.display_name = name.value;
  }

  // The avatar is one of the app's own icons, or null for initials.
  if (avatar_icon !== undefined) {
    if (avatar_icon !== null && !isAvatarIconId(avatar_icon)) {
      return NextResponse.json(
        { error: "Unknown avatar icon", field: "avatar_icon" },
        { status: 400 }
      );
    }
    profileUpdate.avatar_url = avatarIconToStored(avatar_icon);
  }

  if (Object.keys(profileUpdate).length > 0) {
    const { error: profileError } = await (supabase as any)
      .from("profiles")
      .update({ ...profileUpdate, updated_at: new Date().toISOString() })
      .eq("id", user.id);

    if (profileError) {
      return NextResponse.json(
        { error: "Failed to update profile" },
        { status: 500 }
      );
    }
  }

  // Build preferences update object (only include provided fields)
  const prefsUpdate: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (interests !== undefined) prefsUpdate.interests = interests;
  if (segments !== undefined) prefsUpdate.segments = segments;
  if (mergedNotificationPrefs !== undefined)
    prefsUpdate.notification_prefs = mergedNotificationPrefs;
  if (digest_frequency !== undefined)
    prefsUpdate.digest_frequency = digest_frequency;
  // Watchlist alert threshold (spec §5.5 / §2.3). Typed numeric column gating
  // which followed-entity signals (signals.investment_relevance_score) qualify
  // for the weekly digest + in-app badge. Clamp to [0,1]; ignore non-numbers.
  if (watchlist_min_score !== undefined) {
    const n = Number(watchlist_min_score);
    if (Number.isFinite(n)) {
      prefsUpdate.watchlist_min_score = Math.min(1, Math.max(0, n));
    }
  }
  if (theme !== undefined) prefsUpdate.theme = theme;

  // Only update preferences if there are changes beyond updated_at
  if (Object.keys(prefsUpdate).length > 1) {
    const { error: prefsError } = await (supabase as any)
      .from("user_preferences")
      .update(prefsUpdate)
      .eq("user_id", user.id);

    if (prefsError) {
      return NextResponse.json(
        { error: "Failed to update preferences" },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ success: true });
}
