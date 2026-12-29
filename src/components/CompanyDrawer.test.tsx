/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect } from "vitest";
import React from "react";
import { readFileSync } from "fs";
import { renderToString } from "react-dom/server";
import { DrawerContent, parseCompanyDeepLink } from "./CompanyDrawer";
import type { EntityData } from "@/lib/entity-client";

// Source-assertion + renderToString patterns only (no jsdom/RTL) per repo convention.
const source = readFileSync("src/components/CompanyDrawer.tsx", "utf-8");

const entity: EntityData = {
  id: "ent-123",
  canonical_name: "Acme Corp",
  entity_type: "company",
  ticker: null,
  exchange: null,
  is_public: false,
  ir_url: null,
  sec_url: null,
  segment: null,
  market_cap_b: null,
  entity_aliases: [],
};

function render(companyData: EntityData | null) {
  return renderToString(
    <DrawerContent companyName="Acme Corp" companyData={companyData} onClose={() => {}} />
  );
}

// A public, listed entity — needed for the chart (and its range selector) to
// render at all; a private entity short-circuits to "no share price".
const listedEntity: EntityData = {
  ...entity,
  id: "ent-listed",
  ticker: "ACME",
  exchange: "NASDAQ",
  is_public: true,
};

describe("CompanyDrawer header line (decision 065)", () => {
  it("shows the segment, for listed and private companies alike", () => {
    for (const e of [listedEntity, entity]) {
      const html = render({ ...e, segment: "Major Asian Publishers" });
      expect(html.match(/Major Asian Publishers/g)).toHaveLength(1);
      expect(html).toContain('data-testid="drawer-segment"');
    }
  });

  it("never shows a stored description, and has no empty line without a segment", () => {
    const html = render({ ...listedEntity, description: "sold western studios" } as EntityData);
    expect(html).not.toContain("sold western studios");
    expect(html).not.toContain("drawer-segment");
  });
});

describe("CompanyDrawer watch star (spec §5.1)", () => {
  it("renders the watch star in the header when the entity id is known", () => {
    const html = render(entity);
    expect(html).toContain("☆");
    expect(html).toContain("Watch");
    expect(html).toContain('aria-pressed="false"');
  });
  it("shows a disabled 'Sign in to watch' star before auth resolves", () => {
    const html = render(entity);
    // isAuthed starts null → treated as unauthenticated until the session check.
    expect(html).toContain("Sign in to watch");
    expect(html).toContain("disabled");
  });

  it("does not render the star when there is no entity id", () => {
    const html = render(null);
    expect(html).not.toContain("Sign in to watch");
    expect(html).not.toContain("☆");
  });

  it("preserves dialog / focus a11y behaviour", () => {
    const html = render(entity);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="drawer-title"');
    expect(html).toContain("Close drawer");
    // Close button keeps its autoFocus (SSR renders autofocus attr).
    expect(source).toContain('autoFocus aria-label="Close drawer"');
  });

  it("places the star next to (before) the close button", () => {
    const star = source.indexOf("Sign in to watch");
    const close = source.indexOf('aria-label="Close drawer"');
    expect(star).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(-1);
    expect(star).toBeLessThan(close);
  });

  it("uses the watchlist client for the initial star state and a status-aware toggle", () => {
    expect(source).toContain('import { fetchWatchedEntityIds } from "@/lib/watchlist"');
    expect(source).toContain("fetchWatchedEntityIds()");
    // The toggle must not use the boolean-only helpers: they hide the HTTP
    // status, which is what made the star revert silently (AST t_7a718c60).
    expect(source).toContain("toggleWatchlistEntry(entityId, next)");
    expect(source).not.toContain("watchEntity(entityId)");
    expect(source).not.toContain("unwatchEntity(entityId)");
  });

  it("optimistically updates the star, reverts, and reports the failure", () => {
    expect(source).toContain("setIsWatched(next)");
    expect(source).toContain("setIsWatched(!next)");
    expect(source).toContain("setWatchError(watchlistErrorMessage(status))");
    // 401 gets its own path: demote to the 'Sign in to watch' affordance.
    expect(source).toContain("if (status === 401) setIsAuthed(false)");
  });

  it("renders an inline alert (never a silent revert) and maps status → text", () => {
    expect(source).toContain('role="alert"');
    expect(source).toContain("{watchError && (");
    expect(source).toContain('"Sign in to update your watchlist"');
    expect(source).toContain("Couldn't update watchlist");
  });

  it("only renders the star when companyData?.id is present", () => {
    expect(source).toContain("{companyData?.id && (");
  });
});

