/**
 * Earnings reports filed with the SEC: finds a company's last two and reads
 * their text (decision 028). Server only.
 *
 * Reads www.sec.gov, which asks automated clients to name themselves with a
 * contact address and to stay under 10 requests a second.
 */

import { CONTACT_EMAIL } from "@/lib/contact";
import type { EarningsDocument } from "@/lib/earnings-changes";
import { MAX_DOCUMENT_CHARS } from "@/lib/earnings-diff";
import type { FilingCompany } from "@/lib/filing-companies";

const SEC = "https://www.sec.gov";
const USER_AGENT = `Always Scheming Terminal ${CONTACT_EMAIL}`;
const REQUEST_GAP_MS = 150;
const REQUEST_TIMEOUT_MS = 20_000;

/** Most full reports are over 16,000 characters; notices and previews are shorter. */
const MIN_REPORT_CHARS = 14_000;

export interface Filing {
  /** Filing date, YYYY-MM-DD. */
  date: string;
  url: string;
  items: string;
}

export interface Report extends EarningsDocument {
  text: string;
}

export type SecFetch = (url: string) => Promise<string>;

/** Reads SEC pages one at a time, spaced out, with one retry. Throws a short message. */
export function secClient(fetchImpl: typeof fetch = fetch, gapMs = REQUEST_GAP_MS): SecFetch {
  const read = async (url: string) => {
    await new Promise((resolve) => setTimeout(resolve, gapMs));
    const res = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`SEC ${res.status}`);
    return res.text();
  };
  return async (url) => {
    try {
      return await read(url);
    } catch {
      return read(url).catch((e: Error) => {
        throw new Error(e.message.startsWith("SEC ") ? e.message : "SEC did not answer");
      });
    }
  };
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", trade: "™", reg: "®", copy: "©", euro: "€", pound: "£", yen: "¥",
};

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** The readable text of a filed page: one line per paragraph or table row. */
export function filingText(html: string): string {
  const start = html.search(/<(html|body)\b/i);
  return decode(
    html
      .slice(Math.max(start, 0))
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(head|script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/\s+/g, " ")
      .replace(/<br\b[^>]*>|<\/(?:p|div|tr|h[1-6]|li)\s*>/gi, "\n")
      .replace(/<\/t[dh]\s*>/gi, " ")
      .replace(/<[^>]*>/g, "")
  )
    .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n\s*/g, "\n")
    .trim();
}

/** Filings in the SEC's company feed, newest first. */
export function parseFilings(xml: string): Filing[] {
  const field = (entry: string, name: string) =>
    decode(entry.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? "").trim();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map(([, entry]) => ({
      date: field(entry, "filing-date"),
      url: field(entry, "filing-href"),
      items: field(entry, "items-desc"),
    }))
    .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.date) && f.url.startsWith(`${SEC}/Archives/`))
    .sort((a, b) => b.date.localeCompare(a.date));
}

const EXHIBIT = /^\s*EX-99(\.0?1)?\s*$/i;
const MAIN_DOCUMENT = /^\s*(6|8)-K\s*$/i;

/** The link to a filing's document of this type: by default exhibit 99.1, where most companies file their earnings report. */
export function documentUrl(indexHtml: string, type = EXHIBIT): string | null {
  for (const [, row] of indexHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (!type.test(cells[3] ?? "")) continue;
    const href = cells[2].match(/href="(\/Archives\/[^"]+\.html?)"/i)?.[1];
    if (href) return SEC + href;
  }
  return null;
}

/** The last quarter that had ended on this date, counted in quarters since year 0. */
function quarterIndex(date: string): number {
  const [year, month] = date.split("-").map(Number);
  return year * 4 + Math.floor((month - 1) / 3) - 1;
}

/**
 * The quarter a report filed on this date covers, such as "Q3 2026" or
 * "Q2 FY2027". Reports come out within three months of the quarter's end, so
 * the date settles it and the wording of the headline does not matter.
 */
export function periodFor(date: string, yearEnd: number, yearNamedByStart = false): string {
  const index = quarterIndex(date) + (12 - yearEnd) / 3 - (yearNamedByStart ? 4 : 0);
  return `Q${(index % 4) + 1} ${yearEnd === 12 ? "" : "FY"}${Math.floor(index / 4)}`;
}

/** Is this the full quarterly report, not a notice or a preview? */
function isReport(text: string, { mainDocument, minChars = MIN_REPORT_CHARS }: FilingCompany): boolean {
  if (text.length < minChars || text.length > MAX_DOCUMENT_CHARS) return false;
  // A main document opens with the SEC's cover page.
  return mainDocument ? mainDocument.test(text.slice(0, 5000)) : /quarter|\b[1-4]Q\d{2}\b/i.test(text.slice(0, 1500));
}

async function readReport(filings: Filing[], company: FilingCompany, sec: SecFetch): Promise<Report | null> {
  for (const filing of filings) {
    const url = documentUrl(await sec(filing.url), company.mainDocument ? MAIN_DOCUMENT : EXHIBIT);
    if (!url) continue;
    const text = filingText(await sec(url));
    if (isReport(text, company)) return { period: periodFor(filing.date, company.yearEnd, company.yearNamedByStart), date: filing.date, url, text };
  }
  return null;
}

/** Filings that may hold an earnings report. 8-Ks say so (item 2.02); 6-Ks do not. */
export async function listFilings(company: FilingCompany, sec: SecFetch): Promise<Filing[]> {
  const query = new URLSearchParams({
    action: "getcompany", CIK: String(company.cik), type: company.form, owner: "include", count: "100", output: "atom",
  });
  const filings = parseFilings(await sec(`${SEC}/cgi-bin/browse-edgar?${query}`));
  if (!filings.length) throw new Error("SEC listed no filings");
  return company.form === "8-K" ? filings.filter((f) => /\b2\.02\b/.test(f.items)) : filings;
}

/** The newest report filed on or after `since`, or null when there is none. */
export function latestReport(company: FilingCompany, filings: Filing[], since: string, sec: SecFetch): Promise<Report | null> {
  return readReport(filings.filter((f) => f.date >= since), company, sec);
}

/** The report for the quarter before this one, or null when it was not filed. */
export function reportBefore(company: FilingCompany, filings: Filing[], later: Report, sec: SecFetch): Promise<Report | null> {
  const quarter = quarterIndex(later.date) - 1;
  return readReport(filings.filter((f) => quarterIndex(f.date) === quarter), company, sec);
}
