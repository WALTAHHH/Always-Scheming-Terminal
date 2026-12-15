import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { isValidUuid } from "@/lib/entity-validation";

export const runtime = "nodejs";

/**
 * Fold one entity into another (e.g. "Scopely Explore" into Scopely). Admin only.
 * Body: { source_id, target_id }. The source's aliases, tags, follows, alerts
 * and child entities move to the target, its name becomes an alias of the
 * target, and the source entity is deleted. All of it happens in one
 * transaction inside the admin_merge_entity() function (migration 031).
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const source = body?.source_id;
  const target = body?.target_id;
  if (!isValidUuid(source) || !isValidUuid(target)) {
    return NextResponse.json({ error: "source_id and target_id must be entity ids" }, { status: 400 });
  }
  if (source === target) {
    return NextResponse.json({ error: "Pick two different entities" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const { data, error } = await supabase.rpc("admin_merge_entity", { p_source: source, p_target: target });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      return NextResponse.json(
        { error: "Merging needs database migration 031, which hasn't been run yet" },
        { status: 503 }
      );
    }
    if (error.code === "P0002") return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    if (error.code === "22023") {
      // Raised by the function with a message written for the admin.
      return NextResponse.json({ error: error.message || "These entities can't be merged" }, { status: 400 });
    }
    console.error("[admin/entities/merge] merge failed", error);
    return NextResponse.json({ error: "Could not merge the entities" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, result: data });
}
