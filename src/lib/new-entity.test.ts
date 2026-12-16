import { describe, expect, it } from "vitest";
import { ENTITY_SEGMENTS, parseNewEntity } from "./new-entity";

describe("parseNewEntity", () => {
  it("defaults to a private company with no segment", () => {
    expect(parseNewEntity({ canonical_name: "  Disney  " })).toEqual({
      ok: true,
      value: { canonical_name: "Disney", entity_type: "company", segment: null, is_public: false, ticker: null },
    });
  });

  it("accepts a known segment and upper-cases the ticker", () => {
    const r = parseNewEntity({ canonical_name: "Disney", segment: ENTITY_SEGMENTS[0], is_public: true, ticker: "dis" });
    expect(r).toMatchObject({ ok: true, value: { segment: ENTITY_SEGMENTS[0], is_public: true, ticker: "DIS" } });
  });

  it.each([
    [{}, "Name is required"],
    [{ canonical_name: "x".repeat(121) }, "120"],
    [{ canonical_name: "Disney", entity_type: "planet" }, "Type must be"],
    [{ canonical_name: "Disney", segment: "Theme parks" }, "Unknown segment"],
    [{ canonical_name: "Disney", ticker: "DIS; drop" }, "Ticker"],
    [null, "JSON object"],
    [{ canonical_name: "*" }, "can't contain"],
  ])("rejects %j", (body, message) => {
    const r = parseNewEntity(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });
});

import { parseEntityUpdate } from "./new-entity";

describe("parseEntityUpdate", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";

  it("keeps only ticker, public flag and segment", () => {
    expect(parseEntityUpdate({ id, ticker: " dis ", is_public: true, canonical_name: "Evil", parent_id: id })).toEqual({
      ok: true,
      value: { id, changes: { ticker: "DIS", is_public: true } },
    });
  });

  it("clears the ticker when an entity is made private", () => {
    expect(parseEntityUpdate({ id, is_public: false, ticker: "DIS" })).toMatchObject({
      ok: true,
      value: { changes: { is_public: false, ticker: null } },
    });
  });

  it.each([
    [{ ticker: "DIS" }, "valid entity id"],
    [{ id: "not-a-uuid", ticker: "DIS" }, "valid entity id"],
    [{ id }, "Nothing to change"],
    [{ id, ticker: "DIS; drop" }, "Ticker"],
    [{ id, is_public: "yes" }, "true or false"],
    [{ id, segment: "Theme parks" }, "Unknown segment"],
    [{ id, ticker: "DIS" }, "is_public: true"],
  ])("rejects %j", (body, message) => {
    const r = parseEntityUpdate(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });
});

import { parseAliasRemoval } from "./new-entity";

describe("parseAliasRemoval", () => {
  it("needs a uuid and an alias", () => {
    expect(parseAliasRemoval({ entity_id: "123e4567-e89b-12d3-a456-426614174000", alias: "X" }).ok).toBe(true);
    expect(parseAliasRemoval({ entity_id: "nope", alias: "X" }).ok).toBe(false);
    expect(parseAliasRemoval({ entity_id: "123e4567-e89b-12d3-a456-426614174000", alias: " " }).ok).toBe(false);
  });
});
