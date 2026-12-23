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
}

export const FILING_COMPANIES: readonly FilingCompany[] = [
  { ticker: "RBLX", cik: 1315098, form: "8-K", document: "shareholder letter", yearEnd: 12 },
  { ticker: "TTWO", cik: 946581, form: "8-K", document: "earnings release", yearEnd: 3 },
  { ticker: "U", cik: 1810806, form: "8-K", document: "earnings release", yearEnd: 12 },
  { ticker: "PLTK", cik: 1828016, form: "8-K", document: "earnings release", yearEnd: 12 },
  { ticker: "NTES", cik: 1110646, form: "6-K", document: "earnings release", yearEnd: 12 },
];
