import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { isValidUuid } from "@/lib/entity-validation";
import { isIsoDate, parseOwnershipInput } from "@/lib/ownership";
import { isMissingOwnershipTable, loadOwnership } from "@/lib/ownership-server";

export const runtime = "nodejs";

/**
 * Who owns whom, for Admin > Entities (migration 033, decision 008). Admin only.
 *
 *   GET    ?entity_id=      owners and holdings of one entity
 *   POST   { owner_id, owned_id, role, stake_pct?, since?, source_url? }  add an owner
 *   PATCH  { id, until? }   end an ownership (until defaults to today); it stays as history
 *   DELETE { id }           remove a row entered by mistake
 */

const NEEDS_MIGRATION = "Ownership needs database migration 033, which hasn't been run yet";

function client() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

function dbError(error: { code?: string; message?: string }, action: string) {
  if (isMissingOwnershipTable(error)) return NextResponse.json({ error: NEEDS_MIGRATION }, { status: 503 });
  console.error(`[admin/entities/ownership] ${action} failed`, error);
  return NextResponse.json({ error: `Could not ${action}` }, { status: 500 });
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const entityId = req.nextUrl.searchParams.get("entity_id");
  if (!isValidUuid(entityId)) return NextResponse.json({ error: "entity_id must be an entity id" }, { status: 400 });

  const own = await loadOwnership(client(), entityId);
  if (!own.available) return NextResponse.json({ error: NEEDS_MIGRATION }, { status: 503 });
  if (own.failed) return NextResponse.json({ error: "Could not load the owners" }, { status: 500 });
  return NextResponse.json({ owners: own.owners, holdings: own.holdings });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const parsed = parseOwnershipInput(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await client().from("entity_ownership").insert(parsed.value).select("id").single();
  if (error) {
    if (error.code === "23505") {
      const message = (error.message || "").includes("one_controlling")
        ? "This company already has a current parent. End that one first."
        : "That owner is already recorded for this company.";
      return NextResponse.json({ error: message }, { status: 409 });
    }
    if (error.code === "23503") return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    if (error.code === "23514") return NextResponse.json({ error: "Those values aren't allowed" }, { status: 400 });
    return dbError(error, "add the owner");
  }
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!isValidUuid(body?.id)) return NextResponse.json({ error: "id must be an ownership id" }, { status: 400 });
  const until = body?.until ?? new Date().toISOString().slice(0, 10);
  if (!isIsoDate(until)) return NextResponse.json({ error: "Until must be a date (YYYY-MM-DD)" }, { status: 400 });

  const { data, error } = await client()
    .from("entity_ownership")
    .update({ until })
    .eq("id", body.id)
    .is("until", null)
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23514") return NextResponse.json({ error: "The end date is before the start date" }, { status: 400 });
    return dbError(error, "end the ownership");
  }
  if (!data) return NextResponse.json({ error: "No current ownership with that id" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!isValidUuid(body?.id)) return NextResponse.json({ error: "id must be an ownership id" }, { status: 400 });

  const { data, error } = await client().from("entity_ownership").delete().eq("id", body.id).select("id").maybeSingle();
  if (error) return dbError(error, "remove the ownership");
  if (!data) return NextResponse.json({ error: "Ownership not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
