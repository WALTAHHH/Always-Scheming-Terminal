import { describe, it, expect } from "vitest";
import {
  NOTIFICATION_LEVELS,
  DEFAULT_NOTIFICATION_LEVEL,
  DEFAULT_NOTIFICATION_LEVEL_VALUE,
  notificationLevelForValue,
  notificationLevelById,
  relevanceThresholdLabel,
  customLevelLabel,
} from "./notification-levels";

describe("notification levels (profile-redesign.md §4a)", () => {
  it("defines exactly the three approved presets in order", () => {
    expect(NOTIFICATION_LEVELS).toHaveLength(3);
    expect(NOTIFICATION_LEVELS.map((l) => l.id)).toEqual([
      "top",
      "balanced",
      "broad",
    ]);
  });

  it("pins the approved values (0.90 / 0.65 / 0.45, rescaled in decision 010)", () => {
    expect(NOTIFICATION_LEVELS.map((l) => l.value)).toEqual([0.9, 0.65, 0.45]);
  });

  it("pins the approved labels", () => {
    expect(NOTIFICATION_LEVELS.map((l) => l.label)).toEqual([
      "Top signals only",
      "Balanced",
      "Broad",
    ]);
  });

  it("keeps Balanced as the default (matches the DB default 0.65)", () => {
    expect(DEFAULT_NOTIFICATION_LEVEL).toBe("balanced");
    expect(DEFAULT_NOTIFICATION_LEVEL_VALUE).toBe(0.65);
    expect(notificationLevelById(DEFAULT_NOTIFICATION_LEVEL).value).toBe(0.65);
    // The default mirrors the DB default (migration 034).
    expect(DEFAULT_NOTIFICATION_LEVEL_VALUE).toBe(
      NOTIFICATION_LEVELS.find((l) => l.id === "balanced")!.value,
    );
  });

  it("maps each stored preset value to its level", () => {
    expect(notificationLevelForValue(0.9)?.id).toBe("top");
    expect(notificationLevelForValue(0.65)?.id).toBe("balanced");
    expect(notificationLevelForValue(0.45)?.id).toBe("broad");
    // Old-scale values read as Custom until migration 034 moves them.
    expect(notificationLevelForValue(0.75)).toBeNull();
  });

  it("treats a non-preset value as Custom (null), never coercing it", () => {
    expect(notificationLevelForValue(0.62)).toBeNull();
    expect(notificationLevelForValue(0)).toBeNull();
    expect(notificationLevelForValue(1)).toBeNull();
    expect(notificationLevelForValue(0.8)).toBeNull();
  });

  it("returns null for missing / non-finite values", () => {
    expect(notificationLevelForValue(null)).toBeNull();
    expect(notificationLevelForValue(undefined)).toBeNull();
    expect(notificationLevelForValue(NaN)).toBeNull();
    expect(notificationLevelForValue(Infinity)).toBeNull();
  });

  it("matches a value that round-tripped through JSON without drifting", () => {
    // JSON.parse(JSON.stringify(0.9)) etc. must still read as the preset.
    for (const level of NOTIFICATION_LEVELS) {
      const roundTripped = JSON.parse(JSON.stringify(level.value)) as number;
      expect(notificationLevelForValue(roundTripped)?.id).toBe(level.id);
    }
  });

  it("looks a level up by id, falling back to Balanced", () => {
    expect(notificationLevelById("top").label).toBe("Top signals only");
    expect(notificationLevelById("broad").value).toBe(0.45);
    // Unknown id → default (defensive).
    expect(notificationLevelById("nope" as never).id).toBe("balanced");
  });

  it("labels a threshold the same way the digest email does (N+)", () => {
    expect(relevanceThresholdLabel(0.9)).toBe("90+");
    expect(relevanceThresholdLabel(0.75)).toBe("75+");
    expect(relevanceThresholdLabel(0.5)).toBe("50+");
    expect(relevanceThresholdLabel(0.62)).toBe("62+");
  });

  it("labels a custom value verbatim", () => {
    expect(customLevelLabel(0.62)).toBe("Custom: 0.62 (set before this change)");
    expect(customLevelLabel(0.8)).toBe("Custom: 0.80 (set before this change)");
  });
});
