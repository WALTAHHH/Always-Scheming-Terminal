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
});
