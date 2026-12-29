import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createServerClient } from "@/lib/supabase";
import { addStory, removeStory } from "@/lib/add-story";

export const runtime = "nodejs";
export const maxDuration = 60;

const HTTP_STATUS = { added: 201, exists: 409, needs_details: 422, invalid: 400 } as const;

/** Adds one story by its link (decision 064). Body: url, and title, body, published_at and source_name when the page did not give them. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Send a JSON body with a url" }, { status: 400 });
  try {
    const result = await addStory(createServerClient(), body);
    return NextResponse.json(result, { status: HTTP_STATUS[result.status] });
  } catch (err) {
    console.error("[add-story]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not add the story" }, { status: 500 });
  }
}

/** Takes back a story added by link: ?id=… */
export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "id is required" }, { status: 400 });
  try {
    if (await removeStory(createServerClient(), id)) return NextResponse.json({ ok: true });
    return NextResponse.json({ error: "No story added by link has that id" }, { status: 404 });
  } catch (err) {
    console.error("[add-story]", err);
    return NextResponse.json({ error: "Could not remove the story" }, { status: 500 });
  }
}
