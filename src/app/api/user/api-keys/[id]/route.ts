import { NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase";
import { ownerForUser } from "@/lib/api-keys";
import { currentUserId } from "@/lib/current-user";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DELETE: revoke one of the signed-in user's own keys. Rows are kept, never deleted. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Key not found" }, { status: 404 });

  const { data, error } = await createServerClient()
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner", ownerForUser(userId))
    .is("revoked_at", null)
    .select("id");
  if (error) return NextResponse.json({ error: "Could not revoke key" }, { status: 500 });
  if (!data || data.length === 0) return NextResponse.json({ error: "Key not found" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
