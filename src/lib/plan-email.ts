/**
 * The two emails a plan request sends (decision 046): one to the owner, who
 * sets the plan up by hand, and a receipt to the person who asked. They share
 * the digest's look.
 */
import type { Plan } from "@/app/pricing/plans";
import { DIGEST_STYLE, escapeHtml, MONO_STACK } from "@/lib/email";

export type Billing = "monthly" | "yearly";

export interface PlanRequest {
  plan: Plan;
  billing: Billing;
  /** The account's own address. */
  email: string;
  /** The page the button was on. */
  place: string;
}

export interface PlanEmail {
  subject: string;
  html: string;
  text: string;
}

interface Content {
  subject: string;
  title: string;
  intro: string;
  rows: [string, string][];
  button: { label: string; url: string };
  footer: string;
}

const price = ({ plan, billing }: PlanRequest) =>
  `${plan.name}, $${(billing === "yearly" ? plan.yearly : plan.monthly).toLocaleString("en-US")} a ${billing === "yearly" ? "year" : "month"}`;

export function renderPlanRequestEmail(request: PlanRequest): PlanEmail {
  const { plan, billing, email, place } = request;
  return render({
    subject: `${plan.name} request from ${email}`,
    title: `Someone wants ${plan.name}, ${billing}`,
    intro: "Reply to this email and it goes straight to them.",
    rows: [["Account", email], ["Plan", price(request)], ["From", place]],
    button: { label: "Email them", url: `mailto:${encodeURIComponent(email).replace("%40", "@")}` },
    footer: "Sent by the plan buttons on Always Scheming Terminal.",
  });
}

export function renderPlanReceiptEmail(request: PlanRequest, siteUrl: string): PlanEmail {
  const { plan, email } = request;
  return render({
    subject: `We have your request for ${plan.name}`,
    title: `We have your request for ${plan.name}`,
    intro: "We will email you to set it up. Nothing has been charged.",
    rows: [["Plan", price(request)], ["Account", email]],
    button: { label: "Back to the terminal", url: `${siteUrl}/` },
    footer: "Questions, or not you? Reply to this email.",
  });
}

function render({ subject, title, intro, rows, button, footer }: Content): PlanEmail {
  const row = (inner: string, padding: string) =>
    `<tr><td class="px c-page" bgcolor="#0a0a0f" style="padding:${padding};background:#0a0a0f;">${inner}</td></tr>`;
  const details = rows
    .map(([label, value], i) => {
      const line = i ? "border-top:1px solid #2a2a2a;" : "";
      const top = i ? " c-brdtop" : "";
      return (
        `<tr><td class="c-mut${top}" width="84" valign="top" style="padding:11px 0 11px 16px;font-size:13px;line-height:20px;color:#9ca3af;${line}">${escapeHtml(label)}</td>` +
        `<td class="c-txt${top}" valign="top" style="padding:11px 16px 11px 12px;font-size:14px;line-height:20px;color:#d4d4d4;word-break:break-word;${line}">${escapeHtml(value)}</td></tr>`
      );
    })
    .join("");
  const body = [
    `<tr><td class="px c-page c-head" bgcolor="#0a0a0f" style="padding:14px 24px;background:#0a0a0f;border-bottom:2px solid #6decb9;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="c-brand" style="font-size:12px;font-weight:700;color:#6decb9;white-space:nowrap;">Always Scheming Terminal</td><td align="right" class="c-mut" style="font-size:10px;letter-spacing:.06em;color:#9ca3af;white-space:nowrap;">PLAN REQUEST</td></tr></table></td></tr>`,
    row(
      `<p class="h1 c-txt" style="margin:0;font-size:22px;line-height:29px;font-weight:700;color:#d4d4d4;">${escapeHtml(title)}</p>` +
        `<p class="c-mut" style="margin:6px 0 0;font-size:14px;line-height:21px;color:#9ca3af;">${escapeHtml(intro)}</p>`,
      "22px 24px 0",
    ),
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#1e1e1e" class="c-card c-brd" style="background:#1e1e1e;border:1px solid #2a2a2a;border-radius:8px;">${details}</table>`,
      "18px 24px 0",
    ),
    row(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn"><tr><td class="c-cta" bgcolor="#77c4d9" style="background:#77c4d9;border-radius:6px;"><a href="${escapeHtml(button.url)}" class="c-cta-txt" style="display:inline-block;padding:11px 20px;font-size:15px;font-weight:700;line-height:18px;color:#0a0a0f;text-decoration:none;">${escapeHtml(button.label)} &rarr;</a></td></tr></table>`,
      "20px 24px 0",
    ),
    row(`<p class="c-mut" style="margin:0;font-size:12px;line-height:19px;color:#9ca3af;">${escapeHtml(footer)}</p>`, "24px 24px 28px"),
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
  const link = button.url.startsWith("mailto:") ? [] : ["", `${button.label}: ${button.url}`];
  const text = [title, "", intro, "", ...rows.map(([label, value]) => `${label}: ${value}`), ...link, "", footer].join("\n");
  return { subject, html, text };
}
