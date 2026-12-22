import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/current-user";
import { endConnection } from "@/lib/mcp-connections";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DELETE: disconnect one of the signed-in user's own apps. Works even while sign-in is off. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "App not found" }, { status: 404 });

  try {
    if (!(await endConnection(userId, id))) return NextResponse.json({ error: "App not found" }, { status: 404 });
  } catch (e) {
    console.error("[connected-apps]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not disconnect the app" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
