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
  U: {
    document: "earnings release",
    previous: {
      period: "Q2 2026",
      date: "2026-08-06",
      url: "https://investors.unity.com/news/news-details/2026/Unity-Reports-Second-Quarter-2026-Financial-Results/default.aspx",
    },
    current: {
      period: "Q3 2026",
      date: "2026-11-05",
      url: "https://investors.unity.com/news/news-details/2026/Unity-Reports-Third-Quarter-2026-Financial-Results/default.aspx",
    },
    changes: [
      {
        kind: "Direction changed",
        title: "Moved from a loss to a profit",
        before: "Net loss of $23M.",
        after: "Net income of $122M. The CEO calls it the first profitable quarter since the IPO.",
      },
      {
        kind: "Above guidance",
        title: "Core revenue came in well above its own forecast",
        before: "Forecast Q3 strategic revenue of $540M to $550M.",
        after: "Reported $597M. The release does not compare it with the forecast.",
      },
      {
        kind: "Faster",
        title: "Ad revenue growth sped up",
        before: "Strategic Grow (ads) revenue up 63% on the year.",
        after: "Up 90% on the year.",
      },
      {
        kind: "Slower",
        title: "Engine revenue is forecast to grow more slowly",
        before: "Forecast Strategic Create (engine) revenue up 7% to 10% for Q3.",
        after: "Reported up 11%, but forecasts 4% to 6% for Q4.",
      },
    ],
  },
  PLTK: {
    document: "earnings release",
    previous: {
      period: "Q2 2026",
      date: "2026-08-06",
      url: "https://investors.playtika.com/news-releases/news-release-details/playtika-holding-corp-reports-q2-2026-financial-results",
    },
    current: {
      period: "Q3 2026",
      date: "2026-11-05",
      url: "https://investors.playtika.com/news-releases/news-release-details/playtika-holding-corp-reports-q3-2026-financial-results",
    },
    changes: [
      {
        kind: "Measured differently",
        title: "Disney Solitaire is now described by the year, not the quarter",
        before: "CEO says it grew again in the quarter. Revenue up 15.5% on the quarter.",
        after: "CEO cites 88% growth on the year. Revenue fell 21.9% on the quarter.",
      },
      {
        kind: "Better outlook",
        title: "Full-year outlook moved up within the same range",
        before: "Expects the lower end of its ranges, citing cautious consumer spending.",
        after: "Expects around the midpoint. The spending caution is gone.",
      },
      {
        kind: "New",
        title: "Strategic review ends with no sale",
        before: "The review appears only in a footnote about costs.",
        after: "Opens with the board's decision to stay independent and public.",
      },
      {
        kind: "Bigger decline",
        title: "Bingo Blitz revenue fell faster",
        before: "Down 9.5% on the year.",
        after: "Down 18.2% on the year.",
      },
      {
        kind: "Bigger decline",
        title: "Fewer people are paying",
        before: "Daily paying users down 2.9% on the year.",
        after: "Down 5.9% on the year.",
      },
    ],
  },
  NTES: {
    document: "earnings release",
    previous: {
      period: "Q2 2026",
      date: "2026-08-20",
      url: "https://netease.gcs-web.com/news-releases/news-release-details/netease-announces-second-quarter-and-interim-2026-unaudited",
    },
    current: {
      period: "Q3 2026",
      date: "2026-11-19",
      url: "https://netease.gcs-web.com/news-releases/news-release-details/netease-announces-third-quarter-2026-unaudited-financial-results",
    },
    changes: [
      {
        kind: "Direction changed",
        title: "Games revenue went from growth to decline",
        before: "Up 9.7% on the year.",
        after: "Down 1.7% on the year.",
      },
      {
        kind: "Dropped",
        title: "Sea of Remnants is no longer mentioned",
        before: "Named as a new game launched in China in July.",
        after: "No mention of the game.",
      },
      {
        kind: "New",
        title: "Ananta has a launch date",
        before: "Development described as on track, with no date.",
        after: "Global launch scheduled for January 15, 2027.",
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
