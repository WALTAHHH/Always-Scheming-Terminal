import { NextRequest, NextResponse } from "next/server";
import { PLANS } from "@/app/pricing/plans";
import { currentUser } from "@/lib/current-user";
import { getSiteUrl, sendEmail } from "@/lib/email";
import { renderPlanReceiptEmail, renderPlanRequestEmail, type Billing } from "@/lib/plan-email";

export const runtime = "nodejs";

/** The names the buttons send, and what the email calls those pages. */
const PLACES: Record<string, string> = { "AST pricing page": "Plans page", "AST company page": "Company page" };

/**
 * POST { plan, billing, from }: a signed-in person asks for a plan (decision 048).
 * Emails the owner at PLAN_REQUEST_TO, then a receipt to the account's own address, never to one
 * from the request. Each email goes out once a day for the same request.
 */
export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { plan?: unknown; billing?: unknown; from?: unknown } | null;
  const plan = PLANS.find((p) => p.cta && p.name === body?.plan);
  const billing = (["monthly", "yearly"] as Billing[]).find((b) => b === body?.billing);
  const from = Object.keys(PLACES).find((p) => p === body?.from);
  if (!plan || !billing || !from) return NextResponse.json({ error: "Unknown plan" }, { status: 400 });

  // A request nobody reads is lost, so there is no default address: without one the button uses the feedback form.
  const owner = process.env.PLAN_REQUEST_TO?.trim();
  if (!owner) return NextResponse.json({ error: "Not set up" }, { status: 503 });
  const request = { plan, billing, email: user.email, place: PLACES[from] };
  const key = `${user.id}-${plan.id}-${billing}`;
  const told = await sendEmail({
    to: owner,
    replyTo: user.email,
    ...renderPlanRequestEmail(request),
    idempotencyKey: `plan-request-${key}-${from}`,
  });
  // The button then sends the request through the feedback form instead.
  if (!told.ok) return NextResponse.json({ error: "Not sent" }, { status: 502 });

  // The request has arrived, so a failed receipt (already logged) does not fail it.
  await sendEmail({
    to: user.email,
    replyTo: owner,
    ...renderPlanReceiptEmail(request, getSiteUrl()),
    idempotencyKey: `plan-receipt-${key}`,
  });
  return NextResponse.json({ ok: true });
}
