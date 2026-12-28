import { describe, it, expect } from "vitest";
import { resolveAliasMatches, type AliasCandidate } from "./entity-alias-match";

/**
 * Fixtures mirror the shape of prod `entity_aliases` after Matt's rename:
 *  - "Scopely Explore" (formerly Niantic) carries the former_name alias
 *    "Niantic" — so bare "Niantic" must resolve to Scopely Explore.
 *  - "Niantic Spatial" is a distinct entity with a canonical alias that
 *    contains the token "Niantic".
 */
const SCOPELY_EXPLORE: AliasCandidate = {
  alias: "Scopely Explore",
  entity_id: "ent-scopely-explore",
  canonical_name: "Scopely Explore",
  entity_type: "company",
  alias_type: "canonical",
};
const SCOPELY_EXPLORE_FORMER_NIANTIC: AliasCandidate = {
  alias: "Niantic",
  entity_id: "ent-scopely-explore",
  canonical_name: "Scopely Explore",
  entity_type: "company",
  alias_type: "former_name",
};
const NIANTIC_SPATIAL: AliasCandidate = {
  alias: "Niantic Spatial",
  entity_id: "ent-niantic-spatial",
  canonical_name: "Niantic Spatial",
  entity_type: "company",
  alias_type: "canonical",
};
const SCOPELY: AliasCandidate = {
  alias: "Scopely",
  entity_id: "ent-scopely",
  canonical_name: "Scopely",
  entity_type: "company",
  alias_type: "canonical",
};

// Prefix-overlapping aliases already present in the seed data.
const EPIC_GAMES: AliasCandidate = {
  alias: "Epic Games",
  entity_id: "ent-epic-games",
  canonical_name: "Epic Games",
  entity_type: "company",
  alias_type: "canonical",
};
const EPIC: AliasCandidate = {
  alias: "Epic",
  entity_id: "ent-epic-games",
  canonical_name: "Epic Games",
  entity_type: "company",
  alias_type: "common",
};
const TAKE_TWO_INTERACTIVE: AliasCandidate = {
  alias: "Take-Two Interactive",
  entity_id: "ent-take-two",
  canonical_name: "Take-Two Interactive",
  entity_type: "company",
  alias_type: "canonical",
};
const TAKE_TWO: AliasCandidate = {
  alias: "Take-Two",
  entity_id: "ent-take-two",
  canonical_name: "Take-Two Interactive",
  entity_type: "company",
  alias_type: "common",
};
const SQUARE_ENIX: AliasCandidate = {
  alias: "Square Enix",
  entity_id: "ent-square-enix",
  canonical_name: "Square Enix",
  entity_type: "company",
  alias_type: "canonical",
};

const FIXTURE: AliasCandidate[] = [
  SCOPELY_EXPLORE,
  SCOPELY_EXPLORE_FORMER_NIANTIC,
  NIANTIC_SPATIAL,
  SCOPELY,
  EPIC_GAMES,
  EPIC,
  TAKE_TWO_INTERACTIVE,
  TAKE_TWO,
  SQUARE_ENIX,
];

const ids = (text: string, aliases: AliasCandidate[] = FIXTURE) =>
  resolveAliasMatches(text, aliases).map((m) => m.canonical_name);

describe("resolveAliasMatches — Niantic / Scopely Explore regression", () => {
  it("'Niantic Spatial launches new VPS' resolves to Niantic Spatial ONLY", () => {
    expect(ids("Niantic Spatial launches new VPS")).toEqual(["Niantic Spatial"]);
  });

  it("'Niantic Spatial raises funding' resolves to Niantic Spatial ONLY", () => {
    expect(ids("Niantic Spatial raises funding")).toEqual(["Niantic Spatial"]);
  });

  it("bare 'Niantic' in a games context resolves to Scopely Explore", () => {
    expect(ids("Niantic's Pokémon GO hits a new revenue record")).toEqual([
      "Scopely Explore",
    ]);
  });

  it("'Niantic layoffs' resolves to Scopely Explore (former_name alias)", () => {
    expect(ids("Niantic layoffs hit the AR team")).toEqual(["Scopely Explore"]);
  });

  it("'Scopely Explore announces ...' prefers the longer alias, not bare Scopely", () => {
    expect(ids("Scopely Explore announces a new title")).toEqual([
      "Scopely Explore",
    ]);
  });

  it("'Scopely acquires ...' resolves to Scopely only", () => {
    expect(ids("Scopely acquires a new studio")).toEqual(["Scopely"]);
  });

  it("never returns both Scopely Explore and Niantic Spatial for one span", () => {
    const matches = resolveAliasMatches("Niantic Spatial raises funding", FIXTURE);
    expect(matches).toHaveLength(1);
    expect(matches[0].entity_id).toBe("ent-niantic-spatial");
  });

  it("still matches multiple distinct entities when both are truly present", () => {
    expect(
      ids("Niantic Spatial partners with Epic Games")
    ).toEqual(["Niantic Spatial", "Epic Games"]);
  });
});

