import { NextResponse } from "next/server";
import { currentUser, currentUserId } from "@/lib/current-user";
import { createServerClient } from "@/lib/supabase";
import {
  MAX_ACTIVE_KEYS,
  SELF_SERVE_RATE_LIMIT_RPM,
  SELF_SERVE_SCOPES,
  generateApiKey,
  hashApiKey,
  keyHint,
  ownerForUser,
  validateLabel,
} from "@/lib/api-keys";

export const runtime = "nodejs";

// api_keys holds `label` as "<name> · …<last 4>" so lists can show which key is which
// without storing any more of the key than its hash.
const LIST_COLUMNS = "id, label, created_at, last_used_at, revoked_at";

type ServiceClient = ReturnType<typeof createServerClient>;

/** True when the user's email is on the invite allowlist or their profile role is admin. */
async function mayCreateKeys(db: ServiceClient, userId: string, email: string | null): Promise<boolean> {
  if (email) {
    const { data } = await db
      .from("allowed_emails")
      .select("id")
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    if (data) return true;
  }
  const { data: profile } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  return (profile as { role?: string } | null)?.role === "admin";
}

/** GET: the signed-in user's own keys, newest first. Never returns key material. */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await createServerClient()
    .from("api_keys")
    .select(LIST_COLUMNS)
    .eq("owner", ownerForUser(userId))
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: "Could not load keys" }, { status: 500 });

  return NextResponse.json({ keys: data ?? [], max_active: MAX_ACTIVE_KEYS });
}

/** POST { name }: make a key. The raw key is in this response only. */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const userId = user.id;

  let body: { name?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const checked = validateLabel(body.name);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const db = createServerClient();
  const owner = ownerForUser(userId);

  // Checked here, on the server: only invited users and admins may make keys.
  if (!(await mayCreateKeys(db, user.id, user.email))) {
    return NextResponse.json({ error: "API keys are for invited accounts." }, { status: 403 });
  }

  const { count, error: countError } = await db
    .from("api_keys")
    .select("id", { count: "exact", head: true })
    .eq("owner", owner)
    .is("revoked_at", null);
  if (countError) return NextResponse.json({ error: "Could not create key" }, { status: 500 });
  if ((count ?? 0) >= MAX_ACTIVE_KEYS) {
    return NextResponse.json(
      { error: `You already have ${MAX_ACTIVE_KEYS} active keys. Revoke one first.` },
      { status: 409 }
    );
  }

  const rawKey = generateApiKey();
  const { data, error } = await db
    .from("api_keys")
    .insert({
      key_hash: hashApiKey(rawKey),
      label: `${checked.label} · …${keyHint(rawKey)}`,
      owner,
      scopes: SELF_SERVE_SCOPES,
      rate_limit_rpm: SELF_SERVE_RATE_LIMIT_RPM,
    })
    .select(LIST_COLUMNS)
    .single();
  if (error || !data) return NextResponse.json({ error: "Could not create key" }, { status: 500 });

  return NextResponse.json({ key: rawKey, record: data }, { status: 201 });
}
