/**
 * What changed between a company's last two earnings documents (shareholder
 * letter or earnings release). See docs/earnings-language-spec.md.
 *
 * Written by hand from the source documents while the format is on trial, so
 * each figure has been read in the document it links to. Findings are
 * paraphrased; do not paste the documents' text here.
 */

export interface EarningsDocument {
  /** Short period label, e.g. "Q3 2026". */
  period: string;
  /** Publication date, YYYY-MM-DD. */
  date: string;
  url: string;
}

export interface EarningsChange {
  kind: string;
  title: string;
  before: string;
  after: string;
}

export interface EarningsComparison {
  /** What is compared, always like with like. */
  document: "shareholder letter" | "earnings release";
  previous: EarningsDocument;
  current: EarningsDocument;
  /** Most important first; the drawer shows the first few. */
  changes: EarningsChange[];
}

const COMPARISONS: Record<string, EarningsComparison> = {
  RBLX: {
    document: "shareholder letter",
    previous: {
      period: "Q2 2026",
      date: "2026-07-30",
      url: "https://s27.q4cdn.com/984876518/files/doc_financials/2026/q2/Roblox-Q2-2026-Earnings-Shareholder-Letter.pdf",
    },
    current: {
      period: "Q3 2026",
      date: "2026-10-29",
      url: "https://s27.q4cdn.com/984876518/files/content_files/Q3-2026-Earnings-Shareholder-Letter.pdf",
    },
    changes: [
      {
        kind: "Measured differently",
        title: "User growth is now led by the quarter, not the year",
        before: "Daily users up 10% on the year (p. 8).",
        after: "Opens with daily users up 12% on the quarter (p. 3). Down 9% on the year appears on p. 11.",
      },
      {
        kind: "Dropped",
        title: "Long-term growth target not repeated",
        before: "Says its belief in 20%+ compounded growth has not changed (p. 11).",
        after: "No mention of the 20%+ target.",
      },
      {
        kind: "New",
        title: "Two new initiatives lead the letter",
        before: "Neither appears.",
        after: "Roblox Everywhere publishes games to app stores. The Universal Player imports outside games (p. 2).",
      },
      {
        kind: "Direction changed",
        title: "Paying users went from growth to decline",
        before: "Monthly payers up 15% on the year (p. 9).",
        after: "Monthly payers down 16% on the year (p. 11).",
      },
      {
        kind: "Slower",
        title: "Growth among US adults aged 18 to 34 slowed",
        before: "Daily users up 42% on the year (p. 4).",
        after: "Daily users up 26% on the year (p. 5).",
      },
    ],
  },
  TTWO: {
    document: "earnings release",
    previous: {
      period: "Q1 FY2027",
      date: "2026-08-07",
      url: "https://www.take2games.com/ir/news/take-two-interactive-software-inc-reports-results-fiscal-first-6",
    },
    current: {
      period: "Q2 FY2027",
      date: "2026-11-09",
      url: "https://www.take2games.com/ir/news/take-two-interactive-software-inc-reports-results-fiscal-4",
    },
    changes: [
      {
        kind: "Dropped",
        title: "Headline no longer compares bookings with guidance",
        before: "Headline says $1.39B was slightly above the guidance range.",
        after: "Headline gives $1.60B with no comparison. Guidance was $1.62B to $1.67B.",
      },
      {
        kind: "New",
        title: "CEO now names acquisitions as a growth driver",
        before: "CEO's outlook rests on scale and cash flow. No mention of acquisitions.",
        after: "CEO lists new releases, new regions and acquisitions.",
      },
      {
        kind: "Bigger decline",
        title: "Recurring player spending fell faster",
        before: "Down 1% on the year.",
        after: "Down 9% on the year.",
      },
    ],
  },
};

/** The comparison for a listed company's own ticker, or null. */
export function earningsComparisonFor(ticker: string | null | undefined): EarningsComparison | null {
  const key = ticker?.trim().toUpperCase();
  return key && Object.hasOwn(COMPARISONS, key) ? COMPARISONS[key] : null;
}

export const COMPARED_TICKERS = Object.keys(COMPARISONS);
