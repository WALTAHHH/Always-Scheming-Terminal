import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/current-user";
import { listConnections, mayConnect } from "@/lib/mcp-connections";
import { MCP_APPS, MCP_RESOURCE, MCP_SIGN_IN_STAGE } from "@/lib/mcp-oauth";

export const runtime = "nodejs";

/** GET: the apps the signed-in user has connected, and whether they may connect one. */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (MCP_SIGN_IN_STAGE === "off") return NextResponse.json({ apps: [], can_connect: false, server_url: MCP_RESOURCE });

  try {
    const [connections, canConnect] = await Promise.all([listConnections(userId), mayConnect(userId)]);
    const apps = connections.map((c) => ({ ...c, name: MCP_APPS.find((a) => a.id === c.app)?.name ?? c.app }));
    return NextResponse.json({ apps, can_connect: canConnect, server_url: MCP_RESOURCE });
  } catch (e) {
    console.error("[connected-apps]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not load connected apps" }, { status: 500 });
  }
}
