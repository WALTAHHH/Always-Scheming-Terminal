/**
 * Who owns whom (migration 033, decision 008).
 *
 * One row per owner and company in entity_ownership. A company can have
 * several owners (Jagex: CVC Capital Partners and Haveli Investments, as
 * co-owners) and at most one current controlling owner (its parent). Rows with
 * an `until` date are history.
 *
 * Shared by the public entity lookup (company drawer), the admin ownership
 * route and the admin editor. Pure helpers here; nothing imports a database
 * client, so the client bundle can use it.
 */

export const OWNERSHIP_ROLES = ["controlling", "co-owner", "minority"] as const;
export type OwnershipRole = (typeof OWNERSHIP_ROLES)[number];

export const ROLE_LABEL: Record<OwnershipRole, string> = {
  controlling: "Parent",
  "co-owner": "Co-owner",
  minority: "Minority stake",
};

export interface OwnershipEntityRef {
  id: string;
  canonical_name: string;
}

/** One ownership row, seen from one side: `entity` is the other company. */
export interface OwnershipLink {
  id: string;
  role: OwnershipRole;
  stake_pct: number | null;
  since: string | null;
  until: string | null;
  source_url: string | null;
  entity: OwnershipEntityRef;
}

export interface EntityOwnership {
  /** Companies that own this one. */
  owners: OwnershipLink[];
  /** Companies this one owns. */
  holdings: OwnershipLink[];
}

export interface OwnershipRow {
  id: string;
  owner_id: string;
  owned_id: string;
  role: string;
  stake_pct: number | string | null;
  since: string | null;
  until: string | null;
  source_url: string | null;
}

export function isOwnershipRole(value: unknown): value is OwnershipRole {
  return typeof value === "string" && (OWNERSHIP_ROLES as readonly string[]).includes(value);
}

/**
 * Split raw rows into owners and holdings of `entityId`, naming the other
 * side from `names`. Rows whose other side has no name (deleted entity) are
 * dropped. Current rows come first, then history; each group by name.
 */
export function splitOwnership(
  entityId: string,
  rows: OwnershipRow[],
  names: Map<string, string>
): EntityOwnership {
  const owners: OwnershipLink[] = [];
  const holdings: OwnershipLink[] = [];
  for (const r of rows) {
    if (!isOwnershipRole(r.role)) continue;
    const isOwned = r.owned_id === entityId;
    const otherId = isOwned ? r.owner_id : r.owned_id;
    const name = names.get(otherId);
    if (!name) continue;
    const link: OwnershipLink = {
      id: r.id,
      role: r.role,
      stake_pct: r.stake_pct == null ? null : Number(r.stake_pct),
      since: r.since,
      until: r.until,
      source_url: r.source_url,
      entity: { id: otherId, canonical_name: name },
    };
    (isOwned ? owners : holdings).push(link);
  }
  const order = (a: OwnershipLink, b: OwnershipLink) =>
    Number(!!a.until) - Number(!!b.until) || a.entity.canonical_name.localeCompare(b.entity.canonical_name);
  owners.sort(order);
  holdings.sort(order);
  return { owners, holdings };
}

/** Only the rows still in force. */
export function currentLinks(links: OwnershipLink[] | undefined | null): OwnershipLink[] {
  return (links ?? []).filter((l) => !l.until);
}

/** The current parent, if any. */
export function controllingOwner(own: Partial<EntityOwnership> | null | undefined): OwnershipLink | null {
  return currentLinks(own?.owners).find((l) => l.role === "controlling") ?? null;
}

/** "co-owner", "minority, 40%", "parent, since 2024". Lower case, for a note after a name. */
export function describeLink(link: Pick<OwnershipLink, "role" | "stake_pct" | "since" | "until">): string {
  const parts: string[] = [ROLE_LABEL[link.role].toLowerCase()];
  if (link.stake_pct != null) parts.push(`${formatStake(link.stake_pct)}%`);
  if (link.until) parts.push(`until ${link.until.slice(0, 4)}`);
  else if (link.since) parts.push(`since ${link.since.slice(0, 4)}`);
  return parts.join(", ");
}

function formatStake(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/** Until migration 033 runs: the old single parent, shown as a parent link. */
export function ownershipFromParent(parent: OwnershipEntityRef | null): EntityOwnership {
  return {
    owners: parent
      ? [{ id: `parent:${parent.id}`, role: "controlling", stake_pct: null, since: null, until: null, source_url: null, entity: parent }]
      : [],
    holdings: [],
  };
}

export type OwnershipInputResult =
  | {
      ok: true;
      value: {
        owner_id: string;
        owned_id: string;
        role: OwnershipRole;
        stake_pct: number | null;
        since: string | null;
        source_url: string | null;
      };
    }
  | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Validate the body of "add an owner". Empty optional fields become null. */
export function parseOwnershipInput(body: unknown): OwnershipInputResult {
  if (!body || typeof body !== "object") return { ok: false, error: "Send owner_id, owned_id and role" };
  const b = body as Record<string, unknown>;
  const { owner_id, owned_id, role } = b;
  if (typeof owner_id !== "string" || !UUID_RE.test(owner_id) || typeof owned_id !== "string" || !UUID_RE.test(owned_id)) {
    return { ok: false, error: "owner_id and owned_id must be entity ids" };
  }
  if (owner_id === owned_id) return { ok: false, error: "A company can't own itself" };
  if (!isOwnershipRole(role)) return { ok: false, error: "role must be controlling, co-owner or minority" };

  let stake: number | null = null;
  if (b.stake_pct !== undefined && b.stake_pct !== null && b.stake_pct !== "") {
    stake = typeof b.stake_pct === "number" ? b.stake_pct : Number(b.stake_pct);
    if (!Number.isFinite(stake) || stake <= 0 || stake > 100) {
      return { ok: false, error: "Stake must be a percentage above 0 and up to 100" };
    }
    stake = Math.round(stake * 100) / 100;
  }

  let since: string | null = null;
  if (b.since !== undefined && b.since !== null && b.since !== "") {
    if (!isIsoDate(b.since)) return { ok: false, error: "Since must be a date (YYYY-MM-DD)" };
    since = b.since;
  }

  let source: string | null = null;
  if (b.source_url !== undefined && b.source_url !== null && b.source_url !== "") {
    if (typeof b.source_url !== "string") return { ok: false, error: "Source must be a link" };
    try {
      const u = new URL(b.source_url.trim());
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("bad scheme");
      source = u.toString();
    } catch {
      return { ok: false, error: "Source must be an http(s) link" };
    }
  }

  return { ok: true, value: { owner_id, owned_id, role, stake_pct: stake, since, source_url: source } };
}
