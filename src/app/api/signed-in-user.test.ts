import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

/** Every route file under src/app/api. */
function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === "route.ts" ? [path] : [];
  });
}

describe("API routes identify the signed-in user with getUser()", () => {
  const files = routeFiles(resolve(process.cwd(), "src/app/api"));

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("uses getSession() in none of them", () => {
    const using = files.filter((file) => /\.getSession\s*\(/.test(readFileSync(file, "utf8")));
    expect(using).toEqual([]);
  });
});
