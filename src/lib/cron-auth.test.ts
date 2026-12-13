import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { hasValidCronSecret, cronAuthHeaders } from "./cron-auth";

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
