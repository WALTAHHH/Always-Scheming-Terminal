import { describe, expect, it } from "vitest";
import { scrubConnectUrls } from "./analytics-scrub";

describe("scrubConnectUrls", () => {
  it("shortens connect addresses wherever they sit, and nothing else", () => {
    const at = new Date(0);
    expect(
      scrubConnectUrls({
        event: "$pageview",
        timestamp: at,
        properties: {
          $current_url: "https://x.test/connect?client_id=a&state=secret",
          $referrer: "https://x.test/auth/login?next=%2Fconnect%3Fr%3Dsecret",
          other: "https://x.test/?company=Roblox",
          n: 1,
        },
        $set_once: { list: ["https://x.test/connect?r=secret", null] },
      })
    ).toEqual({
      event: "$pageview",
      timestamp: at,
      properties: {
        $current_url: "https://x.test/connect",
        $referrer: "https://x.test/auth/login?next=%2Fconnect",
        other: "https://x.test/?company=Roblox",
        n: 1,
      },
      $set_once: { list: ["https://x.test/connect", null] },
    });
  });
});
