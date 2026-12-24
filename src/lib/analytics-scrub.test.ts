import { describe, expect, it } from "vitest";
import { scrubUrls } from "./analytics-scrub";

describe("scrubUrls", () => {
  it("shortens connect addresses wherever they sit, and nothing else", () => {
    const at = new Date(0);
    expect(
      scrubUrls({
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

  it("removes sign-in codes and tokens and keeps the rest of the address", () => {
    const links = [
      ["https://x.test/auth/set-password#access_token=aa.bb&expires_in=3600&refresh_token=cc&type=invite",
       "https://x.test/auth/set-password#access_token=removed&expires_in=3600&refresh_token=removed&type=invite"],
      ["https://x.test/auth/set-password?token_hash=pkce_1&type=recovery", "https://x.test/auth/set-password?token_hash=removed&type=recovery"],
      ["https://x.test/?code=123-abc", "https://x.test/?code=removed"],
      ["https://x.test/auth/login?next=%2Fa%3Fcode%3Dabc%26q%3D1", "https://x.test/auth/login?next=%2Fa%3Fcode%3Dremoved%26q%3D1"],
    ];
    for (const [address, clean] of links) {
      expect(scrubUrls({ $set_once: { $initial_current_url: address } })).toEqual({ $set_once: { $initial_current_url: clean } });
    }
  });
});
