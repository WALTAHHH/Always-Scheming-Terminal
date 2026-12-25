import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ currentUser: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/current-user", () => ({ currentUser: m.currentUser }));
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: m.sendEmail }));
import { POST } from "./route";

const asked = { plan: "Pro", billing: "yearly", from: "AST pricing page" };
const post = (body: unknown) => POST(new NextRequest("http://x/api/plan-request", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.stubEnv("PLAN_REQUEST_TO", "owner@example.com");
  m.currentUser.mockReset().mockResolvedValue({ id: "u1", email: "reader@example.com" });
  m.sendEmail.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllEnvs());

it("emails the owner, then a receipt to the account, each answering to the other", async () => {
  expect((await post(asked)).status).toBe(200);
  const [owner, receipt] = m.sendEmail.mock.calls.map(([input]) => input);
  expect(m.sendEmail).toHaveBeenCalledTimes(2);
  expect(owner).toMatchObject({ to: "owner@example.com", replyTo: "reader@example.com", subject: "Pro request from reader@example.com" });
  expect(receipt).toMatchObject({ to: "reader@example.com", replyTo: "owner@example.com", subject: "We have your request for Pro" });
  for (const email of [owner, receipt]) {
    expect(email.text).toContain("Pro, $290 a year");
    expect(email.html).toContain("Pro, $290 a year");
  }
});

it("sends nothing until PLAN_REQUEST_TO says who reads requests", async () => {
  vi.stubEnv("PLAN_REQUEST_TO", " ");
  expect((await post(asked)).status).toBe(503);
  expect(m.sendEmail).not.toHaveBeenCalled();
});

it("never writes to an address from the request", async () => {
  await post({ ...asked, email: "victim@example.com", to: "victim@example.com" });
  expect(JSON.stringify(m.sendEmail.mock.calls)).not.toContain("victim");
});

it("uses the same key for the same request, so pressing again sends nothing new", async () => {
  await post(asked);
  await post(asked);
  await post({ ...asked, billing: "monthly" });
  const keys = m.sendEmail.mock.calls.map(([input]) => input.idempotencyKey);
  expect(keys.slice(0, 2)).toEqual(keys.slice(2, 4));
  expect(new Set(keys).size).toBe(4);
});

it("refuses signed-out callers and requests no button makes", async () => {
  for (const bad of [null, {}, { ...asked, plan: "Free" }, { ...asked, billing: "weekly" }, { ...asked, from: "<b>x</b>" }]) {
    expect((await post(bad)).status).toBe(400);
  }
  m.currentUser.mockResolvedValue(null);
  expect((await post(asked)).status).toBe(401);
  expect(m.sendEmail).not.toHaveBeenCalled();
});

it("fails without a receipt when the owner's email is refused, and not when only the receipt is", async () => {
  m.sendEmail.mockResolvedValueOnce({ ok: false });
  expect((await post(asked)).status).toBe(502);
  expect(m.sendEmail).toHaveBeenCalledTimes(1);
  m.sendEmail.mockReset().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
  expect((await post(asked)).status).toBe(200);
});