describe("CompanyDrawer news markers (fixed pixel size)", () => {
  it("sizes the dots in CSS pixels, not viewBox units", () => {
    expect(source).toContain("const NEWS_MARKER_IDLE_PX = 6;");
    expect(source).toContain("const NEWS_MARKER_HOVER_PX = 9;");
    expect(source).toContain("const NEWS_MARKER_HIT_PX = 16;");
  });

  it("renders the markers as HTML overlays positioned from x/y percentages", () => {
    expect(source).toContain("data-news-marker={marker.date}");
    expect(source).toContain("left: `${(marker.x / width) * 100}%`");
    expect(source).toContain("top: `${(marker.y / height) * 100}%`");
    expect(source).toContain("width: NEWS_MARKER_HIT_PX");
    expect(source).toContain("height: NEWS_MARKER_HIT_PX");
  });

  it("gives the dot a 1px dark outline via box-shadow (not a scaled stroke)", () => {
    expect(source).toContain("boxShadow: `0 0 0 1px ${NEWS_MARKER_OUTLINE}`");
  });

  it("no longer draws a stretched SVG circle marker", () => {
    // The chart viewBox is stretched with preserveAspectRatio="none", so any SVG
    // circle would render as an ellipse; the news dots must be HTML overlays.
    expect(source).not.toContain("<circle");
  });

  it("keeps the marker interactive (click + hover handlers)", () => {
    expect(source).toContain("onClick={(e) => handleMarkerClick(marker, e)}");
    expect(source).toContain("onMouseEnter={() => setHoveredMarkerId(marker.item.id)}");
  });
});

describe("CompanyDrawer deep link (?company=)", () => {
  it("parses the entity name out of the query string", () => {
    expect(parseCompanyDeepLink("?company=Acme%20Games")).toBe("Acme Games");
    expect(parseCompanyDeepLink("?foo=1&company=Cobalt%20Studios")).toBe(
      "Cobalt Studios"
    );
    // decoded percent-encoded reserved characters come back intact
    expect(parseCompanyDeepLink("?company=A%20%26%20B")).toBe("A & B");
    // a `+` is a space in a query value, matching what the digest link emits
    expect(parseCompanyDeepLink("?company=Acme+Games")).toBe("Acme Games");
  });

  it("returns null when the param is absent or blank", () => {
    expect(parseCompanyDeepLink("")).toBeNull();
    expect(parseCompanyDeepLink("?company=")).toBeNull();
    expect(parseCompanyDeepLink("?company=%20%20")).toBeNull();
    expect(parseCompanyDeepLink("?other=1")).toBeNull();
  });

  it("opens the drawer from the query param on mount", () => {
    // Source assertion (no jsdom in this repo): the portal reads the deep link
    // once on mount and routes it through the same setter the drawer uses.
    expect(source).toContain("parseCompanyDeepLink(window.location.search)");
    expect(source).toContain("if (name) setSelectedCompany(name)");
  });
});

describe("CompanyDrawer default chart range (t_21b0b117)", () => {
  it("defaults the chart range to 1mo (not 3mo)", () => {
    expect(source).toContain('const DEFAULT_CHART_RANGE: ChartRange = "1mo";');
    expect(source).toContain("useState<ChartRange>(DEFAULT_CHART_RANGE)");
    // The old 3mo default must be gone.
    expect(source).not.toContain('useState<ChartRange>("3mo")');
  });

  it("renders the 1M range button as the selected default", () => {
    const html = render(listedEntity);
    // The selected button carries the accent + semibold classes and the 1M label.
    expect(html).toMatch(/text-ast-accent font-semibold[^>]*>1M<\/button>/);
  });

  it("resets the range to the default when the drawer opens for a different company", () => {
    // The reset is keyed on the company identity (id + name), never on the
    // range, so a manual selection survives a same-company refresh.
    expect(source).toContain("setChartRange(DEFAULT_CHART_RANGE)");
    expect(source).toContain("}, [companyData?.id, companyName]);");
  });
});

