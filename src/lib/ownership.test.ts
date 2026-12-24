import { describe, expect, it } from "vitest";
import {
  controllingOwner,
  describeLink,
  parseOwnershipInput,
  splitOwnership,
  type OwnershipRow,
} from "./ownership";

const JAGEX = "11111111-1111-1111-1111-111111111111";
const CVC = "22222222-2222-2222-2222-222222222222";
const HAVELI = "33333333-3333-3333-3333-333333333333";
const CARLYLE = "44444444-4444-4444-4444-444444444444";
const RUNESCAPE_CO = "55555555-5555-5555-5555-555555555555";

const names = new Map([
  [CVC, "CVC Capital Partners"],
  [HAVELI, "Haveli Investments"],
  [CARLYLE, "Carlyle"],
  [RUNESCAPE_CO, "Pipeworks"],
]);

const row = (over: Partial<OwnershipRow>): OwnershipRow => ({
  id: Math.random().toString(36).slice(2),
  owner_id: CVC,
  owned_id: JAGEX,
  role: "co-owner",
  stake_pct: null,
  since: null,
  until: null,
  source_url: null,
  ...over,
});

describe("splitOwnership", () => {
  it("puts two co-owners under owners, current first, then history", () => {
    const own = splitOwnership(
      JAGEX,
      [
        row({ owner_id: HAVELI }),
        row({ owner_id: CARLYLE, role: "controlling", until: "2024-04-30" }),
        row({ owner_id: CVC, stake_pct: "50.00" }),
        row({ owner_id: JAGEX, owned_id: RUNESCAPE_CO, role: "controlling" }),
      ],
      names
    );
    expect(own.owners.map((l) => l.entity.canonical_name)).toEqual(["CVC Capital Partners", "Haveli Investments", "Carlyle"]);
    expect(own.owners[0].stake_pct).toBe(50);
    expect(own.holdings.map((l) => l.entity.canonical_name)).toEqual(["Pipeworks"]);
  });

  it("lists companies it controls before minority stakes", () => {
    const own = splitOwnership(
      JAGEX,
      [
        row({ owner_id: JAGEX, owned_id: CARLYLE, role: "minority" }),
        row({ owner_id: JAGEX, owned_id: RUNESCAPE_CO, role: "controlling" }),
      ],
      names
    );
    expect(own.holdings.map((l) => l.entity.canonical_name)).toEqual(["Pipeworks", "Carlyle"]);
  });

  it("drops rows whose other side has no name or an unknown role", () => {
    const own = splitOwnership(JAGEX, [row({ owner_id: "x" }), row({ role: "friend" })], names);
    expect(own.owners).toEqual([]);
  });
});

describe("controllingOwner", () => {
  it("ignores co-owners and ended parents", () => {
    const own = splitOwnership(
      JAGEX,
      [row({ owner_id: CVC }), row({ owner_id: CARLYLE, role: "controlling", until: "2024-04-30" })],
      names
    );
    expect(controllingOwner(own)).toBeNull();
  });

  it("finds the current parent, and none when there is no owner", () => {
    const own = splitOwnership(JAGEX, [row({ owner_id: CVC, role: "controlling" })], names);
    expect(controllingOwner(own)?.entity.id).toBe(CVC);
    expect(controllingOwner({ owners: [], holdings: [] })).toBeNull();
  });
});

describe("describeLink", () => {
  it.each([
    [{ role: "co-owner", stake_pct: null, since: "2024-04-30", until: null }, "co-owner, since 2024"],
    [{ role: "minority", stake_pct: 40, since: null, until: null }, "minority stake, 40%"],
    [{ role: "minority", stake_pct: 12.5, since: null, until: null }, "minority stake, 12.5%"],
    [{ role: "controlling", stake_pct: null, since: "2020-01-01", until: "2024-04-30" }, "parent, until 2024"],
  ] as const)("%j → %s", (link, text) => {
    expect(describeLink(link)).toBe(text);
  });
});

describe("parseOwnershipInput", () => {
  const ok = { owner_id: CVC, owned_id: JAGEX, role: "co-owner" };

  it("accepts the minimum and turns empty optionals into null", () => {
    expect(parseOwnershipInput({ ...ok, stake_pct: "", since: "", source_url: "" })).toEqual({
      ok: true,
      value: { ...ok, stake_pct: null, since: null, source_url: null },
    });
  });

  it("accepts a stake as text, a date and a link", () => {
    const r = parseOwnershipInput({ ...ok, stake_pct: "40", since: "2024-04-30", source_url: "https://example.com/deal" });
    expect(r).toEqual({
      ok: true,
      value: { ...ok, stake_pct: 40, since: "2024-04-30", source_url: "https://example.com/deal" },
    });
  });

  it.each([
    [null],
    [{ ...ok, owner_id: "nope" }],
    [{ ...ok, owner_id: JAGEX }],
    [{ ...ok, role: "parent" }],
    [{ ...ok, stake_pct: 0 }],
    [{ ...ok, stake_pct: 101 }],
    [{ ...ok, stake_pct: "lots" }],
    [{ ...ok, since: "2024-02-30" }],
    [{ ...ok, since: "April 2024" }],
    [{ ...ok, source_url: "javascript:alert(1)" }],
    [{ ...ok, source_url: "not a link" }],
  ])("rejects %j", (body) => {
    expect(parseOwnershipInput(body).ok).toBe(false);
  });
});
