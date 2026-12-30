/** The companies whose earnings reports are checked every day (decision 028). */

import type { EarningsComparison } from "@/lib/earnings-changes";

export interface FilingCompany {
  ticker: string;
  /** The SEC's company number. */
  cik: number;
  /** US companies report on 8-K, foreign ones on 6-K. */
  form: "8-K" | "6-K";
  document: EarningsComparison["document"];
  /** Month the fiscal year ends in, 1 to 12. */
  yearEnd: number;
  /** The company names its fiscal year after the year it starts in, not the one it ends in. */
  yearNamedByStart?: true;
  /** The report is the filing's main document with these words near the top, not exhibit 99.1. */
  mainDocument?: RegExp;
  /** Shortest full report, for a company whose reports are briefer than most. */
  minChars?: number;
}

export const FILING_COMPANIES: readonly FilingCompany[] = [
  { ticker: "RBLX", cik: 1315098, form: "8-K", document: "shareholder letter", yearEnd: 12 },
  { ticker: "TTWO", cik: 946581, form: "8-K", document: "earnings release", yearEnd: 3 },
  { ticker: "U", cik: 1810806, form: "8-K", document: "earnings release", yearEnd: 12 },
  { ticker: "PLTK", cik: 1828016, form: "8-K", document: "earnings release", yearEnd: 12 },
  { ticker: "NTES", cik: 1110646, form: "6-K", document: "earnings release", yearEnd: 12 },
  { ticker: "SE", cik: 1703399, form: "6-K", document: "earnings release", yearEnd: 12 },
  {
    ticker: "SONY", cik: 313838, form: "6-K", document: "earnings release", yearEnd: 3, yearNamedByStart: true,
    // The results presentation: the only filing with forecasts and reasons for each segment.
    mainDocument: /presentation material for the earnings announcement/i,
  },
  // Its reports run about 9,600 to 16,000 characters, its other news up to about 7,100.
  { ticker: "GDEV", cik: 1848739, form: "6-K", document: "earnings release", yearEnd: 12, minChars: 8_000 },
];
