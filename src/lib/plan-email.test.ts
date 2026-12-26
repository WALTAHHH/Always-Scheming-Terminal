import { expect, it } from "vitest";
import { PLANS } from "@/app/pricing/plans";
import { renderPlanReceiptEmail, renderPlanRequestEmail } from "./plan-email";

const api = PLANS.find((p) => p.id === "api")!;
const request = { plan: api, billing: "monthly" as const, email: `o'brien+<b>@example.com`, place: "Company page" };

it("tells the owner who, which plan, and how to answer", () => {
  const { html, text } = renderPlanRequestEmail(request);
  expect(text).toBe(
    ["Someone wants API, monthly", "", "Reply to this email and it goes straight to them.", "", "Account: o'brien+<b>@example.com", "Plan: API, $149 a month", "From: Company page", "", "Sent by the plan buttons on Always Scheming Terminal."].join("\n"),
  );
  expect(html).not.toContain("<b>");
  expect(html).toContain("%2B%3Cb%3E@example.com");
});

it("tells the person nothing was charged, and links back", () => {
  const { html, text } = renderPlanReceiptEmail(request, "https://t.example");
  expect(text).toContain("We'll let you know when API is ready on your account. Nothing has been charged.");
  expect(text).toContain("Back to the terminal: https://t.example/");
  expect(html).not.toContain("<b>");
});
