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
  /** End of a period that is over (exclusive). Later stories can still report on it, so this ranks and does not filter. */
  to: Date | null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const COUNTS: Record<string, number> = { couple: 2, "couple of": 2, few: 3, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

const MONTH = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|sept)`;
// "in October 12 studios closed" names no day: one is an ordinal, or something else than a noun follows.
const DAY = String.raw`(?:\s+(\d{1,2})(?:st|nd|rd|th|(?=\s*(?:[,.?!;:)]|$|20\d{2}|(?:about|on|at|for|from|to|and|or|by|with|in|of)\b))))?`;
const YEAR = String.raw`(?:,?\s+(?:of\s+)?(20\d{2}))?`;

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
  // Only as news: "the market today" and "who owns Bungie today" mean nowadays.
  [/(?<=\b(?:happen(?:ed|ing)|announced?|reported|broke|news)(?:\s+\w+){0,3}\s+)(?<!\busa )today\b|\btoday(?=['’]s (?:\w+ )?(?:news|headlines|stories|announcements|deals)\b)/gi, (_, now) => open(ago(24, "hour", now))],
  [/\byesterday\b/gi, (_, now) => open(midnight(now, 1))],
  [/\bthis week\b/gi, (_, now) => open(monday(now))],
  [/\bthis month\b/gi, (_, now) => open(utc(y(now), mon(now)))],
  [/\bthis year\b/gi, (_, now) => open(utc(y(now)))],
  // Said on a Friday, "last week" may also mean the past seven days, so it has no end.
  [/\blast week\b/gi, (_, now) => open(ago(1, "week", monday(now)))],
  [/\bthe last (month|year)\b/gi, (m, now) => open(ago(1, m[1].toLowerCase(), now))],
  [/(?<!\bthe )\blast month\b/gi, (_, now) => ({ from: utc(y(now), mon(now) - 1), to: utc(y(now), mon(now)) })],
  [/(?<!\bthe )\blast year\b/gi, (_, now) => ({ from: utc(y(now) - 1), to: utc(y(now)) })],
  [/\bpast (day|week|month|year)\b/gi, (m, now) => open(ago(1, m[1].toLowerCase(), now))],
  [
    new RegExp(String.raw`\b(?:last|past|previous) (\d{1,3}|${Object.keys(COUNTS).sort((a, b) => b.length - a.length).join("|")}) (hour|day|week|month|year)s?\b`, "gi"),
    (m, now) => open(ago(COUNTS[m[1].toLowerCase()] ?? Number(m[1]), m[2].toLowerCase(), now)),
  ],
  [/\bsince (20\d{2})-(\d{2})-(\d{2})\b/gi, (m) => {
    const from = utc(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return from.toISOString().startsWith(`${m[1]}-${m[2]}-${m[3]}`) ? open(from) : null;
  }],
  [/\b(?:since|in|during) (20\d{2})\b(?!-)/gi, (m) => ({ from: utc(Number(m[1])), to: utc(Number(m[1]) + 1) })],
  [
    new RegExp(String.raw`\b(?:since|in|during|on) ${MONTH}\b\.?${DAY}${YEAR}`, "gi"),
    (m, now) => month(m[1], m[2], m[3], now),
  ],
];

/** Looks ahead: "games that launch this month" were in the news before this month began. */
const LOOKS_AHEAD = /\b(upcoming|coming|comes? out|release|releases|releasing|launch|launches|launching|will|expect(s|ed)?|forecasts?|predict(s|ed|ions?)?|planned|scheduled|due(?! to)|later this|rest of)\b/i;
/** The period is a limit, not the subject: "before last month". */
const LIMITS = /\b(before|until|till|by|prior to|up to)\s+(the\s+)?$/i;
/** The period is where something is measured from: "compared with last year", "up from last year". */
const COMPARES = /\b(to|with|versus|vs\.?|than|against|and|from|over|on)\s+$/i;
/** The period runs up to now, wherever the word stands: "since last month", "acquired last year have since closed". */
const UP_TO_NOW = /\bsince\b/i;
/** A second month or year after the first: "in October and November", "in 2024 and 2025". */
const AND_ANOTHER = new RegExp(String.raw`^\s*(?:,?\s*(?:and|or)|to|through|-|–|,)\s*(?:(20\d{2})\b|${MONTH}\b${YEAR})`, "i");

/** Enough for any question. The rules slow down on very long input, and callers send what they like. */
const MAX_LENGTH = 2_000;

export function periodInQuestion(asked: string, now: Date = new Date()): QuestionPeriod | null {
  const question = asked.slice(0, MAX_LENGTH).replace(/\s+/g, " ");
  if (LOOKS_AHEAD.test(question)) return null;
  const found: (QuestionPeriod & { at: number; compared: boolean })[] = [];
  for (const [pattern, read] of RULES) {
    for (const m of question.matchAll(pattern)) {
      const before = question.slice(0, m.index);
      if (LIMITS.test(before)) return null;
      const period = read(m, now);
      if (!period || Number.isNaN(period.from.getTime()) || period.from > now) continue;
      const rest = question.slice(m.index + m[0].length);
      const another = rest.match(AND_ANOTHER);
      // Three or more in a list: only the last may carry the year, and a wrong year hides everything asked for.
      if (another && AND_ANOTHER.test(rest.slice(another[0].length))) return null;
      // "in October and may close next": the verb.
      const second = another?.[2] === "may" && !another[3] ? null : another;
      const other = second && (second[1] ? utc(Number(second[1])) : month(second[2], undefined, second[3], now)?.from);
      let { from } = period;
      if (other && second[3] && !/20\d{2}/.test(m[0])) {
        // "in October and November 2025": the year is for both, or "in December and January 2026", the one before.
        from = utc(y(other) - (mon(from) > mon(other) ? 1 : 0), mon(from), from.getUTCDate());
      } else if (other && other < from) from = other;
      if (from > now) continue;
      const to = second || !period.to || period.to > now ? null : period.to;
      found.push({ phrase: (m[0] + (second?.[0] ?? "")).trim(), from, to, at: m.index, compared: COMPARES.test(before) });
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.at - b.at);
  // Two periods, or one compared with now: everything from the earlier one on.
  const single = found.length === 1 && !found[0].compared && !UP_TO_NOW.test(question);
  return {
    phrase: found.map((f) => f.phrase).join(" and "),
    from: new Date(Math.min(...found.map((f) => f.from.getTime()))),
    to: single ? found[0].to : null,
  };
}
