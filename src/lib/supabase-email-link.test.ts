import { beforeAll, describe, expect, it } from "vitest";

// The reset-email client must use the implicit flow: its links then carry
// tokens in the URL hash and do not depend on a PKCE verifier cookie.
beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "x";
});

describe("createEmailLinkClient", () => {
  it("uses the implicit flow and keeps no session", async () => {
    const { createEmailLinkClient } = await import("./supabase");
    const auth = createEmailLinkClient().auth as unknown as {
      flowType: string;
      persistSession: boolean;
      detectSessionInUrl: boolean;
    };
    expect(auth.flowType).toBe("implicit");
    expect(auth.persistSession).toBe(false);
    expect(auth.detectSessionInUrl).toBe(false);
  });
});
