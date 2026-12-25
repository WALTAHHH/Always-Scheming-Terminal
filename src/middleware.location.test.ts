import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Next.js 16 runs a middleware or proxy file in the repo root instead of
// src/middleware.ts when both exist, and says nothing. The real one is then
// skipped and signed-out visitors can open every page (decision 044).
describe("middleware location", () => {
  const root = process.cwd();
  const names = ["middleware", "proxy"].flatMap((n) => ["ts", "tsx", "js", "mjs"].map((e) => `${n}.${e}`));

  it("has the sign-in gate in src/", () => {
    expect(existsSync(join(root, "src/middleware.ts"))).toBe(true);
  });

  it.each(names)("has no %s in the repo root", (name) => {
    expect(existsSync(join(root, name))).toBe(false);
  });
});