describe("resolveAliasMatches — prefix-overlapping aliases", () => {
  it("'Epic Games Store' keeps the full Epic Games alias", () => {
    expect(ids("Epic Games Store update ships")).toEqual(["Epic Games"]);
  });

  it("bare 'Epic' still resolves to Epic Games (same entity, deduped)", () => {
    expect(ids("Epic wins its lawsuit")).toEqual(["Epic Games"]);
  });

  it("'Take-Two Interactive' prefers the long alias", () => {
    expect(ids("Take-Two Interactive reports earnings")).toEqual([
      "Take-Two Interactive",
    ]);
  });

  it("bare 'Take-Two' resolves to Take-Two Interactive", () => {
    expect(ids("Take-Two delays GTA 6")).toEqual(["Take-Two Interactive"]);
  });

  it("'Square Enix' remains a single resolved entity", () => {
    expect(ids("Square Enix teases Final Fantasy")).toEqual(["Square Enix"]);
  });
});

describe("resolveAliasMatches — matching rules", () => {
  it("is case-insensitive", () => {
    expect(ids("NIANTIC SPATIAL RAISES FUNDING")).toEqual(["Niantic Spatial"]);
    expect(ids("niantic spatial raises funding")).toEqual(["Niantic Spatial"]);
  });

  it("respects word boundaries (no substring hits)", () => {
    expect(ids("The Nianticx quarterly report")).toEqual([]);
    expect(ids("The Epilogue of the saga")).toEqual([]);
  });

  it("matches a word-boundary hit against a possessive apostrophe", () => {
    expect(ids("Scopely's next move")).toEqual(["Scopely"]);
  });

  it("longest match wins even when the longer alias has lower alias_type weight", () => {
    // A long former_name alias must still consume the span before a short
    // canonical alias of a different entity that overlaps it.
    const longFormerName: AliasCandidate = {
      alias: "Old Niantic Labs",
      entity_id: "ent-old-niantic",
      canonical_name: "Old Niantic Labs",
      entity_type: "company",
      alias_type: "former_name",
    };
    const shortCanonical: AliasCandidate = {
      alias: "Old",
      entity_id: "ent-other-old",
      canonical_name: "Other Old Co",
      entity_type: "company",
      alias_type: "canonical",
    };
    expect(ids("Old Niantic Labs expands", [longFormerName, shortCanonical])).toEqual([
      "Old Niantic Labs",
    ]);
  });

  it("breaks ties deterministically (weight then start) when spans overlap", () => {
    // Word-boundary matching makes exact equal-length ties between distinct
    // strings unreachable in practice; this asserts the tie-break ordering is
    // stable and prefers the higher alias_type weight if it ever occurs.
    const a: AliasCandidate = {
      alias: "Riot",
      entity_id: "ent-riot-a",
      canonical_name: "Riot Co",
      entity_type: "company",
      alias_type: "former_name",
    };
    const b: AliasCandidate = {
      alias: "riot",
      entity_id: "ent-riot-b",
      canonical_name: "RIOT Co",
      entity_type: "company",
      alias_type: "canonical",
    };
    expect(ids("Riot games today", [a, b])).toEqual(["RIOT Co"]);
  });

  it("returns nothing for empty text or no aliases", () => {
    expect(resolveAliasMatches("", FIXTURE)).toEqual([]);
    expect(resolveAliasMatches("Niantic Spatial", [])).toEqual([]);
  });
});

describe("ticker aliases", () => {
  const ticker = (alias: string, name: string): AliasCandidate => ({
    alias,
    entity_id: `ent-${name}`,
    canonical_name: name,
    entity_type: "company",
    alias_type: "ticker",
  });
  const UNITY_U = ticker("U", "Unity Technologies");
  const APPLOVIN_APP = ticker("APP", "AppLovin");
  const EA = ticker("EA", "Electronic Arts");
  const names = (text: string, aliases: AliasCandidate[]) =>
    resolveAliasMatches(text, aliases).map((m) => m.canonical_name);

  it("ignores one-letter tickers such as U in U.S.", () => {
    expect(names("U.S. sales of the Switch 2 rose", [UNITY_U])).toEqual([]);
  });

  it("matches tickers only in capitals", () => {
    expect(names("The new app tops the charts", [APPLOVIN_APP])).toEqual([]);
    expect(names("Shares of APP rose 8%", [APPLOVIN_APP])).toEqual(["AppLovin"]);
    expect(names("EA FC 26 revenue fell", [EA])).toEqual(["Electronic Arts"]);
    expect(names("an ea of sorts", [EA])).toEqual([]);
  });

  it("does not read an ordinary word as a ticker, such as Coin in Coin Master", () => {
    const COIN = ticker("COIN", "Coinbase");
    const COINBASE: AliasCandidate = { ...COIN, alias: "Coinbase", alias_type: "canonical" };
    expect(names("Moon Active looks beyond its flagship coin looter Coin Master", [COIN, COINBASE])).toEqual([]);
    expect(names("Coin pusher roguelike Raccoin sells 100K", [COIN, COINBASE])).toEqual([]);
    expect(names("Shares of COIN fell 4%", [COIN, COINBASE])).toEqual(["Coinbase"]);
    expect(names("Coinbase opens a games fund", [COIN, COINBASE])).toEqual(["Coinbase"]);
  });

  it("finds Sony by its name alias, not by its ticker in title case", () => {
    const SONY = ticker("SONY", "Sony Interactive Entertainment");
    expect(names("Sony announced a new PS5", [SONY])).toEqual([]);
    expect(names("Sony announced a new PS5", [SONY, { ...SONY, alias: "Sony", alias_type: "common" }])).toEqual([
      "Sony Interactive Entertainment",
    ]);
  });

  it("keeps other alias types case-insensitive, including a missing type", () => {
    expect(names("ea sports fc", [{ ...EA, alias: "EA Sports", alias_type: null }])).toEqual([
      "Electronic Arts",
    ]);
  });

  it("still matches names in any case", () => {
    expect(names("NIANTIC SPATIAL raises funds", [NIANTIC_SPATIAL])).toEqual(["Niantic Spatial"]);
  });
});

