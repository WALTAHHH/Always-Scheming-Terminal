import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

// Look work is judged from screenshots; this pins the classes that produce the
// phone order (price, coverage, chart) so a refactor can't silently undo it.
const source = readFileSync("src/components/CompanyDrawer.tsx", "utf-8");

function classesOf(testId: string): string {
  const m = source.match(new RegExp(`className="([^"]*)"[^>]*data-testid="${testId}"`));
  return m ? m[1] : "";
}

describe("CompanyDrawer on phones", () => {
  it("puts recent coverage before the chart on phones and after it from sm up", () => {
    const coverage = classesOf("drawer-coverage");
    const chart = classesOf("drawer-chart-section");
    expect(coverage).toMatch(/\border-3\b/);
    expect(coverage).toMatch(/\bsm:order-5\b/);
    expect(chart).toMatch(/\border-4\b/);
    expect(chart).toMatch(/\bsm:order-3\b/);
    expect(source).toContain('className="flex-1 overflow-y-auto relative flex flex-col"');
  });

  it("shows the company description in the header for public companies too", () => {
    expect(source).toMatch(/companyData\?\.description && \(\s*<p[^>]*data-testid="drawer-description"/);
  });
});
