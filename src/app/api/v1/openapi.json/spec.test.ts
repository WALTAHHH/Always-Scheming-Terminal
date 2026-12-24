import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "fs";
import { SIGNAL_TYPES } from "@/lib/signal-prompt";

const spec = JSON.parse(readFileSync("public/api/v1/openapi.json", "utf-8"));

describe("OpenAPI spec", () => {
  it("names an absolute server URL, so a client that fetched the spec elsewhere can call the API", () => {
    expect(spec.servers[0].url).toBe("https://terminal.always-scheming.com/api/v1");
  });

  it("documents the brief endpoint with its required query", () => {
    const op = spec.paths["/brief"]?.post;
    expect(op).toBeDefined();
    expect(op.requestBody.content["application/json"].schema.required).toEqual(["query"]);
    expect(Object.keys(op.responses)).toEqual(expect.arrayContaining(["200", "400", "401", "403"]));
  });

  it("lists the same signal types the API accepts", () => {
    for (const path of ["/signals", "/items"]) {
      const p = spec.paths[path].get.parameters.find((x: { name: string }) => x.name === "signal_type");
      expect(p.schema.enum).toEqual([...SIGNAL_TYPES]);
    }
  });

  it("only documents routes that exist", () => {
    for (const path of Object.keys(spec.paths)) {
      const dir = "src/app/api/v1" + path.replace(/\{(\w+)\}/g, "[$1]");
      expect(existsSync(`${dir}/route.ts`), `${path} has no route file`).toBe(true);
    }
    expect(readdirSync("src/app/api/v1")).toContain("brief");
  });

  it("documents every method the API routes answer, and no others", () => {
    // Not for API keys: the web app calls these with the reader's session, and
    // openapi.json is the spec itself. A new route goes in the spec or here.
    const appOnly = ["/alerts", "/alerts/{id}", "/watchlist", "/openapi.json"];
    const root = "src/app/api/v1";
    const inCode = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /(^|\/)route\.ts$/.test(f))
      .flatMap((f) => {
        const path = "/" + f.replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, "{$1}");
        const methods = readFileSync(`${root}/${f}`, "utf-8").matchAll(/export (?:(?:async )?function|const) (GET|POST|PUT|PATCH|DELETE)\b/g);
        return [...methods].map((m) => ({ path, op: `${m[1]} ${path}` }));
      });
    for (const path of appOnly) expect(inCode.some((r) => r.path === path), `${path} is gone`).toBe(true);
    const inSpec = Object.entries(spec.paths).flatMap(([path, ops]) =>
      Object.keys(ops as object).map((method) => `${method.toUpperCase()} ${path}`)
    );
    expect(inSpec.sort()).toEqual(inCode.filter((r) => !appOnly.includes(r.path)).map((r) => r.op).sort());
  });
});
