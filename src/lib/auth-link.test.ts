import { describe, it, expect } from "vitest";
import { emailLinkErrorText, hasEmailLink, parseEmailLink } from "./auth-link";

describe("parseEmailLink", () => {
  it("reads an admin invite's implicit tokens from the hash", () => {
    const link = parseEmailLink(
      "?next=%2F",
      "#access_token=AT&expires_in=3600&refresh_token=RT&token_type=bearer&type=invite"
    );
    expect(link).toEqual({ kind: "tokens", accessToken: "AT", refreshToken: "RT", type: "invite" });
  });

  it("needs both tokens before treating the hash as a session", () => {
    expect(parseEmailLink("", "#access_token=AT&type=invite").kind).toBe("none");
  });

  it("reads a token_hash link with its type", () => {
    expect(parseEmailLink("?token_hash=TH&type=recovery", "")).toEqual({
      kind: "token_hash",
      tokenHash: "TH",
      type: "recovery",
    });
  });

  it("ignores a token_hash with an unknown type", () => {
    expect(parseEmailLink("?token_hash=TH&type=bogus", "").kind).toBe("none");
  });

  it("reads a PKCE code from the query", () => {
    expect(parseEmailLink("?code=abc", "")).toEqual({ kind: "code", code: "abc" });
  });

  it("reports an expired link from the hash", () => {
    const link = parseEmailLink(
      "",
      "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"
    );
    expect(link).toEqual({
      kind: "error",
      code: "otp_expired",
      message: "Email link is invalid or has expired",
    });
  });

  it("finds nothing on a plain login URL", () => {
    expect(parseEmailLink("?next=%2F", "")).toEqual({ kind: "none" });
    expect(hasEmailLink("?next=%2F", "")).toBe(false);
    expect(hasEmailLink("", "#access_token=AT&refresh_token=RT")).toBe(true);
  });
});

describe("emailLinkErrorText", () => {
  it("explains an expired link in plain words", () => {
    expect(emailLinkErrorText("otp_expired", "x")).toMatch(/expired or was already used/);
  });
  it("passes other messages through", () => {
    expect(emailLinkErrorText(null, "boom")).toBe("This link didn't work: boom");
  });
});