describe("abbreviation aliases", () => {
  const abbreviation = (alias: string, name: string): AliasCandidate => ({
    alias,
    entity_id: `ent-${name}`,
    canonical_name: name,
    entity_type: "company",
    alias_type: "abbreviation",
  });
  const ALIASES = [abbreviation("NC", "NCSoft"), abbreviation("SIE", "Sony Interactive Entertainment")];
  const names = (text: string) => resolveAliasMatches(text, ALIASES).map((m) => m.canonical_name);

  it("finds NC as a company", () => {
    expect(names("NC to acquire Scrambly for $126m to expand mobile casual business")).toEqual(["NCSoft"]);
    expect(names("Results from Krafton, NC and Netmarble")).toEqual(["NCSoft"]);
    expect(names("NC's subsidiary VeroPlay")).toEqual(["NCSoft"]);
  });

  it("skips the state, the film rating and other cases", () => {
    expect(names("Epic Games, based in Cary, NC, sued Apple")).toEqual([]);
    expect(names("The film got an NC-17 rating")).toEqual([]);
    expect(names("nc files on the disk")).toEqual([]);
    expect(names("Wie sie spielen")).toEqual([]);
  });

  it("still finds the company in a story that also names the state", () => {
    expect(names("From Raleigh, NC: NC opens a studio")).toEqual(["NCSoft"]);
  });
});

// Decision 062. Headlines are from stories AST stored.
describe("company names that are ordinary words", () => {
  const name = (alias: string, company: string): AliasCandidate => ({
    alias,
    entity_id: `ent-${company}`,
    canonical_name: company,
    entity_type: "company",
    alias_type: "common",
  });
  const ALIASES = [
    name("King", "Activision Blizzard"),
    name("DICE", "Electronic Arts"),
    name("Epic", "Epic Games"),
    name("Epic Games", "Epic Games"),
    name("Snap", "Snap"),
    name("Meta", "Meta"),
    name("Apple", "Apple"),
    name("Marvel", "Disney"),
    name("Unity", "Unity Technologies"),
  ];
  const names = (text: string) => resolveAliasMatches(text, ALIASES).map((m) => m.canonical_name);

  it.each([
    "Before Dark Souls there was King's Field",
    "Inside RetroEngine, the Custom Engine Behind The King\u2019s Surveyor",
    "Bowen Yang as Beedle and Sam Neill as King Rhoam",
    "Jordan Esports Federation signs partnership with King Hussein Business Park",
    "Amazon Games shuts down online multiplayer King of Meat",
    "The King is Watching revels in magic",
    "Win a Steam Key for JUMP KING QUEST",
    "why Capcom is the king of modern horror games",
    "Shinji Mikami to join AIAS Hall of Fame at 2026 DICE Awards",
    "Dice Throne launches Kickstarter for digital adaptation",
    "Zynga's dice game",
    "Turns Game of Thrones Into an Epic RTS",
    "Dave the Diver, Knightica, Epic Mickey: Rebrushed",
    "COD MW4 Multiplayer: Best meta M4 build",
    "a fifth bite of the apple",
    "historical buildings people marvel at",
    "Assassin's Creed Unity gets a patch",
  ])("finds no company in: %s", (text) => {
    expect(names(text)).toEqual([]);
  });

  it.each([
    ["King signs collective agreement", "Activision Blizzard"],
    ["King\u2019s Minecraft Blast is back", "Activision Blizzard"],
    ["Stillfront names former King executive Marcus Jacobs as CEO", "Activision Blizzard"],
    ["DICE and Respawn are teaming up", "Electronic Arts"],
    ["Epic says Drake's Fortnite concert broke records", "Epic Games"],
    ["An Epic Games spokesperson said", "Epic Games"],
    ["Snap Announces New Specs", "Snap"],
    ["Meta Brings Photorealistic Avatars to Ray-Ban Display", "Meta"],
    ["Marvel Snap studio insists", "Disney"],
    ["Unity acquires Synty Studios", "Unity Technologies"],
  ])("finds the company in: %s", (text, company) => {
    expect(names(text)).toEqual([company]);
  });

  it("still finds the company when the text also uses the word", () => {
    expect(names("King of Meat closes as King cuts jobs")).toEqual(["Activision Blizzard"]);
  });
});
