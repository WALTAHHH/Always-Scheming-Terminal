import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { hasValidCronSecret, cronAuthHeaders, chainDepth, shouldChain, chainHeaders, MAX_CHAINED_BATCHES } from "./cron-auth";

const SECRET = "test-secret-0123456789";

function req(headers: Record<string, string> = {}) {
  return new Request("https://example.test/api/ingest", { headers });
}

describe("hasValidCronSecret", () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => {
    process.env.CRON_SECRET = SECRET;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("accepts the exact bearer secret", () => {
    expect(hasValidCronSecret(req({ authorization: `Bearer ${SECRET}` }))).toBe(true);
  });

  it("rejects a request with no authorization header", () => {
    expect(hasValidCronSecret(req())).toBe(false);
  });

  it("rejects the x-vercel-cron header on its own", () => {
    expect(hasValidCronSecret(req({ "x-vercel-cron": "1" }))).toBe(false);
  });

  it("rejects a wrong secret of the same length", () => {
    const wrong = "x".repeat(SECRET.length);
    expect(hasValidCronSecret(req({ authorization: `Bearer ${wrong}` }))).toBe(false);
  });

  it("rejects a wrong secret of a different length", () => {
    expect(hasValidCronSecret(req({ authorization: "Bearer nope" }))).toBe(false);
  });

  it("rejects the bare secret without the Bearer prefix", () => {
    expect(hasValidCronSecret(req({ authorization: SECRET }))).toBe(false);
  });

  it("fails closed when CRON_SECRET is unset", () => {
    delete process.env.CRON_SECRET;
    expect(hasValidCronSecret(req({ authorization: "Bearer undefined" }))).toBe(false);
    expect(hasValidCronSecret(req({ authorization: "Bearer " }))).toBe(false);
    expect(hasValidCronSecret(req())).toBe(false);
  });

  it("fails closed when CRON_SECRET is an empty string", () => {
    process.env.CRON_SECRET = "";
    expect(hasValidCronSecret(req({ authorization: "Bearer " }))).toBe(false);
  });
});

describe("cronAuthHeaders", () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("round-trips through hasValidCronSecret", () => {
    process.env.CRON_SECRET = SECRET;
    expect(hasValidCronSecret(req(cronAuthHeaders()))).toBe(true);
  });

  it("is empty when the secret is unset", () => {
    delete process.env.CRON_SECRET;
    expect(cronAuthHeaders()).toEqual({});
  });
});

describe("batch chaining guards", () => {
  it("reads a non-negative integer depth and defaults to 0", () => {
    expect(chainDepth(req())).toBe(0);
    expect(chainDepth(req({ "x-chain-depth": "2" }))).toBe(2);
    for (const bad of ["-1", "abc", "", "NaN"]) {
      expect(chainDepth(req({ "x-chain-depth": bad }))).toBe(0);
    }
  });

  it("never chains without progress, whatever the backlog", () => {
    expect(shouldChain(0, 0, 12507)).toBe(false);
  });

  it("never chains with nothing remaining", () => {
    expect(shouldChain(0, 10, 0)).toBe(false);
    expect(shouldChain(0, 10, null)).toBe(false);
  });

  it("runs at most MAX_CHAINED_BATCHES batches per trigger", () => {
    let batches = 1;
    let depth = 0;
    while (shouldChain(depth, 100, 12507)) {
      depth++;
      batches++;
      if (batches > 50) break;
    }
    expect(batches).toBe(MAX_CHAINED_BATCHES);
  });

  it("chained headers carry the next depth", () => {
    process.env.CRON_SECRET = SECRET;
    expect(chainHeaders(0)).toEqual({ Authorization: `Bearer ${SECRET}`, "x-chain-depth": "1" });
    delete process.env.CRON_SECRET;
  });
});
