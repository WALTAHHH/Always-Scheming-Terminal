import { NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase";
import { currentUserId } from "@/lib/current-user";
import { isValidUuid } from "@/lib/entity-validation";
import { deleteSavedFilter } from "@/lib/saved-filters-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DELETE /api/user/saved-filters/{id} → { ok: true }
 * Deletes one of the signed-in person's saved sets; 404 when they have no set
 * with that id (someone else's id included).
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!isValidUuid(id)) return NextResponse.json({ error: "id must be a valid UUID" }, { status: 400 });

  try {
    const deleted = await deleteSavedFilter(createServerClient(), userId, id);
    if (!deleted) return NextResponse.json({ error: "Saved filter not found" }, { status: 404 });
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    console.error("[saved-filters] delete failed:", e);
    return NextResponse.json({ error: "Failed to delete the saved filter" }, { status: 500 });
  }
}
