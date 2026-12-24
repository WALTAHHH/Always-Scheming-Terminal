import type { HistoryPoint, Quote } from "@/lib/companies-list";
import type { FxRate } from "@/lib/fx";

/** Quote and history for one ticker and range, as the Companies views hold them. */
export interface StockEntry {
  quote: Quote | null;
  history: HistoryPoint[];
  loading: boolean;
  /** USD rate for a quote in another currency, when Yahoo has one. */
  fx?: Pick<FxRate, "rate"> | null;
}

/** Listings quoted in a currency's hundredths: pence on London, cents in Johannesburg. */
const SUBUNIT_CURRENCIES: Record<string, string> = { GBp: "p", GBX: "p", ZAc: "c", ZAC: "c" };

export function formatPrice(quote: Pick<Quote, "price" | "currency">): string {
  const subunit = SUBUNIT_CURRENCIES[quote.currency];
  if (subunit) {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: quote.price >= 1000 ? 0 : 1 }).format(quote.price)}${subunit}`;
  }
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: quote.currency || "USD",
      maximumFractionDigits: quote.price >= 1000 ? 0 : 2,
    }).format(quote.price);
  } catch {
    return quote.price.toFixed(2);
  }
}

export function ChangeText({ value, className = "" }: { value: number | null; className?: string }) {
  if (value === null) return <span className={`text-ast-muted ${className}`}>–</span>;
  const up = value >= 0;
  return (
    <span className={`${up ? "text-ast-mint" : "text-ast-pink"} ${className}`}>
      {up ? "▲" : "▼"}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

export function MiniSpark({ history, up }: { history: HistoryPoint[]; up: boolean }) {
  if (history.length < 2) return <div className="w-12 sm:w-[72px] h-6 shrink-0" aria-hidden="true" />;
  const closes = history.map((h) => h.close);
  const min = Math.min(...closes);
  const span = Math.max(...closes) - min || 1;
  const pts = closes
    .map((c, i) => `${((i / (closes.length - 1)) * 100).toFixed(1)},${(95 - ((c - min) / span) * 90).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-12 sm:w-[72px] h-6 shrink-0" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={up ? "#00d4aa" : "#ff6b8a"}
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

