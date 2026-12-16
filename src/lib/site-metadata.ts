/**
 * Site-wide metadata for search engines and AI crawlers (GEO).
 *
 * Only the sign-in page and the discovery files are public, so these tags and
 * the JSON-LD block in the root layout are what a crawler learns about AST:
 * what it is, who runs it, and where the API, its OpenAPI spec, the MCP
 * discovery file, llms.txt and the RSS feed live.
 */
import type { Metadata } from "next";
import { getSiteUrl } from "@/lib/email";

export const SITE_NAME = "Always Scheming Terminal";
export const SITE_TITLE = "Always Scheming | Terminal";
export const SITE_DESCRIPTION =
  "Gaming industry intelligence for investors: a live news feed scored for investment relevance, " +
  "signals on M&A, funding, earnings and launches, company and market data, and a REST API with MCP tools for agents.";

/** Paths of the public discovery files, relative to the site origin. */
export const DISCOVERY = {
  llms: "/llms.txt",
  openapi: "/api/v1/openapi.json",
  mcp: "/.well-known/mcp.json",
  rss: "/api/feed.xml",
} as const;

export function siteMetadata(siteUrl: string = getSiteUrl()): Metadata {
  return {
    metadataBase: new URL(siteUrl),
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    keywords: [
      "gaming industry",
      "video game stocks",
      "gaming investment",
      "gaming M&A",
      "games industry news",
      "investment signals",
      "MCP server",
      "gaming API",
    ],
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      images: [{ url: "/android-chrome-512x512.png", width: 512, height: 512, alt: SITE_NAME }],
    },
    twitter: {
      card: "summary",
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      images: ["/android-chrome-512x512.png"],
    },
  };
}

/** schema.org description of the site, its publisher and its API. */
export function siteJsonLd(siteUrl: string = getSiteUrl()): Record<string, unknown> {
  const abs = (path: string) => `${siteUrl}${path}`;
  const org = { "@type": "Organization", "@id": abs("/#org"), name: "Always Scheming", url: siteUrl, logo: abs("/logo.png") };
  return {
    "@context": "https://schema.org",
    "@graph": [
      org,
      {
        "@type": "WebSite",
        "@id": abs("/#website"),
        name: SITE_NAME,
        url: siteUrl,
        description: SITE_DESCRIPTION,
        publisher: { "@id": org["@id"] },
      },
      {
        "@type": "WebAPI",
        "@id": abs("/#api"),
        name: `${SITE_NAME} API`,
        description:
          "REST API (/api/v1) and MCP server for gaming-industry news items, investment signals, companies and RAG briefs. API key required for most endpoints.",
        // The API explorer needs sign-in, so the spec is the public documentation.
        documentation: abs(DISCOVERY.openapi),
        termsOfService: siteUrl,
        provider: { "@id": org["@id"] },
        url: abs("/api/v1"),
        subjectOf: [
          { "@type": "DigitalDocument", name: "OpenAPI specification", url: abs(DISCOVERY.openapi), encodingFormat: "application/json" },
          { "@type": "DigitalDocument", name: "MCP discovery file", url: abs(DISCOVERY.mcp), encodingFormat: "application/json" },
          { "@type": "DigitalDocument", name: "llms.txt", url: abs(DISCOVERY.llms), encodingFormat: "text/markdown" },
        ],
      },
    ],
  };
}

/** JSON for a <script type="application/ld+json">, with `<` escaped so it cannot close the tag. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