describe("CompanyDrawer private-entity handling (AST t_64cba19d — EA went private)", () => {
  // A private company (delisted / taken private) keeps its row but must never
  // show a ticker header or fire a Yahoo quote fetch — even if a stale
  // historical ticker is still present on the row.
  const privateWithStaleTicker: EntityData = {
    ...entity,
    canonical_name: "Electronic Arts",
    ticker: "EA",
    exchange: "NASDAQ",
    is_public: false,
  };
  const publicEntity: EntityData = {
    ...entity,
    canonical_name: "Acme Public Co",
    ticker: "ACME",
    exchange: "NASDAQ",
    is_public: true,
  };

  it("skips the stock fetch for a private entity even when a ticker is present", () => {
    // The guard must short-circuit on is_public === false, not just a missing ticker.
    expect(source).toContain("!companyData || !companyData.ticker || companyData.is_public === false) return;");
  });

  it("hides the ticker header for a private entity", () => {
    expect(source).toContain(
      "{companyData?.ticker && !parent && companyData.is_public && ("
    );
    const html = render(privateWithStaleTicker);
    expect(html).not.toContain("EA · NASDAQ");
    expect(html).not.toContain("NASDAQ");
  });

  it("renders the private annotation instead of the price view for a private entity", () => {
    expect(source).toContain("!!companyData?.ticker && companyData.is_public !== false");
    const html = render(privateWithStaleTicker);
    expect(html).toContain("Private company, so no share price");
  });

  it("still shows the ticker header for a public entity", () => {
    const html = render(publicEntity);
    // React inserts `<!-- -->` between adjacent text nodes, so assert on the parts.
    expect(html).toContain("ACME");
    expect(html).toContain("NASDAQ");
    expect(html).not.toContain("Private company, so no share price");
  });
});

describe("CompanyDrawer 'Show in USD' toggle (t_4ced94a8)", () => {
  it("renders a role=switch control only for a non-USD quote", () => {
    expect(source).toContain('role="switch"');
    expect(source).toContain('aria-label="Show prices in USD"');
    expect(source).toContain('Show in USD');
    // Gated on a quote whose currency is not USD.
    expect(source).toMatch(/currency\?\.toUpperCase\(\)\s*!==\s*"USD"/);
  });

  it("defaults off and persists the choice in localStorage", () => {
    expect(source).toContain("ast-drawer-show-usd");
    expect(source).toContain("useState(false)");
    expect(source).toMatch(/localStorage\.getItem\(SHOW_USD_STORAGE_KEY\) === "1"/);
    expect(source).toMatch(/localStorage\.setItem\(\s*SHOW_USD_STORAGE_KEY/);
  });

  it("converts price, change, market cap, 52W range and chart via the shared helper", () => {
    expect(source).toContain('import { marketCapRate, resolveUsdDisplay, type FxRate } from "@/lib/fx"');
    expect(source).toContain("resolveUsdDisplay(quote?.currency, showUsd, fx)");
    // Every displayed figure is scaled by the resolved rate, not the raw value.
    expect(source).toContain("(quote?.price ?? 0) * rate");
    expect(source).toContain("(quote?.change ?? 0) * rate");
    expect(source).toContain("(quote?.marketCap ?? 0) * marketCapRate(quote?.currency, display)");
    expect(source).toContain("(quote?.fiftyTwoWeekHigh ?? 0) * rate");
    expect(source).toContain("(quote?.fiftyTwoWeekLow ?? 0) * rate");
    // Chart history is converted before it reaches the chart.
    expect(source).toContain("close: h.close * rate");
    expect(source).toContain("history={chartHistory}");
    expect(source).toContain("Math.max(...closes), display.currency)");
  });

  it("disables the switch when no FX rate is available", () => {
    expect(source).toContain("canConvertToUsd");
    expect(source).toContain("disabled={!canConvertToUsd}");
    expect(source).toContain("FX rate unavailable");
  });
});
