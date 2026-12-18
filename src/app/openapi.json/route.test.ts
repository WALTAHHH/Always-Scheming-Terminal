import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { GET, HEAD } from "./route";

describe("/openapi.json", () => {
  it("redirects to the v1 spec with a relative Location, so no build-time host leaks in", async () => {
    for (const handler of [GET, HEAD]) {
      const res = await handler();
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe("/api/v1/openapi.json");
    }
  });

  it("is not prerendered as static content", () => {
    const src = readFileSync("src/app/openapi.json/route.ts", "utf-8");
    expect(src).not.toMatch(/export const dynamic\s*=\s*['"]force-static['"]/);
  });
});
