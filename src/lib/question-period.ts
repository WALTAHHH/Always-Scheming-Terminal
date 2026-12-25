/**
 * The period a question names ("this month", "since October"), so a brief can
 * search it. Vector search matches on subject only: "layoffs this month" found
 * layoffs from three months ago (decision 051).
 *
 * Read by rules, not a model: free, instant and the same every time. A phrase
 * the rules do not know changes nothing.
 */

export interface QuestionPeriod {
  /** The words it was read from, as asked. */
  phrase: string;
  /** Stories published before this are left out. */
  from: Date;
  /** End of a period that is over (exclusive). Later stories can still report on it, so they come second, not never. */
  to: Date | null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const COUNTS: Record<string, number> = { couple: 2, "couple of": 2, few: 3, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

const MONTH = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|sept)`;
const DAY = String.raw`(?:\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d))?`;
const YEAR = String.raw`(?:,?\s+(20\d{2}))?`;

type Found = { from: Date; to: Date | null } | null;
type Rule = [RegExp, (m: RegExpMatchArray, now: Date) => Found];

const utc = (y: number, m = 0, d = 1) => new Date(Date.UTC(y, m, d));
const y = (d: Date) => d.getUTCFullYear();
const mon = (d: Date) => d.getUTCMonth();
const midnight = (now: Date, daysAgo = 0) => utc(y(now), mon(now), now.getUTCDate() - daysAgo);
/** Monday of this week. */
const monday = (now: Date) => midnight(now, (now.getUTCDay() + 6) % 7);

function ago(count: number, unit: string, now: Date): Date {
  if (unit === "hour") return new Date(now.getTime() - count * 3_600_000);
  if (unit === "day") return midnight(now, count);
  if (unit === "week") return midnight(now, count * 7);
  const months = unit === "year" ? count * 12 : count;
  // The last day of a shorter month, not a spill into the next one.
  const lastDay = utc(y(now), mon(now) - months + 1, 0).getUTCDate();
  return utc(y(now), mon(now) - months, Math.min(now.getUTCDate(), lastDay));
}

function month(name: string, day: string | undefined, year: string | undefined, now: Date): Found {
  const m = MONTHS.findIndex((full) => full.startsWith(name.toLowerCase().slice(0, 3)));
  const d = day ? Number(day) : 1;
  // Without a year, the latest one that has begun.
  const start = year ? utc(Number(year), m, d) : utc(y(now) - (utc(y(now), m, d) > now ? 1 : 0), m, d);
  if (start.getUTCMonth() !== m) return null; // February 30
  return { from: start, to: day ? utc(y(start), m, d + 1) : utc(y(start), m + 1) };
}

const open = (from: Date): Found => ({ from, to: null });

const RULES: Rule[] = [
  [/\btoday\b/gi, (_, now) => open(ago(24, "hour", now))],
  [/\byesterday\b/gi, (_, now) => open(midnight(now, 1))],
  [/\bthis week\b/gi, (_, now) => open(monday(now))],
  [/\bthis month\b/gi, (_, now) => open(utc(y(now), mon(now)))],
  [/\bthis year\b/gi, (_, now) => open(utc(y(now)))],
  // Said on a Friday, "last week" may also mean the past seven days, so it has no end.
  [/\blast week\b/gi, (_, now) => open(ago(1, "week", monday(now)))],
  [/\blast month\b/gi, (_, now) => ({ from: utc(y(now), mon(now) - 1), to: utc(y(now), mon(now)) })],
  [/\blast year\b/gi, (_, now) => ({ from: utc(y(now) - 1), to: utc(y(now)) })],
  [/\bpast (day|week|month|year)\b/gi, (m, now) => open(ago(1, m[1].toLowerCase(), now))],
  [
    new RegExp(String.raw`\b(?:last|past|previous) (\d{1,3}|${Object.keys(COUNTS).sort((a, b) => b.length - a.length).join("|")}) (hour|day|week|month|year)s?\b`, "gi"),
    (m, now) => open(ago(COUNTS[m[1].toLowerCase()] ?? Number(m[1]), m[2].toLowerCase(), now)),
  ],
  [/\bsince (20\d{2})-(\d{2})-(\d{2})\b/gi, (m) => open(utc(Number(m[1]), Number(m[2]) - 1, Number(m[3])))],
  [/\b(since|in|during) (20\d{2})\b(?!-)/gi, (m) => ({ from: utc(Number(m[2])), to: m[1].toLowerCase() === "since" ? null : utc(Number(m[2]) + 1) })],
  [
    new RegExp(String.raw`\b(since|in|during|on) ${MONTH}\b\.?${DAY}${YEAR}`, "gi"),
    (m, now) => {
      const found = month(m[2], m[3], m[4], now);
      return found && m[1].toLowerCase() === "since" ? open(found.from) : found;
    },
  ],
];

/** Looks ahead: "games releasing this month" was in the news before this month began. */
const LOOKS_AHEAD = /\b(upcoming|coming|releasing|launching|will|expect(s|ed|ations?)?|forecasts?|predict(s|ed|ions?)?|planned|scheduled|release dates?|due)\b/i;
/** The period is a limit, not the subject: "before last month". */
const LIMITS = /\b(before|until|till|by|prior to|up to)\s+(the\s+)?$/i;
/** The period is what something else is measured against: "compared with last year". */
const COMPARES = /\b(to|with|versus|vs\.?|than|against|and)\s+(the\s+)?$/i;

export function periodInQuestion(question: string, now: Date = new Date()): QuestionPeriod | null {
  if (LOOKS_AHEAD.test(question)) return null;
  const found: (QuestionPeriod & { at: number; compared: boolean })[] = [];
  for (const [pattern, read] of RULES) {
    for (const m of question.matchAll(pattern)) {
      const before = question.slice(0, m.index);
      if (LIMITS.test(before)) return null;
      const period = read(m, now);
      if (!period || Number.isNaN(period.from.getTime()) || period.from > now) continue;
      const to = period.to && period.to <= now ? period.to : null;
      found.push({ phrase: m[0].trim(), from: period.from, to, at: m.index, compared: COMPARES.test(before) });
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.at - b.at);
  // Two periods, or one compared with now: everything from the earlier one on.
  const single = found.length === 1 && !found[0].compared;
  return {
    phrase: found.map((f) => f.phrase).join(" and "),
    from: new Date(Math.min(...found.map((f) => f.from.getTime()))),
    to: single ? found[0].to : null,
  };
}
