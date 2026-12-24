import { NextRequest, NextResponse } from "next/server";
import { loadCompanyNews } from "@/lib/company-news";
import { currentUserId } from "@/lib/current-user";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?entity_id=: one company's top signals and latest headlines, for signed-in readers. */
export async function GET(req: NextRequest) {
  if (!(await currentUserId())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const entityId = req.nextUrl.searchParams.get("entity_id") ?? "";
  if (!UUID.test(entityId)) return NextResponse.json({ error: "Unknown company" }, { status: 400 });
  try {
    const news = await loadCompanyNews(createServerClient(), entityId);
    return NextResponse.json(news, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (e) {
    console.error("[company-news]", e);
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
}
