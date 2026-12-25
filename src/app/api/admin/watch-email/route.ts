import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadWatchReport } from "@/lib/company-watch";
import { hasValidCronSecret } from "@/lib/cron-auth";
import { getSiteUrl, sendEmail } from "@/lib/email";
import { rateLimit } from "@/lib/rate-limit";
import { createServerClient } from "@/lib/supabase";
import { morningWindow, newsItems, renderWatchEmail, seriousNews } from "@/lib/watch-email";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The next-morning email about serious news, on trial for one person (decision 045).
 * GET: the daily Vercel cron. Sends only to the account whose address is in
 * WATCH_EMAIL_TO; without that variable it does nothing.
 * POST: admin only. Sends that admin a test, made from their own last 7 days.
 */
const DAYS = 7;
const USERS_PER_PAGE = 1000;

type Db = ReturnType<typeof createServerClient>;

/** The account with this address, only if it is an admin's: company watch is for admins while on trial. */
async function findAdmin(db: Db, email: string): Promise<{ id: string; email: string } | null> {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) throw new Error(`users: ${error.message}`);
    const user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (user?.email) {
      const { data: profile, error: roleError } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (roleError) throw new Error(`profile: ${roleError.message}`);
      return profile?.role === "admin" ? { id: user.id, email: user.email } : null;
    }
    if (data.users.length < USERS_PER_PAGE) return null;
  }
}

const failed = (e: unknown) => {
  console.error("[watch-email]", e);
  return NextResponse.json({ sent: false, reason: "failed" }, { status: 500 });
};

export async function GET(req: NextRequest) {
  if (!hasValidCronSecret(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const address = process.env.WATCH_EMAIL_TO?.trim();
  if (!address) return NextResponse.json({ sent: false, reason: "off" });
  try {
    const db = createServerClient();
    const reader = await findAdmin(db, address);
    if (!reader) throw new Error("WATCH_EMAIL_TO is not an admin's address");
    const now = Date.now();
    const window = morningWindow(now);
    const report = await loadWatchReport(db, reader.id, DAYS, now);
    // No email must mean no serious news, so a night without collection shows as a failed run.
    if (report.stale) throw new Error(`no news collected since ${report.lastChecked}`);
    const news = seriousNews(report, window);
    if (!news.length) return NextResponse.json({ sent: false, reason: "nothing serious" });

    const result = await sendEmail({
      to: reader.email,
      ...renderWatchEmail(news, report, getSiteUrl()),
      idempotencyKey: `watch-${reader.id}-${new Date(window.to).toISOString()}`,
    });
    return NextResponse.json({ sent: result.ok, events: news.length }, { status: result.ok ? 200 : 502 });
  } catch (e) {
    return failed(e);
  }
}

export async function POST() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  if (!rateLimit(`watch-email:${admin.userId}`, { windowMs: 3_600_000, maxRequests: 5 }).success) {
    return NextResponse.json({ sent: false, reason: "limit" }, { status: 429 });
  }
  try {
    const db = createServerClient();
    const [{ data, error }, report] = await Promise.all([
      db.auth.admin.getUserById(admin.userId),
      loadWatchReport(db, admin.userId, DAYS),
    ]);
    if (error || !data.user?.email) throw new Error(error?.message ?? "no address on the account");
    const serious = newsItems(report, (c) => c.seriousSince !== null);
    // A week without serious news still shows what the email looks like.
    const news = serious.length ? serious : newsItems(report, () => true).slice(0, 1);
    if (!news.length) return NextResponse.json({ sent: false, reason: "nothing" });

    const email = renderWatchEmail(news, report, getSiteUrl());
    const result = await sendEmail({ to: data.user.email, ...email, subject: `[TEST] ${email.subject}` });
    return NextResponse.json({ sent: result.ok }, { status: result.ok ? 200 : 502 });
  } catch (e) {
    return failed(e);
  }
}
