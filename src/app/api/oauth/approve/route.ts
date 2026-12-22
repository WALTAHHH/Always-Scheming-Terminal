import { currentUser } from "@/lib/current-user";
import { cancelledUrl, codeUrl, packRequest, readPackedRequest, signInPath, unavailableUrl } from "@/lib/mcp-authorize";
import { createCode, mayConnect } from "@/lib/mcp-connections";
import { MCP_SIGN_IN_STAGE } from "@/lib/mcp-oauth";

export const runtime = "nodejs";

/** 303, so the browser follows with a GET. */
function goTo(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

/**
 * Was the form on this site? Browsers send Origin with every form post, so a
 * missing one is refused too. The session cookie alone is not enough: this
 * press gives an app access.
 */
function fromThisSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The Connect and Cancel buttons on `/connect` (decision 023). */
export async function POST(request: Request) {
  if (MCP_SIGN_IN_STAGE === "off") return Response.json({ error: "Not found" }, { status: 404 });
  if (!fromThisSite(request)) return Response.json({ error: "Forbidden" }, { status: 403 });

  const form = await request.formData().catch(() => null);
  const packed = form?.get("request");
  const result = typeof packed === "string" ? readPackedRequest(packed) : null;
  if (result?.kind !== "ok") return Response.json({ error: "Start again from Claude or ChatGPT." }, { status: 400 });
  const authorize = result.request;

  if (form?.get("decision") !== "connect") return goTo(cancelledUrl(authorize));

  const user = await currentUser();
  if (!user) return goTo(signInPath(authorize));
  // Someone else signed in after the page was shown, or the account may not
  // connect: show the page again, which says so.
  try {
    if (form.get("user") !== user.id || !(await mayConnect(user.id))) {
      return goTo(`/connect?r=${packRequest(authorize)}`);
    }
    const code = await createCode({
      userId: user.id,
      app: authorize.app.id,
      codeChallenge: authorize.codeChallenge,
    });
    return goTo(codeUrl(authorize, code));
  } catch (e) {
    console.error("[oauth/approve]", e instanceof Error ? e.message : e);
    return goTo(unavailableUrl(authorize));
  }
}
