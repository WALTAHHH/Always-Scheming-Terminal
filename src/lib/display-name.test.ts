import { describe, it, expect } from "vitest";
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  validateDisplayName,
} from "./display-name";

describe("normalizeDisplayName", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizeDisplayName("  Ada Lovelace  ")).toBe("Ada Lovelace");
  });

  it("normalises non-strings to an empty string", () => {
    expect(normalizeDisplayName(undefined)).toBe("");
    expect(normalizeDisplayName(null)).toBe("");
    expect(normalizeDisplayName(42)).toBe("");
  });
});

describe("validateDisplayName (shared client + server rules)", () => {
  it("accepts a normal name and returns the trimmed value", () => {
    const r = validateDisplayName("  Tester  ");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("Tester");
    expect(r.error).toBeNull();
  });

  it("accepts a name at exactly the maximum length", () => {
    const value = "a".repeat(DISPLAY_NAME_MAX_LENGTH);
    expect(validateDisplayName(value).ok).toBe(true);
  });

  it("rejects an empty / whitespace-only name", () => {
    const r = validateDisplayName("   ");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/enter a display name/i);
  });

  it("rejects a name longer than the maximum", () => {
    const r = validateDisplayName("a".repeat(DISPLAY_NAME_MAX_LENGTH + 1));
    expect(r.ok).toBe(false);
    expect(r.error).toContain(String(DISPLAY_NAME_MAX_LENGTH));
  });

  it("rejects non-string input", () => {
    expect(validateDisplayName(123).ok).toBe(false);
    expect(validateDisplayName(null).ok).toBe(false);
    expect(validateDisplayName({ name: "x" }).ok).toBe(false);
  });

  it("rejects control characters / line breaks", () => {
    expect(validateDisplayName("Ada\nLovelace").ok).toBe(false);
    expect(validateDisplayName("Ada\tLovelace").ok).toBe(false);
  });

  it("normalises the trimmed value even when it fails later rules", () => {
    const r = validateDisplayName(`  ${"a".repeat(50)}  `);
    expect(r.ok).toBe(false);
    expect(r.value).toBe("a".repeat(50));
  });
});
