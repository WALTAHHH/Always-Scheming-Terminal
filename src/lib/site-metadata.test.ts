// Site-wide metadata and JSON-LD for search engines and AI crawlers.

import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { DISCOVERY, jsonLdScript, siteJsonLd, siteMetadata } from "./site-metadata";

const SITE = "https://terminal.example.com";

describe("siteMetadata", () => {
  const meta = siteMetadata(SITE);

  it("resolves relative URLs against the site origin", () => {
    expect(meta.metadataBase?.toString()).toBe(`${SITE}/`);
  });

  it("describes AST for previews and search", () => {
    expect(meta.description).toMatch(/gaming industry intelligence/i);
    expect(meta.openGraph).toMatchObject({ type: "website", siteName: "Always Scheming Terminal" });
    expect(meta.twitter).toMatchObject({ card: "summary" });
  });

  it("does not set a canonical URL, since signed-out visitors are sent to sign-in", () => {
    expect(meta.alternates?.canonical).toBeUndefined();
  });
});

describe("siteJsonLd", () => {
  const ld = siteJsonLd(SITE) as { "@context": string; "@graph": Record<string, unknown>[] };
  const byType = (t: string) => ld["@graph"].find((n) => n["@type"] === t)!;

  it("names the publisher, the site and the API", () => {
    expect(ld["@context"]).toBe("https://schema.org");
    expect(ld["@graph"].map((n) => n["@type"])).toEqual(["Organization", "WebSite", "WebAPI"]);
    expect(byType("WebSite").url).toBe(SITE);
  });

  it("links the API to its OpenAPI spec, MCP file and llms.txt with absolute URLs", () => {
    const docs = (byType("WebAPI").subjectOf as { url: string }[]).map((d) => d.url);
    expect(docs).toEqual([`${SITE}${DISCOVERY.openapi}`, `${SITE}${DISCOVERY.mcp}`, `${SITE}${DISCOVERY.llms}`]);
    expect(byType("WebAPI").documentation).toBe(`${SITE}${DISCOVERY.openapi}`);
  });
});

describe("jsonLdScript", () => {
  it("escapes < so a value cannot close the script tag", () => {
    const out = jsonLdScript({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(JSON.parse(out).name).toBe("</script><script>alert(1)</script>");
  });
});

describe("root layout", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf-8");
  it("uses the site metadata and renders the JSON-LD block", () => {
    expect(layout).toContain("export const metadata: Metadata = siteMetadata();");
    expect(layout).toContain('<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />');
  });
});

describe("public discovery files", () => {
  const llms = readFileSync("public/llms.txt", "utf-8");
  const robots = readFileSync("public/robots.txt", "utf-8");

  it("llms.txt follows the llmstxt.org shape: a title, a summary, then link sections", () => {
    expect(llms.split("\n")[0]).toBe("# Always Scheming Terminal");
    expect(llms).toMatch(/^> .+/m);
    expect(llms).toMatch(/^## /m);
  });

  it("llms.txt points at paths that exist", () => {
    for (const path of [DISCOVERY.openapi, DISCOVERY.mcp, DISCOVERY.rss, "/auth/login"]) {
      expect(llms).toContain(path);
    }
    // The old file named a /login page that does not exist.
    expect(llms).not.toMatch(/\(\/login\)|`\/login`/);
  });

  it("robots.txt points crawlers at llms.txt", () => {
    expect(robots).toMatch(/llms\.txt/);
  });
});
