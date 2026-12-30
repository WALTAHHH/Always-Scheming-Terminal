import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeaderHome } from "./HeaderHome";

describe("HeaderHome", () => {
  it("shows the way back and the page name on any page but home", () => {
    const html = renderToStaticMarkup(<HeaderHome page="Markets" />);
    expect(html).toMatch(/<a[^>]*aria-label="Back to Terminal"[^>]*href="\/"|<a[^>]*href="\/"[^>]*aria-label="Back to Terminal"/);
    expect(html).toContain("←");
    expect(html).toContain(">Markets</span>");
    expect(html).not.toContain("<h1");
    expect(renderToStaticMarkup(<HeaderHome page="Admin" as="h1" />)).toMatch(/<h1[^>]*>Admin<\/h1>/);
  });

  it("shows the full name and no arrow on the home page", () => {
    const html = renderToStaticMarkup(<HeaderHome />);
    expect(html).toContain("Scheming");
    expect(html).not.toContain("←");
  });

  it("is on every page except sign-in, set-password and connect", () => {
    const app = join(process.cwd(), "src/app");
    const pages = (readdirSync(app, { recursive: true }) as string[])
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => /(^|\/)page\.tsx$/.test(f) && !/^(auth|connect)\//.test(f));
    expect(pages.length).toBe(11);
    for (const file of pages) {
      const src = readFileSync(join(app, file), "utf8");
      if (file === "page.tsx") expect(src, file).toContain("<Header />");
      else expect(src, file).toMatch(/<Header(Home)? page=|<LegalPage /);
      expect(src, file).not.toContain("← Terminal");
    }
  });
});
