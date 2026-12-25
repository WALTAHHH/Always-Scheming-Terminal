/**
 * The next-morning email: serious news about a followed company, at most one
 * email a day (decision 045). What counts as serious is in company-watch.ts.
 */
import type { WatchChange, WatchReport } from "@/lib/company-watch";
import { clampHeadline, DIGEST_STYLE, escapeHtml, formatDigestDate, MONO_STACK, safeDigestHtmlUrl, safeDigestUrl } from "@/lib/email";

/** The cron's hour in vercel.json, after the night's collection and scoring. */
export const MORNING_HOUR_UTC = 13;
const DAY = 86_400_000;

export interface NewsItem {
  companies: string[];
  change: WatchChange;
}

export interface WatchEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * The 24 hours up to the latest 13:00 UTC. Fixed edges, not "since the last
 * run", so a run that starts late neither repeats news nor skips any.
 */
export function morningWindow(now: number): { from: number; to: number } {
  const to = Math.floor((now - MORNING_HOUR_UTC * 3_600_000) / DAY) * DAY + MORNING_HOUR_UTC * 3_600_000;
  return { from: to - DAY, to };
}

/** What a report says happened, one entry an event even when it concerns several followed companies. */
export function newsItems(report: WatchReport, keep: (change: WatchChange) => boolean): NewsItem[] {
  const byId = new Map<string, NewsItem>();
  for (const company of report.changed) {
    for (const change of company.changes.filter(keep)) {
      const seen = byId.get(change.id);
      if (seen) seen.companies.push(company.name);
      else byId.set(change.id, { companies: [company.name], change });
    }
  }
  return [...byId.values()];
}

/** Serious news AST first held inside the window. A later report of the same story is not new. */
export function seriousNews(report: WatchReport, { from, to }: { from: number; to: number }): NewsItem[] {
  return newsItems(report, ({ seriousSince }) => {
    const at = Date.parse(seriousSince ?? "");
    return at >= from && at < to;
  });
}

const headline = ({ change }: NewsItem) => change.title.trim().replace(/\.$/, "");

/** Names the company unless the headline already does. */
function subjectOf(item: NewsItem, more: number): string {
  const title = headline(item);
  const named = item.companies.some((name) => title.toLowerCase().includes(name.toLowerCase()));
  return clampHeadline(named ? title : `${item.companies[0]}: ${title}`) + (more ? ` (+${more} more)` : "");
}

function meta({ companies, change }: NewsItem): string {
  return [
    companies.join(", ") + (change.via ? ` (owns ${change.via})` : ""),
    change.source,
    change.reports > 1 && `${change.reports} reports`,
    formatDigestDate(change.date),
  ].filter(Boolean).join(" · ");
}

function titleHtml(item: NewsItem, style: string): string {
  const text = escapeHtml(headline(item));
  const url = safeDigestHtmlUrl(item.change.url);
  return url
    ? `<a href="${escapeHtml(url)}" class="c-txt" style="color:#d4d4d4;text-decoration:none;${style}">${text}<span class="c-acc" style="color:#77c4d9;">&nbsp;&#8599;</span></a>`
    : `<span class="c-txt" style="color:#d4d4d4;${style}">${text}</span>`;
}

/** `news` must not be empty; the first item leads. */
export function renderWatchEmail(news: NewsItem[], report: WatchReport, siteUrl: string): WatchEmail {
  const [lead, ...others] = news;
  const listed = new Set(news.map((n) => n.change.id));
  const context = newsItems(
    { ...report, changed: report.changed.filter((c) => c.name === lead.companies[0]) },
    (c) => !listed.has(c.id),
  ).slice(0, 3);
  const sections = [
    { title: "Also new", items: others },
    { title: `Also on ${lead.companies[0]} this week`, items: context },
  ].filter((s) => s.items.length);

  const following = report.changed.length + report.quiet.length;
  const footer = `You follow ${following === 1 ? "1 company" : `${following} companies`}. This email is a trial, sent only to you.`;
  const watchUrl = `${siteUrl}/watch`;
  const subject = subjectOf(lead, others.length);

  const row = (inner: string, padding: string) =>
    `<tr><td class="px c-page" bgcolor="#0a0a0f" style="padding:${padding};background:#0a0a0f;">${inner}</td></tr>`;
  const muted = (text: string, margin: string, size = 12) =>
    `<p class="c-mut" style="margin:${margin};font-size:${size}px;line-height:${size + 7}px;color:#9ca3af;">${escapeHtml(text)}</p>`;
  const body = [
    `<tr><td class="px c-page c-head" bgcolor="#0a0a0f" style="padding:14px 24px;background:#0a0a0f;border-bottom:2px solid #6decb9;"><span class="c-brand" style="font-size:12px;font-weight:700;color:#6decb9;">Always Scheming Terminal</span></td></tr>`,
    row(
      `<p class="h1" style="margin:0;font-size:22px;line-height:29px;">${titleHtml(lead, "font-weight:700;")}</p>` +
        (lead.change.why ? `<p class="c-txt" style="margin:10px 0 0;font-size:14px;line-height:22px;color:#d4d4d4;">${escapeHtml(lead.change.why)}</p>` : "") +
        muted(meta(lead), "10px 0 0"),
      "22px 24px 0",
    ),
    ...sections.map(({ title, items }) =>
      row(
        `<p class="c-acc" style="margin:0;font-size:13px;font-weight:700;line-height:18px;color:#77c4d9;">${escapeHtml(title)}</p>` +
          items.map((i) => `<p style="margin:10px 0 0;font-size:15px;line-height:21px;">${titleHtml(i, "font-weight:600;")}</p>${muted(meta(i), "2px 0 0")}`).join(""),
        "24px 24px 0",
      ),
    ),
    row(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn"><tr><td class="c-cta" bgcolor="#77c4d9" style="background:#77c4d9;border-radius:6px;"><a href="${escapeHtml(watchUrl)}" class="c-cta-txt" style="display:inline-block;padding:11px 20px;font-size:15px;font-weight:700;line-height:18px;color:#0a0a0f;text-decoration:none;">Open company watch &rarr;</a></td></tr></table>`,
      "26px 24px 0",
    ),
    row(muted(footer, "0"), "24px 24px 28px"),
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light"><title>${escapeHtml(subject)}</title>${DIGEST_STYLE}</head>
<body class="c-page" bgcolor="#0a0a0f" style="margin:0;padding:0;background:#0a0a0f;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0a0a0f" class="c-page" style="background:#0a0a0f;">
<tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;font-family:${MONO_STACK};">
${body}
</table>
</td></tr>
</table>
</body>
</html>`;

  const lines = (item: NewsItem) => [headline(item), meta(item), safeDigestUrl(item.change.url)].filter(Boolean);
  const text = [
    ...lines(lead),
    ...(lead.change.why ? ["", lead.change.why] : []),
    ...sections.flatMap(({ title, items }) => ["", `${title}:`, ...items.flatMap((i) => ["", ...lines(i)])]),
    "",
    `Company watch: ${watchUrl}`,
    "",
    footer,
  ].join("\n");
  return { subject, html, text };
}
