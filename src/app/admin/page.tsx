"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { HeaderAccount } from "@/components/HeaderAccount";
import AddStoryForm from "@/components/admin/AddStoryForm";
import AdminCard, { Stat } from "@/components/admin/AdminCard";
import EarningsDiffPreview from "@/components/admin/EarningsDiffPreview";
import EntityResolutionPanel from "@/components/admin/EntityResolutionPanel";
import TagsPanel from "@/components/admin/TagsPanel";
import EntityEditForm from "@/components/admin/EntityEditForm";
import EntityAliasList from "@/components/admin/EntityAliasList";
import EntityMergeForm from "@/components/admin/EntityMergeForm";
import EntityOwnershipEditor from "@/components/admin/EntityOwnershipEditor";
import { isHandSource } from "@/lib/story-link";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_LG, FIELD_LABEL, TEXT_INPUT } from "@/components/ui/styles";

interface SourceRow {
  id: string;
  name: string;
  url: string;
  feed_url: string;
  source_type: string;
  active: boolean;
  last_fetched_at: string | null;
  last_error: string | null;
  consecutive_errors: number;
  last_success_at: string | null;
  created_at: string;
  article_count: number;
  latest_article_at: string | null;
}

interface IngestionLogRow {
  id: string;
  source_id: string | null;
  started_at: string;
  fetched: number;
  inserted: number;
  errors: string[];
  success: boolean;
  duration_ms: number;
}

type Tab = "sources" | "health" | "pipeline" | "entities" | "tags" | "invites";
type SortField = "name" | "type" | "articles" | "last_fetch" | "latest_article" | "status" | "errors";
type SortDir = "asc" | "desc";

// ── /api/admin/entities cache ──────────────────────────────────────
// The Entities tab needs the full payload, and is often opened more than once
// in a visit. One module-level cache with a 60 s window means a return visit
// reuses the last response instead of paying for another heavy aggregation.
// Saving an alias clears it (clearEntitiesCache) so counts stay current.
const ENTITIES_CACHE_TTL_MS = 60_000;
let entitiesCache: { data: any; at: number } | null = null;

async function fetchEntitiesCached(): Promise<any> {
  if (entitiesCache && Date.now() - entitiesCache.at < ENTITIES_CACHE_TTL_MS) {
    return entitiesCache.data;
  }
  const res = await fetch("/api/admin/entities");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  entitiesCache = { data, at: Date.now() };
  return data;
}

/** Drop the cached entities payload, e.g. after an alias changes the counts. */
function clearEntitiesCache() {
  entitiesCache = null;
}

// Skeleton loading component
function AdminSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      {/* Header skeleton */}
      <div className="flex items-center justify-between">
        <div className="h-5 w-24 bg-ast-surface rounded" />
        <div className="h-8 w-28 bg-ast-surface rounded" />
      </div>

      {/* Summary cards skeleton */}
      <div className="grid grid-cols-5 gap-3">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="border border-ast-border rounded-lg p-3 bg-ast-surface/50">
            <div className="h-3 w-16 bg-ast-bg rounded mb-2" />
            <div className="h-8 w-12 bg-ast-bg rounded mb-1" />
            <div className="h-2 w-20 bg-ast-bg rounded" />
          </div>
        ))}
      </div>

      {/* Table skeleton */}
      <div className="border border-ast-border rounded-lg overflow-hidden">
        <div className="bg-ast-surface px-3 py-2 border-b border-ast-border flex items-center gap-3">
          <div className="h-3 w-16 bg-ast-bg rounded" />
          <div className="flex-1" />
          <div className="h-3 w-12 bg-ast-bg rounded" />
          <div className="h-3 w-16 bg-ast-bg rounded" />
          <div className="h-3 w-20 bg-ast-bg rounded" />
        </div>
        <div className="divide-y divide-ast-border/50">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="px-3 py-3 flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-ast-muted/30" />
              <div className="flex-1">
                <div className="h-4 w-32 bg-ast-surface rounded mb-1" />
                <div className="h-2 w-48 bg-ast-surface/50 rounded" />
              </div>
              <div className="h-3 w-12 bg-ast-surface rounded" />
              <div className="h-3 w-16 bg-ast-surface rounded" />
              <div className="h-3 w-20 bg-ast-surface rounded" />
              <div className="h-5 w-8 bg-ast-surface rounded" />
              <div className="flex gap-1">
                <div className="h-6 w-12 bg-ast-surface rounded" />
                <div className="h-6 w-14 bg-ast-surface rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function timeAgo(dateStr: string | null): string {
  if (!dateStr) return "never";
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  const hours = Math.floor(diffMs / 3600000);
  const days = Math.floor(diffMs / 86400000);

  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString();
}

// Health thresholds — ingestion runs twice a day (vercel.json), so these allow one missed run
const HEALTHY_HOURS = 26; // at most one run missed
const STALE_HOURS = 50;   // ~2 days
// Beyond STALE_HOURS = dead

function healthColor(lastFetched: string | null): string {
  if (!lastFetched) return "text-ast-pink";
  const hours = (Date.now() - new Date(lastFetched).getTime()) / 3600000;
  if (hours < HEALTHY_HOURS) return "text-ast-mint";
  if (hours < STALE_HOURS) return "text-ast-gold";
  return "text-ast-pink";
}

function healthDot(lastFetched: string | null): string {
  if (!lastFetched) return "bg-ast-pink";
  const hours = (Date.now() - new Date(lastFetched).getTime()) / 3600000;
  if (hours < HEALTHY_HOURS) return "bg-ast-mint";
  if (hours < STALE_HOURS) return "bg-ast-gold";
  return "bg-ast-pink";
}

function healthTooltip(lastFetched: string | null): string {
  if (!lastFetched) return "Never fetched";
  const hours = (Date.now() - new Date(lastFetched).getTime()) / 3600000;
  if (hours < HEALTHY_HOURS) return `Healthy — fetched ${Math.round(hours)}h ago`;
  if (hours < STALE_HOURS) return `Stale — last fetch was ${Math.round(hours)}h ago`;
  return `Dead — no fetch in ${Math.round(hours)}h`;
}

// ── Add Source Form ────────────────────────────────────────────────

function AddSourceForm({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [url, setUrl] = useState("");
  const [sourceType, setSourceType] = useState("news");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");

    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, feed_url: feedUrl, url: url || feedUrl, source_type: sourceType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setName("");
      setFeedUrl("");
      setUrl("");
      setSourceType("news");
      setOpen(false);
      onAdded();
    } catch (err: any) {
      setError(err.message || "Failed to add source");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={BTN_PRIMARY}>
        Add source
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="basis-full">
      <AdminCard
        title="Add source"
        action={
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="text-ast-muted hover:text-ast-text text-xs px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent">
            ✕
          </button>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="source-name" className={FIELD_LABEL}>Name *</label>
              <input
                id="source-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. Kotaku"
                className={TEXT_INPUT}
              />
            </div>
            <div>
              <label htmlFor="source-type" className={FIELD_LABEL}>Type *</label>
              <select
                id="source-type"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className={TEXT_INPUT}
              >
                <option value="news">News</option>
                <option value="newsletter">Newsletter</option>
                <option value="analysis">Analysis</option>
                <option value="podcast">Podcast</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="source-feed-url" className={FIELD_LABEL}>RSS feed URL *</label>
            <input
              id="source-feed-url"
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              required
              type="url"
              placeholder="https://example.com/rss.xml"
              className={TEXT_INPUT}
            />
          </div>

          <div>
            <label htmlFor="source-url" className={FIELD_LABEL}>Website URL (optional)</label>
            <input
              id="source-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              type="url"
              placeholder="https://example.com"
              className={TEXT_INPUT}
            />
          </div>

          {error && <p role="alert" className="text-ast-pink text-xs">{error}</p>}

          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setOpen(false)} className={BTN_SECONDARY_LG}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? "Adding…" : "Add source"}
            </button>
          </div>
        </div>
      </AdminCard>
    </form>
  );
}

// ── Health Dashboard ───────────────────────────────────────────────

function HealthDashboard({ sources, logs, onRefresh }: { sources: SourceRow[]; logs: IngestionLogRow[]; onRefresh: () => void }) {
  const [expandedSource, setExpandedSource] = useState<string | null>(null);
  const [hSortField, setHSortField] = useState<SortField>("last_fetch");
  const [hSortDir, setHSortDir] = useState<SortDir>("asc");
  // Sources made for stories added by link have no feed, so no health.
  const activeSources = sources.filter((s) => s.active && !isHandSource(s.feed_url));
  const totalArticles = sources.reduce((sum, s) => sum + s.article_count, 0);

  const healthy = activeSources.filter((s) => {
    if (!s.last_fetched_at) return false;
    return (Date.now() - new Date(s.last_fetched_at).getTime()) < HEALTHY_HOURS * 3600000;
  });
  const stale = activeSources.filter((s) => {
    if (!s.last_fetched_at) return false;
    const hours = (Date.now() - new Date(s.last_fetched_at).getTime()) / 3600000;
    return hours >= HEALTHY_HOURS && hours < STALE_HOURS;
  });
  const dead = activeSources.filter((s) => {
    if (!s.last_fetched_at) return true;
    return (Date.now() - new Date(s.last_fetched_at).getTime()) >= STALE_HOURS * 3600000;
  });
  const erroring = activeSources.filter((s) => s.consecutive_errors > 0);

  function handleHealthSort(field: SortField) {
    if (field === hSortField) {
      setHSortDir(hSortDir === "asc" ? "desc" : "asc");
    } else {
      setHSortField(field);
      setHSortDir(field === "name" || field === "type" ? "asc" : "desc");
    }
  }

  const sorted = useMemo(() => {
    const mul = hSortDir === "asc" ? 1 : -1;
    return [...activeSources].sort((a, b) => {
      switch (hSortField) {
        case "name":
          return mul * a.name.localeCompare(b.name);
        case "type":
          return mul * a.source_type.localeCompare(b.source_type);
        case "articles":
          return mul * (a.article_count - b.article_count);
        case "last_fetch": {
          const aT = a.last_fetched_at ? new Date(a.last_fetched_at).getTime() : 0;
          const bT = b.last_fetched_at ? new Date(b.last_fetched_at).getTime() : 0;
          return mul * (aT - bT);
        }
        case "latest_article": {
          const aT = a.latest_article_at ? new Date(a.latest_article_at).getTime() : 0;
          const bT = b.latest_article_at ? new Date(b.latest_article_at).getTime() : 0;
          return mul * (aT - bT);
        }
        case "errors":
          return mul * (a.consecutive_errors - b.consecutive_errors);
        case "status":
          return mul * (Number(a.active) - Number(b.active));
        default:
          return 0;
      }
    });
  }, [activeSources, hSortField, hSortDir]);

  // Recent run stats
  const recentErrors = logs.filter((l) => !l.success);
  const lastRunTime = logs.length > 0 ? logs[0].started_at : null;

  // Get logs for a specific source
  const logsForSource = (sourceId: string) =>
    logs.filter((l) => l.source_id === sourceId).slice(0, 10);

  const HEALTH_SORTS: { field: SortField; label: string }[] = [
    { field: "name", label: "Name" },
    { field: "type", label: "Type" },
    { field: "articles", label: "Articles" },
    { field: "last_fetch", label: "Last fetch" },
    { field: "latest_article", label: "Latest article" },
    { field: "errors", label: "Errors" },
  ];
  const HEALTH_GRID = "sm:grid-cols-[0.5rem_minmax(0,1fr)_5rem_4.5rem_6rem_6.5rem_3.5rem_1rem]";

  return (
    <div className="space-y-6">
      {/* Summary */}
      <AdminCard title="Summary">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <Stat label="Sources" value={activeSources.length} sub={`${sources.filter((s) => !s.active).length} disabled`} />
          <Stat label="Articles" value={totalArticles.toLocaleString()} />
          <Stat label="Healthy" value={healthy.length} tone="text-ast-mint" sub={`fetched <${HEALTHY_HOURS}h ago`} />
          <Stat
            label="Stale / dead"
            value={stale.length + dead.length}
            tone={stale.length + dead.length > 0 ? "text-ast-gold" : "text-ast-mint"}
            sub={`${stale.length} stale, ${dead.length} dead`}
          />
          <Stat
            label="Errors"
            value={erroring.length}
            tone={erroring.length > 0 ? "text-ast-pink" : "text-ast-mint"}
            sub="consecutive failures"
          />
        </div>
        <div className="mt-4 pt-3 border-t border-ast-border text-xs text-ast-muted flex flex-wrap gap-x-3 gap-y-1">
          <span>
            Last run:{" "}
            {lastRunTime ? (
              <span className={healthColor(lastRunTime)}>{timeAgo(lastRunTime)}</span>
            ) : (
              <span className="text-ast-pink">never</span>
            )}
          </span>
          {logs.length > 0 && (
            <span>
              Recent logs: {logs.length} runs, {recentErrors.length} failures
            </span>
          )}
        </div>
      </AdminCard>

      {/* Source health list */}
      <AdminCard
        title="Active sources"
        action={<SortSelect options={HEALTH_SORTS} field={hSortField} dir={hSortDir} onSort={handleHealthSort} />}
      >
        <div className="-mx-5 -mb-5">
          <div className={`hidden sm:grid ${HEALTH_GRID} gap-x-3 items-center px-5 py-2 border-b border-ast-border`}>
            <span />
            <SortHeader label="Name" field="name" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} />
            <SortHeader label="Type" field="type" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} />
            <SortHeader label="Articles" field="articles" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} className="justify-end" />
            <SortHeader label="Last fetch" field="last_fetch" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} className="justify-end" />
            <SortHeader label="Latest article" field="latest_article" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} className="justify-end" />
            <SortHeader label="Errors" field="errors" currentField={hSortField} currentDir={hSortDir} onSort={handleHealthSort} className="justify-end" />
            <span />
          </div>
          <ul className="divide-y divide-ast-border">
            {sorted.map((source) => {
              const open = expandedSource === source.id;
              const panelId = `health-${source.id}`;
              return (
                <li key={source.id}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => setExpandedSource(open ? null : source.id)}
                    className={`w-full text-left px-5 py-3 grid grid-cols-[0.5rem_minmax(0,1fr)_1rem] ${HEALTH_GRID} gap-x-3 gap-y-1 items-center hover:bg-ast-bg/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${healthDot(source.last_fetched_at)}`}
                      title={healthTooltip(source.last_fetched_at)}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-ast-text">{source.name}</span>
                      <span className="sm:hidden block mt-0.5 text-[11px] text-ast-muted tabular-nums">
                        {source.source_type} · {source.article_count.toLocaleString()} articles · fetched{" "}
                        <span className={healthColor(source.last_fetched_at)}>{timeAgo(source.last_fetched_at)}</span>
                        {source.consecutive_errors > 0 && (
                          <span className="text-ast-pink"> · {source.consecutive_errors}× errors</span>
                        )}
                      </span>
                    </span>
                    <span aria-hidden="true" className="sm:hidden text-ast-muted text-xs">{open ? "▾" : "▸"}</span>
                    <span className="hidden sm:block truncate text-[11px] text-ast-muted">{source.source_type}</span>
                    <span className="hidden sm:block text-right text-xs text-ast-muted tabular-nums">{source.article_count.toLocaleString()}</span>
                    <span className={`hidden sm:block text-right text-xs ${healthColor(source.last_fetched_at)}`}>
                      {timeAgo(source.last_fetched_at)}
                    </span>
                    <span className="hidden sm:block text-right text-[11px] text-ast-muted">
                      {source.latest_article_at ? timeAgo(source.latest_article_at) : "—"}
                    </span>
                    <span className="hidden sm:block text-right">
                      {source.consecutive_errors > 0 ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-ast-pink/40 text-ast-pink">
                          {source.consecutive_errors}×
                        </span>
                      ) : (
                        <span className="text-[11px] text-ast-muted">—</span>
                      )}
                    </span>
                    <span aria-hidden="true" className="hidden sm:block text-ast-muted text-xs text-center">{open ? "▾" : "▸"}</span>
                  </button>

                  {/* Expanded detail: error info + recent logs */}
                  {open && (
                    <div id={panelId} className="px-5 pb-4 pt-1 bg-ast-bg/30 border-t border-ast-border/50">
                      {source.last_error && (
                        <div className="my-2 p-2 rounded border border-ast-pink/30">
                          <div className="text-[10px] font-mono text-ast-pink uppercase tracking-wider font-semibold mb-1">Last error</div>
                          <div className="text-xs text-ast-text font-mono break-all">{source.last_error}</div>
                        </div>
                      )}

                      <div className="mt-2 text-[10px] font-mono text-ast-muted uppercase tracking-wider font-semibold mb-1.5">
                        Recent runs
                      </div>
                      {logsForSource(source.id).length === 0 ? (
                        <div className="text-xs text-ast-muted">No ingestion logs yet</div>
                      ) : (
                        <ul className="space-y-1">
                          {logsForSource(source.id).map((log) => (
                            <li key={log.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                              <span className={`w-1.5 h-1.5 rounded-full ${log.success ? "bg-ast-mint" : "bg-ast-pink"}`} />
                              <span className="text-ast-muted">{timeAgo(log.started_at)}</span>
                              <span className="text-ast-text tabular-nums">{log.fetched} fetched</span>
                              <span className="text-ast-accent tabular-nums">{log.inserted} new</span>
                              <span className="text-ast-muted tabular-nums">{log.duration_ms}ms</span>
                              {log.errors.length > 0 && (
                                <span className="text-ast-pink break-all basis-full sm:basis-auto sm:flex-1 sm:truncate" title={log.errors.join("; ")}>
                                  {log.errors[0]}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        {source.last_success_at ? (
                          <div className="text-[11px] text-ast-muted">
                            Last successful fetch: {timeAgo(source.last_success_at)}
                          </div>
                        ) : <div />}
                        <FetchButton sourceId={source.id} onDone={onRefresh} />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </AdminCard>
    </div>
  );
}

// ── Phone sort control (the column headers are hidden below sm) ─────

function SortSelect({
  options,
  field,
  dir,
  onSort,
}: {
  options: { field: SortField; label: string }[];
  field: SortField;
  dir: SortDir;
  onSort: (field: SortField) => void;
}) {
  return (
    <div className="sm:hidden flex items-center gap-1.5">
      <label className="sr-only" htmlFor={`sort-${options.map((o) => o.field).join("-")}`}>
        Sort by
      </label>
      <select
        id={`sort-${options.map((o) => o.field).join("-")}`}
        value={field}
        onChange={(e) => onSort(e.target.value as SortField)}
        className="px-2 py-1 text-[11px] font-mono rounded border border-ast-border bg-ast-bg text-ast-text focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent"
      >
        {options.map((o) => (
          <option key={o.field} value={o.field}>
            {o.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onSort(field)}
        aria-label={dir === "asc" ? "Sorted ascending, switch to descending" : "Sorted descending, switch to ascending"}
        className={`${BTN_SECONDARY} px-2 py-1`}
      >
        {dir === "asc" ? "↑" : "↓"}
      </button>
    </div>
  );
}

// ── Sortable Column Header ──────────────────────────────────────────

function SortHeader({
  label,
  field,
  currentField,
  currentDir,
  onSort,
  className = "",
}: {
  label: string;
  field: SortField;
  currentField: SortField;
  currentDir: SortDir;
  onSort: (field: SortField) => void;
  className?: string;
}) {
  const isActive = currentField === field;
  return (
    <span className={`flex items-center ${className}`}>
      <button
        type="button"
        onClick={() => onSort(field)}
        aria-label={
          isActive
            ? `${label}, sorted ${currentDir === "asc" ? "ascending" : "descending"}. Click to reverse.`
            : `Sort by ${label}`
        }
        className={`flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider font-semibold rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent ${
          isActive ? "text-ast-accent" : "text-ast-muted hover:text-ast-text"
        }`}
      >
        {label}
        {isActive && (
          <span aria-hidden="true" className="text-ast-accent">{currentDir === "asc" ? "↑" : "↓"}</span>
        )}
      </button>
    </span>
  );
}

// ── Fetch All Sources Button ────────────────────────────────────────

function FetchAllButton({ onDone }: { onDone: () => void }) {
  const [fetching, setFetching] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  async function handleFetchAll() {
    setFetching(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/trigger-ingest", {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ingestion failed");
      const s = data.summary;
      setToast({
        ok: true,
        msg: `${s.sources} sources · ${s.inserted} new articles · ${s.errors} errors`,
      });
      onDone();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setToast({ ok: false, msg });
    } finally {
      setFetching(false);
      setTimeout(() => setToast(null), 6000);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span role="status" className={`text-[11px] ${toast?.ok ? "text-ast-mint" : "text-ast-pink"}`}>
        {toast?.msg}
      </span>
      <button
        type="button"
        onClick={handleFetchAll}
        disabled={fetching}
        className={`${BTN_SECONDARY} gap-1.5`}
      >
        {fetching ? (
          <>
            <span aria-hidden="true" className="inline-block w-3 h-3 border-2 border-ast-accent/30 border-t-ast-accent rounded-full animate-spin" />
            Fetching…
          </>
        ) : (
          "Fetch all"
        )}
      </button>
    </div>
  );
}

// ── Pipeline Dashboard ─────────────────────────────────────────────

interface PipelineStats {
  articles: { total: number; tagged: number; taggedPct: number };
  tagsByDimension: { dimension: string; count: number }[];
  signals: { 
    total: number; 
    byType: { signal_type: string; count: number }[]; 
    lastCreatedAt: string | null 
  };
  importanceGate: { cleared: number; clearedNoSignal: number };
  entityResolution: {
    total: number;
    resolved: number;
    resolvedPct: number;
    topUnresolved: { value: string; count: number; candidates: string[] }[];
  };
  articleTimeSeries: { date: string; count: number }[];
  signalTimeSeries: { date: string; count: number }[];
}

interface HealthResponse {
  ok: boolean;
  timestamp: string;
  build: string;
}

function ExtractSignalsButton({ onDone }: { onDone: () => void }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  async function handleExtract() {
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/extract-signals", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      const s = data.summary;
      setResult({ ok: true, msg: `${s.extracted} extracted · ${s.alreadySignaled} already done · ${s.totalSignalsInDb} total` });
      onDone();
    } catch (err: unknown) {
      setResult({ ok: false, msg: err instanceof Error ? err.message : "Failed" });
    } finally {
      setRunning(false);
      setTimeout(() => setResult(null), 8000);
    }
  }

  return (
    <div className="mt-2">
      <button
        onClick={handleExtract}
        disabled={running}
        className={`${BTN_PRIMARY} gap-1.5`}
      >
        {running ? (
          <>
            <span aria-hidden="true" className="inline-block w-3 h-3 border-2 border-ast-bg/30 border-t-ast-bg rounded-full animate-spin" />
            Extracting…
          </>
        ) : (
          "Run extraction"
        )}
      </button>
      <div role="status" className={`text-[11px] mt-1 ${result?.ok ? "text-ast-mint" : "text-ast-pink"}`}>
        {result?.msg}
      </div>
    </div>
  );
}

// ── Backfill Embeddings Button ─────────────────────────────────────
// Calls /api/admin/backfill-embeddings repeatedly until no rows are left. A
// round with no progress (usually the embedding API's per-minute limit) waits
// 60s and retries, up to 3 waits in a row; the next stall stops it.

function BackfillEmbeddingsButton() {
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run() {
    setRunning(true);
    setMsg(null);
    let total = 0;
    let stalls = 0;
    try {
      for (let round = 0; round < 100; round++) {
        const res = await fetch("/api/admin/backfill-embeddings", { method: "POST" });
        const data = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
        if (!res.ok) throw new Error(data.error || "Failed");
        total += data.embedded;
        setMsg({ ok: true, text: `${total} embedded · ${data.remaining} left` });
        if (data.remaining === 0) break;
        if (data.embedded === 0) {
          // Usually the embedding API's per-minute limit. Wait it out, up to 3 times in a row.
          stalls++;
          if (stalls > 3) {
            setMsg({ ok: false, text: `${total} embedded · ${data.remaining} left · stopped: no progress after 3 waits, try again later` });
            break;
          }
          setMsg({ ok: true, text: `${total} embedded · ${data.remaining} left · rate limited, retrying in 60s` });
          await new Promise((r) => setTimeout(r, 60_000));
          continue;
        }
        stalls = 0;
      }
    } catch (err: unknown) {
      setMsg({ ok: false, text: `${total} embedded · ${err instanceof Error ? err.message : "Failed"}` });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mt-2">
      <button
        onClick={run}
        disabled={running}
        className={`${BTN_SECONDARY} gap-1.5`}
      >
        {running ? (
          <>
            <span className="inline-block w-3 h-3 border-2 border-ast-accent/30 border-t-ast-accent rounded-full animate-spin" />
            Backfilling…
          </>
        ) : (
          "Backfill embeddings"
        )}
      </button>
      <div role="status" className={`text-[11px] mt-1 ${msg?.ok ? "text-ast-mint" : "text-ast-pink"}`}>{msg?.text}</div>
    </div>
  );
}

// ── Relevance scoring preview ──────────────────────────────────────
// Re-scores the 50 most recent signals with the new rubric prompt and shows
// old and new scores side by side. Read-only: nothing is saved.

interface ScorePreviewRow {
  signal_id: string;
  title: string;
  url: string | null;
  signal_type: string;
  old_score: number;
  new_score: number | null;
  new_type: string | null;
  new_reasoning: string | null;
  factors: { listed_impact: number; scale: number; certainty: number; format: "news" | "roundup" | "commentary" } | null;
  report_count: number;
  error: string | null;
}

const CERTAINTY_LABEL = ["rumour", "reported", "confirmed"];

function ScorePreviewButton() {
  const [running, setRunning] = useState(false);
  const [rows, setRows] = useState<ScorePreviewRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setErr(null);
    setWarning(null);
    try {
      const res = await fetch("/api/admin/signal-score-preview", { method: "POST" });
      const data = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
      if (!res.ok) throw new Error(data.error || "Failed");
      setRows(data.rows as ScorePreviewRow[]);
      setWarning(data.warning ?? null);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setRunning(false);
    }
  }

  const scored = (rows ?? []).filter((r) => r.new_score !== null);
  const pct = (n: number) => Math.round(n * 100);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const spread = (xs: number[]) => (xs.length ? Math.max(...xs) - Math.min(...xs) : 0);
  const sorted = [...(rows ?? [])].sort((a, b) => (b.new_score ?? -1) - (a.new_score ?? -1));

  return (
    <div className="mt-2">
      <button onClick={run} disabled={running} className={`${BTN_SECONDARY} gap-1.5`}>
        {running ? (
          <>
            <span className="inline-block w-3 h-3 border-2 border-ast-accent/30 border-t-ast-accent rounded-full animate-spin" />
            Scoring 50 signals…
          </>
        ) : (
          "Preview new relevance scoring"
        )}
      </button>
      <div role="status" className="text-[11px] mt-1 text-ast-pink">{err}</div>
      {rows && (
        <div className="mt-2">
          <p className="text-[11px] text-ast-muted mb-2">
            {rows.length} stories ({rows.reduce((n, r) => n + r.report_count, 0)} signals, same-story reports merged). {scored.length} re-scored. For those {scored.length}: average old {pct(avg(scored.map((r) => r.old_score)))}, new{" "}
            {pct(avg(scored.map((r) => r.new_score as number)))}. Range old {pct(spread(scored.map((r) => r.old_score)))}{" "}
            points, new {pct(spread(scored.map((r) => r.new_score as number)))}. Nothing was saved.
          </p>
          {warning && <p className="text-[11px] text-ast-pink mb-2">{warning}</p>}
          <div className="max-h-[28rem] overflow-y-auto border border-ast-border rounded">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-ast-surface text-ast-muted">
                <tr>
                  <th className="text-left px-2 py-1">Story</th>
                  <th className="text-right px-2 py-1">Old</th>
                  <th className="text-right px-2 py-1">New</th>
                  <th className="text-left px-2 py-1">Why (new)</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.signal_id} className="border-t border-ast-border/50 align-top">
                    <td className="px-2 py-1 text-ast-text">
                      {r.url ? (
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="hover:text-ast-accent">
                          {r.title}
                        </a>
                      ) : (
                        r.title
                      )}
                      <span className="text-ast-muted">
                        {" "}· {r.signal_type}
                        {r.new_type && r.new_type !== r.signal_type ? ` → ${r.new_type}` : ""}
                        {r.report_count > 1 ? ` · ${r.report_count} reports` : ""}
                      </span>
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums text-ast-muted">{pct(r.old_score)}</td>
                    <td className="px-2 py-1 text-right tabular-nums text-ast-text font-semibold">
                      {r.new_score === null ? "–" : pct(r.new_score)}
                    </td>
                    <td className="px-2 py-1 text-ast-muted">
                      {r.error ?? r.new_reasoning}
                      {r.factors && (
                        <span className="block text-[10px] text-ast-muted/70 mt-0.5">
                          listed impact {r.factors.listed_impact}/3 · scale {r.factors.scale}/3 ·{" "}
                          {CERTAINTY_LABEL[r.factors.certainty] ?? r.factors.certainty}
                          {r.factors.format && r.factors.format !== "news" ? ` · ${r.factors.format}${r.new_score === 0.35 ? " (capped at 35)" : ""}` : ""}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Send Test Digest Button ─────────────────────────────────────────

function DigestTestButton() {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [stories, setStories] = useState(3);

  const STORY_OPTIONS = [3, 8, 9, 15, 25];

  async function handleSend() {
    setSending(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/digest-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stories }),
      });
      const data = await res.json();
      setResult({ http_status: res.status, ...data });
    } catch (err: unknown) {
      setResult({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setSending(false);
    }
  }

  function handlePreview() {
    // Read-only HTML preview of the real template with the SAMPLE set at the
    // chosen size. Opens in a new tab so the admin page stays put; sends
    // nothing and is not rate-limited.
    const url = `/api/admin/digest-test?preview=1&stories=${stories}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <AdminCard title="Email digest">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <p className="text-xs text-ast-muted">
          Sends one test digest to your own address, or previews it in a browser. No alert or cadence state is changed.
        </p>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <label
            htmlFor="digest-test-stories"
            className="text-[10px] uppercase tracking-wider text-ast-muted"
          >
            Stories
          </label>
          <select
            id="digest-test-stories"
            value={stories}
            onChange={(e) => setStories(Number(e.target.value))}
            disabled={sending}
            className="px-2 py-1.5 text-xs font-mono rounded border border-ast-border bg-ast-bg text-ast-text focus:outline-none focus:border-ast-accent focus:ring-1 focus:ring-ast-accent disabled:opacity-50"
          >
            {STORY_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <button
            onClick={handlePreview}
            disabled={sending}
            className={BTN_SECONDARY}
          >
            Preview
          </button>
          <button
            onClick={handleSend}
            disabled={sending}
            className={`${BTN_PRIMARY} gap-1.5`}
          >
            {sending ? (
              <>
                <span aria-hidden="true" className="inline-block w-3 h-3 border-2 border-ast-bg/30 border-t-ast-bg rounded-full animate-spin" />
                Sending…
              </>
            ) : (
              "Send test digest"
            )}
          </button>
        </div>
      </div>
      {result && (
        <pre className="mt-2 p-2 rounded bg-ast-bg border border-ast-border text-[10px] text-ast-text overflow-x-auto whitespace-pre-wrap">
          {JSON.stringify(result, null, 2)}
        </pre>
      )}
    </AdminCard>
  );
}

// ── Bar Chart Component ────────────────────────────────────────────

interface BarChartProps {
  data: { date: string; count: number }[];
  color: string;
  label: string;
  /** Noun for one count in the tooltip, e.g. "articles". */
  unit?: string;
  /** Shown in place of the bars when there is no data. */
  emptyText?: string;
}

function BarChart({ data, color, label, unit = "items", emptyText = "No data available" }: BarChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div>
        <span className="text-[10px] font-mono font-semibold text-ast-accent uppercase tracking-wider">{label}</span>
        <div className="h-28 flex items-center justify-center">
          <span className="text-ast-muted text-xs">{emptyText}</span>
        </div>
      </div>
    );
  }

  const maxCount = Math.max(...data.map((d) => d.count), 1);
  const barWidth = 100 / data.length;
  const total = data.reduce((sum, d) => sum + d.count, 0);

  return (
    <div className="relative">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <span className="text-[10px] font-mono font-semibold text-ast-accent uppercase tracking-wider">{label}</span>
        <span className="text-[11px] text-ast-muted tabular-nums">{total.toLocaleString()} total</span>
      </div>
      <div className="relative h-20">
        <svg
          role="img"
          aria-label={`${label}: ${total} total, peak ${maxCount}`}
          viewBox="0 0 100 100"
          className="w-full h-full"
          preserveAspectRatio="none"
          onMouseLeave={() => setHoveredIndex(null)}
        >
          {data.map((item, i) => {
            const height = (item.count / maxCount) * 100;
            const x = i * barWidth;
            return (
              <g key={i}>
                <rect
                  x={x + 0.5}
                  y={100 - height}
                  width={barWidth - 1}
                  height={height}
                  fill={color}
                  opacity={hoveredIndex === i ? 0.8 : 0.6}
                  className="transition-opacity cursor-pointer"
                  onMouseEnter={() => setHoveredIndex(i)}
                />
              </g>
            );
          })}
        </svg>
        {/* Hover tooltip */}
        {hoveredIndex !== null && data[hoveredIndex] && (
          <div
            className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 px-2 py-1 bg-ast-surface border border-ast-border rounded shadow-lg text-xs whitespace-nowrap z-10"
            style={{
              left: `${(hoveredIndex / data.length) * 100 + barWidth / 2}%`,
            }}
          >
            <div className="text-ast-text font-semibold">
              {new Date(data[hoveredIndex].date).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}
            </div>
            <div className="text-ast-muted">{data[hoveredIndex].count} {unit}</div>
          </div>
        )}
      </div>
      {/* X-axis labels (abbreviated dates) */}
      <div className="flex justify-between mt-1 text-[9px] text-ast-muted">
        <span>
          {new Date(data[0].date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        </span>
        <span>
          {new Date(data[data.length - 1].date).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
          })}
        </span>
      </div>
    </div>
  );
}

function MultiLineChart({ data }: { data: { entity: string, data: { date: string, count: number }[] }[] }) {
  const [tooltip, setTooltip] = useState<{ x: number; y: number; date: string; values: { entity: string; count: number; color: string }[] } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center">
        <span className="text-ast-muted text-xs">No data available</span>
      </div>
    );
  }

  const allDates = Array.from(new Set(
    data.flatMap(series => series.data.map(d => d.date))
  )).sort();
  if (allDates.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center">
        <span className="text-ast-muted text-xs">No dates available</span>
      </div>
    );
  }

  const globalMax = Math.max(...data.flatMap(series => series.data.map(d => d.count)), 1);
  const colors = ['var(--ast-accent)', 'var(--ast-gold)', 'var(--ast-pink)', '#9c88ff', '#00a8ff'];
  const PAD_L = 4; const PAD_R = 4; const PAD_T = 4; const PAD_B = 4;
  const W = 100 - PAD_L - PAD_R;
  const H = 60 - PAD_T - PAD_B;

  const dateToX = (date: string) => {
    const index = allDates.indexOf(date);
    return PAD_L + (allDates.length === 1 ? W / 2 : (index / (allDates.length - 1)) * W);
  };
  const countToY = (count: number) => PAD_T + H - (count / globalMax) * H;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    // Find nearest date index
    const idx = Math.round((relX * (allDates.length - 1)));
    const clampedIdx = Math.max(0, Math.min(allDates.length - 1, idx));
    const date = allDates[clampedIdx];
    const values = data.slice(0, 5).map((series, i) => {
      const pt = series.data.find(d => d.date === date);
      return { entity: series.entity, count: pt?.count ?? 0, color: colors[i % colors.length] };
    });
    setTooltip({ x: e.clientX - rect.left, y: e.clientY - rect.top, date, values });
  };

  return (
    <div className="space-y-2">
      <div className="relative" style={{ height: '160px' }}>
        <svg
          ref={svgRef}
          viewBox="0 0 100 60"
          preserveAspectRatio="none"
          className="w-full h-full cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setTooltip(null)}
        >
          {data.slice(0, 5).map((series, idx) => {
            const points = series.data
              .map(d => `${dateToX(d.date)},${countToY(d.count)}`)
              .join(' ');
            return (
              <polyline
                key={series.entity}
                points={points}
                fill="none"
                stroke={colors[idx % colors.length]}
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {tooltip && (
            <line
              x1={dateToX(tooltip.date)} y1={PAD_T}
              x2={dateToX(tooltip.date)} y2={PAD_T + H}
              stroke="currentColor" strokeWidth="0.5" strokeDasharray="2,2"
              vectorEffect="non-scaling-stroke" className="text-ast-muted/50"
            />
          )}
        </svg>
        {tooltip && (
          <div
            className="absolute pointer-events-none z-10 bg-ast-surface border border-ast-border rounded px-2 py-1.5 shadow-lg text-[10px] space-y-0.5"
            style={{ left: tooltip.x + 10, top: 4, maxWidth: 160 }}
          >
            <div className="text-ast-muted mb-1">{new Date(tooltip.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
            {tooltip.values.filter(v => v.count > 0).map(v => (
              <div key={v.entity} className="flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: v.color }} />
                <span className="text-ast-text truncate">{v.entity}</span>
                <span className="text-ast-muted ml-auto pl-2 tabular-nums">{v.count}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {/* Legend — below chart, not overlapping */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 justify-center">
        {data.slice(0, 5).map((series, idx) => (
          <div key={series.entity} className="flex items-center gap-1 text-[10px]">
            <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: colors[idx % colors.length] }} />
            <span className="text-ast-muted">{series.entity}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Entity dashboard
function EntitiesDashboard() {
  const [entities, setEntities] = useState<any[]>([]);
  const [tagTimeSeries, setTagTimeSeries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [segmentFilter, setSegmentFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [visibilityFilter, setVisibilityFilter] = useState<"all" | "public" | "private">("all");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchEntitiesCached();
      setEntities(data.entities || []);
      setTagTimeSeries(data.tagTimeSeries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch entities");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Extract unique values for filters.
  // IMPORTANT: every hook must run before the first early return below. On the
  // first render (loading === true) we return early, so if these useMemo calls
  // lived after the guards the loaded render would execute more hooks than the
  // loading render and React would throw error #310 ("rendered more hooks than
  // during the previous render"). All inputs are available from the initial
  // state, so compute defensively against `entities ?? []`.
  const uniqueSegments = useMemo(() => {
    const segments = (entities ?? []).map(e => e.segment).filter((v): v is string => typeof v === 'string' && v.length > 0);
    return [...new Set(segments)].sort();
  }, [entities]);

  const uniqueTypes = useMemo(() => {
    const types = (entities ?? []).map(e => e.entity_type).filter((v): v is string => typeof v === 'string' && v.length > 0);
    return [...new Set(types)].sort();
  }, [entities]);

  // Filtered entities
  const filteredEntities = useMemo(() => {
    return (entities ?? []).filter(entity => {
      // Segment filter
      if (segmentFilter && entity.segment !== segmentFilter) return false;

      // Type filter
      if (typeFilter && entity.entity_type !== typeFilter) return false;

      // Visibility filter
      if (visibilityFilter === "public" && !entity.is_public) return false;
      if (visibilityFilter === "private" && entity.is_public) return false;

      return true;
    });
  }, [entities, segmentFilter, typeFilter, visibilityFilter]);

  // The header and the resolution queue render whatever state the entity list
  // is in, so a slow or failed entity fetch never hides the triage queue.
  const top = (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text">Entities</h2>
        <button onClick={fetchData} className={BTN_SECONDARY}>
          Refresh
        </button>
      </div>

      {/* Resolution triage: unresolved company tags and their fixes */}
      <EntityResolutionPanel
        entityNames={entities.map((e) => e.canonical_name)}
        onAliasSaved={() => {
          // Refresh the alias and tag counts quietly, without the loading
          // state that would replace the entity list.
          clearEntitiesCache();
          fetchEntitiesCached()
            .then((data) => {
              setEntities(data.entities || []);
              setTagTimeSeries(data.tagTimeSeries || []);
            })
            .catch(() => {});
        }}
      />
    </>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {top}
        <div className="flex items-center justify-center py-12">
          <div className="text-ast-muted text-sm">Loading entities...</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        {top}
        <div className="bg-ast-surface border border-ast-border rounded-lg p-6 text-center">
          <div className="text-ast-pink text-sm mb-2">Failed to load entities</div>
          <div className="text-ast-muted text-xs mb-4">{error}</div>
          <button onClick={fetchData} className={BTN_SECONDARY}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!entities || entities.length === 0) {
    return (
      <div className="space-y-6">
        {top}
        <div className="bg-ast-surface border border-ast-border rounded-lg p-6 text-center">
          <div className="text-ast-muted text-sm">No entities found</div>
        </div>
      </div>
    );
  }

  // Prepare data for charts
  const topTenByTagCount = [...entities]
    .sort((a, b) => b.tag_count - a.tag_count)
    .slice(0, 10);
  const topFiveEntities = tagTimeSeries.slice(0, 5);
  const topTagMax = Math.max(...topTenByTagCount.map((e) => Number(e.tag_count) || 0), 1);

  return (
    <div className="space-y-6">
      {top}

      {/* Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Bar chart: top 10 entities by tag count */}
        <AdminCard title="Top entities by tag count">
          <div className="space-y-2">
            {topTenByTagCount.map((entity) => {
              const pct = Math.max(((Number(entity.tag_count) || 0) / topTagMax) * 100, 1);
              return (
                <div key={entity.id} className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-[11px] text-ast-text">{entity.canonical_name}</span>
                    <span className="text-[11px] text-ast-muted tabular-nums shrink-0">{entity.tag_count}</span>
                  </div>
                  <div className="w-full bg-ast-border/40 rounded h-1.5 overflow-hidden">
                    <div className="h-full rounded bg-ast-accent" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </AdminCard>

        {/* Line chart: tag mentions over time (30 days, top 5 entities) */}
        <AdminCard title="Tag mentions, last 30 days" className="flex flex-col">
          <div className={topFiveEntities.length > 0 ? "h-full min-h-[240px] flex-1" : "h-24"}>
            <MultiLineChart data={topFiveEntities} />
          </div>
        </AdminCard>
      </div>

      {/* Entity table */}
      <AdminCard
        title="All entities"
        action={
          <span role="status" className="text-[11px] text-ast-muted tabular-nums">
            {filteredEntities.length} of {entities.length}
          </span>
        }
      >
        {/* Filter bar */}
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div>
            <label htmlFor="entities-segment" className={FIELD_LABEL}>Segment</label>
            <select
              id="entities-segment"
              value={segmentFilter}
              onChange={(e) => setSegmentFilter(e.target.value)}
              className={`${TEXT_INPUT} py-1.5 text-xs w-auto`}
            >
              <option value="">All segments</option>
              {uniqueSegments.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="entities-type" className={FIELD_LABEL}>Type</label>
            <select
              id="entities-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className={`${TEXT_INPUT} py-1.5 text-xs w-auto`}
            >
              <option value="">All types</option>
              {uniqueTypes.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <span className={FIELD_LABEL} id="entities-visibility-label">Visibility</span>
            <div role="group" aria-labelledby="entities-visibility-label" className="flex items-center">
              {(["all", "public", "private"] as const).map((v, i) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={visibilityFilter === v}
                  onClick={() => setVisibilityFilter(v)}
                  className={`px-3 py-1.5 text-xs font-mono uppercase tracking-wider border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent focus-visible:z-10 ${
                    i === 0 ? "rounded-l" : i === 2 ? "rounded-r -ml-px" : "-ml-px"
                  } ${
                    visibilityFilter === v
                      ? "relative border-ast-accent text-ast-accent bg-ast-accent/10"
                      : "border-ast-border text-ast-muted hover:text-ast-text"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="-mx-5 -mb-5 border-t border-ast-border">
          <div className={`hidden sm:grid ${ENTITY_GRID} gap-3 px-5 py-2 border-b border-ast-border text-[10px] font-mono uppercase tracking-wider text-ast-muted`}>
            <span>Entity</span>
            <span>Segment</span>
            <span>Type</span>
            <span className="text-right">Aliases</span>
            <span className="text-right">Tags</span>
            <span className="text-right">Signals</span>
            <span />
          </div>

          {filteredEntities.length === 0 ? (
            <div className="px-5 py-6 text-center">
              <p className="text-xs text-ast-muted mb-3">No entities match these filters.</p>
              <button
                type="button"
                onClick={() => { setSegmentFilter(""); setTypeFilter(""); setVisibilityFilter("all"); }}
                className={BTN_SECONDARY}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-ast-border">
              {filteredEntities.map((entity, index) => {
                const key = entity.id ?? index;
                const open = expandedRow === entity.id;
                const panelId = `entity-aliases-${key}`;
                return (
                  <li key={key}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={panelId}
                      onClick={() => setExpandedRow(open ? null : entity.id)}
                      className={`w-full text-left px-5 py-3 grid grid-cols-[minmax(0,1fr)_1rem] ${ENTITY_GRID} gap-x-3 gap-y-1 items-center hover:bg-ast-bg/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ast-accent`}
                    >
                      <span className="min-w-0 flex items-center gap-2">
                        <span className="truncate text-sm text-ast-text">{entity.canonical_name}</span>
                        <VisibilityBadge isPublic={!!entity.is_public} ticker={entity.ticker} />
                      </span>
                      <span aria-hidden="true" className="sm:hidden row-span-2 text-ast-muted text-xs">{open ? "▾" : "▸"}</span>
                      <span className="sm:hidden text-[11px] text-ast-muted tabular-nums">
                        {entity.segment || "—"} · {entity.entity_type || "—"} · {entity.tag_count} tags · {entity.signal_count} signals · {entity.alias_count} aliases
                      </span>
                      <span className="hidden sm:block text-xs leading-snug text-ast-text break-words">{entity.segment || "—"}</span>
                      <span className="hidden sm:block truncate text-xs text-ast-text">{entity.entity_type || "—"}</span>
                      <span className="hidden sm:block text-right text-xs text-ast-text tabular-nums">{entity.alias_count}</span>
                      <span className="hidden sm:block text-right text-xs text-ast-text tabular-nums">{entity.tag_count}</span>
                      <span className="hidden sm:block text-right text-xs text-ast-text tabular-nums">{entity.signal_count}</span>
                      <span aria-hidden="true" className="hidden sm:block text-ast-muted text-xs text-center">{open ? "▾" : "▸"}</span>
                    </button>

                    {open && (
                      <div id={panelId} className="px-5 pb-3 pt-1 bg-ast-bg/30">
                        <EntityAliasList
                          entityId={entity.id}
                          canonicalName={entity.canonical_name}
                          aliases={Array.isArray(entity.aliases) ? entity.aliases : []}
                          onRemoved={(alias) => {
                            clearEntitiesCache();
                            setEntities((prev) =>
                              prev.map((e) =>
                                e.id === entity.id
                                  ? {
                                      ...e,
                                      aliases: (e.aliases || []).filter((a: string) => a !== alias),
                                      alias_count: Math.max(0, (e.alias_count || 0) - 1),
                                    }
                                  : e
                              )
                            );
                          }}
                        />
                        <EntityEditForm
                          entity={entity}
                          onSaved={(updated) => {
                            clearEntitiesCache();
                            setEntities((prev) => prev.map((e) => (e.id === updated.id ? { ...e, ...updated } : e)));
                          }}
                        />
                        <EntityOwnershipEditor entity={entity} options={entities} />
                        <EntityMergeForm
                          entity={entity}
                          options={entities}
                          onMerged={() => {
                            setExpandedRow(null);
                            clearEntitiesCache();
                            fetchEntitiesCached()
                              .then((data) => {
                                setEntities(data.entities || []);
                                setTagTimeSeries(data.tagTimeSeries || []);
                              })
                              .catch(() => {});
                          }}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </AdminCard>
    </div>
  );
}

/** Column template for the entities table at sm and up. */
// Segment names run long ("Major Asian Publishers"), so that column takes a
// share of the spare width and wraps instead of cutting the name off.
const ENTITY_GRID = "sm:grid-cols-[minmax(0,1.4fr)_minmax(9rem,1fr)_5.5rem_3.5rem_3.5rem_3.5rem_1rem]";

/** Public entities show their ticker (or PUBLIC); private ones say PRIVATE. */
function VisibilityBadge({ isPublic, ticker }: { isPublic: boolean; ticker?: string | null }) {
  return isPublic ? (
    <span className="shrink-0 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-mint/40 text-ast-mint">
      {ticker || "Public"}
    </span>
  ) : (
    <span className="shrink-0 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-border text-ast-muted">
      Private
    </span>
  );
}

// ── Invites Dashboard ──────────────────────────────────────────────

type RowStatus = { state: 'sending' | 'sent' | 'error'; msg: string };

function InvitesDashboard() {
  const [invites, setInvites] = useState<{email: string; created_at: string; status?: string}[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  // Feedback for Resend / Approve, shown on the row that was clicked.
  const [rowStatus, setRowStatus] = useState<Record<string, RowStatus>>({});
  const setRow = (email: string, status: RowStatus | null) =>
    setRowStatus((prev) => {
      const next = { ...prev };
      if (status) next[email] = status;
      else delete next[email];
      return next;
    });
  const clearRowLater = (email: string) =>
    setTimeout(() => setRow(email, null), 8000);

  // Only the first load shows the loading screen; refreshes after an action
  // keep the list on screen.
  const loadedOnce = useRef(false);

  const fetchInvites = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/invites');
      if (res.status === 404) {
        // API not yet implemented, treat as empty list
        setInvites([]);
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setInvites(data.invites || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch invites');
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchInvites();
  }, [fetchInvites]);

  const handleAdd = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newEmail.trim()) return;
    setToast(null);
    try {
      const res = await fetch('/api/admin/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newEmail.trim() }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const added = await res.json().catch(() => ({}));
      setNewEmail('');
      fetchInvites();
      setToast(added.invite_sent === false
        ? { ok: false, msg: `${newEmail.trim()} added to the allowlist, but the invite email was not sent` }
        : added.sent === 'password_link'
          ? { ok: true, msg: `${newEmail.trim()} already has an account, so a set-password link was sent instead` }
          : { ok: true, msg: `Invite sent to ${newEmail.trim()}` });
      setTimeout(() => setToast(null), 6000);
    } catch (err) {
      setToast({ ok: false, msg: err instanceof Error ? err.message : 'Failed to add invite' });
    }
  };

  const handleApprove = async (email: string) => {
    setRow(email, { state: 'sending', msg: 'Sending invite…' });
    try {
      const res = await fetch('/api/admin/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const added = await res.json().catch(() => ({}));
      setRow(email, added.invite_sent === false
        ? { state: 'error', msg: 'Added to the allowlist, but the invite email was not sent' }
        : added.sent === 'password_link'
          ? { state: 'sent', msg: 'Already has an account: set-password link sent' }
          : { state: 'sent', msg: 'Invite sent' });
      fetchInvites();
      clearRowLater(email);
    } catch (err) {
      setRow(email, { state: 'error', msg: err instanceof Error ? err.message : 'Failed to approve request' });
    }
  };

  const handleDelete = async (email: string) => {
    if (!confirm(`Remove ${email}?`)) return;
    try {
      const res = await fetch(`/api/admin/invites?email=${encodeURIComponent(email)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      fetchInvites();
    } catch (err) {
      setToast({ ok: false, msg: err instanceof Error ? err.message : 'Failed to delete invite' });
    }
  };

  const handleResend = async (email: string) => {
    setRow(email, { state: 'sending', msg: 'Sending…' });
    try {
      const res = await fetch('/api/admin/invites/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const resent = await res.json().catch(() => ({}));
      const at = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      setRow(email, {
        state: 'sent',
        msg: resent.sent === 'password_link'
          ? `Has an account: set-password link sent at ${at}`
          : `Invite resent at ${at}`,
      });
      clearRowLater(email);
    } catch (err) {
      setRow(email, { state: 'error', msg: err instanceof Error ? err.message : 'Failed to resend invite' });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-ast-muted text-sm">Loading invites...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-ast-surface border border-ast-border rounded-lg p-6 text-center">
        <div className="text-ast-pink text-sm mb-2">Failed to load invites</div>
        <div className="text-ast-muted text-xs mb-4">{error}</div>
        <button onClick={fetchInvites} className={BTN_SECONDARY}>
          Retry
        </button>
      </div>
    );
  }

  const STATUS_LABEL: Record<string, string> = { activated: "Activated", invited: "Invited", requested: "Requested" };
  const STATUS_CLASS: Record<string, string> = {
    activated: "text-ast-mint border-ast-mint/40",
    invited: "text-ast-accent border-ast-accent/40",
    requested: "text-ast-gold border-ast-gold/40",
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text">
          Invites <span className="text-ast-muted tabular-nums">· {invites.length}</span>
        </h2>
        <button onClick={fetchInvites} className={BTN_SECONDARY}>
          Refresh
        </button>
      </div>

      {/* Add Email Form */}
      <AdminCard title="Add email">
        <form onSubmit={handleAdd}>
          <label htmlFor="invite-email" className={FIELD_LABEL}>Email</label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="invite-email"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="user@example.com"
              className={`${TEXT_INPUT} sm:flex-1`}
            />
            <button type="submit" className={BTN_PRIMARY}>
              Add and invite
            </button>
          </div>
          <p role="status" aria-live="polite" className={`mt-2 min-h-[1rem] text-xs ${toast?.ok ? "text-ast-mint" : "text-ast-pink"}`}>
            {toast?.msg}
          </p>
        </form>
      </AdminCard>

      {/* Table */}
      <AdminCard title="Allowlist">
        <div className="-mx-5 -mb-5">
          <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_7rem_6.5rem_auto] gap-3 px-5 py-2 border-b border-ast-border text-[10px] font-mono uppercase tracking-wider text-ast-muted">
            <span>Email</span>
            <span>Added</span>
            <span>Status</span>
            <span />
          </div>
          {invites.length === 0 ? (
            <div className="px-5 py-4 text-center text-ast-muted text-sm">
              No invites yet. Add an email above.
            </div>
          ) : (
            <ul className="divide-y divide-ast-border">
              {invites.map((invite) => (
                <li
                  key={invite.email}
                  className="px-5 py-3 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem_auto] gap-x-3 gap-y-1.5 items-center hover:bg-ast-bg/40 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block text-sm text-ast-text break-all sm:truncate">{invite.email}</span>
                    <span
                      role="status"
                      aria-live="polite"
                      className={`block text-[11px] ${
                        rowStatus[invite.email]?.state === 'error'
                          ? 'text-ast-pink'
                          : rowStatus[invite.email]?.state === 'sent'
                            ? 'text-ast-mint'
                            : 'text-ast-muted'
                      }`}
                    >
                      {rowStatus[invite.email] && (
                        <>
                          {rowStatus[invite.email].state === 'sent' ? '✓ ' : rowStatus[invite.email].state === 'error' ? '✕ ' : ''}
                          {rowStatus[invite.email].msg}
                        </>
                      )}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 sm:contents">
                    <span className="text-[11px] text-ast-muted tabular-nums">
                      <span className="sm:hidden">Added </span>
                      {invite.created_at ? new Date(invite.created_at).toLocaleDateString() : '—'}
                    </span>
                    <span>
                      {invite.status && (
                        <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border ${STATUS_CLASS[invite.status] ?? "text-ast-muted border-ast-border"}`}>
                          {STATUS_LABEL[invite.status] ?? "Pending"}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    {invite.status === "requested" ? (
                      <button
                        onClick={() => handleApprove(invite.email)}
                        disabled={rowStatus[invite.email]?.state === 'sending'}
                        className={`${BTN_SECONDARY} disabled:opacity-60 disabled:cursor-wait`}
                      >
                        {rowStatus[invite.email]?.state === 'sending' ? 'Sending…' : 'Approve'}
                      </button>
                    ) : (
                      <button
                        onClick={() => handleResend(invite.email)}
                        disabled={rowStatus[invite.email]?.state === 'sending'}
                        className={`${BTN_SECONDARY} disabled:opacity-60 disabled:cursor-wait`}
                      >
                        {rowStatus[invite.email]?.state === 'sending'
                          ? 'Sending…'
                          : rowStatus[invite.email]?.state === 'sent'
                            ? 'Sent ✓'
                            : 'Resend'}
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(invite.email)}
                      aria-label={`Remove ${invite.email}`}
                      className={BTN_DANGER}
                    >
                      Remove
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </AdminCard>
    </div>
  );
}

function PipelineDashboard({ onOpenEntities }: { onOpenEntities: () => void }) {
  const [stats, setStats] = useState<PipelineStats | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthResponseTime, setHealthResponseTime] = useState<number | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Example requests read the key from the shell; make a key under Profile, Plan & API.
  const API_KEY_VAR = "$AST_API_KEY";
  const BASE_URL = "https://terminal.always-scheming.com";

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/pipeline");
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch stats");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const start = performance.now();
      const res = await fetch("/api/v1/health");
      const end = performance.now();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setHealth(await res.json());
      setHealthResponseTime(Math.round(end - start));
      setHealthFailed(false);
    } catch (err) {
      setHealthFailed(true);
      console.error("Health check failed:", err);
    }
  }, []);

  useEffect(() => {
    fetchStats();
    fetchHealth();
  }, [fetchStats, fetchHealth]);

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  };

  // The page shows at once and the numbers fill in: "…" while the first load
  // runs, "—" if it failed. A refresh keeps the last numbers on screen.
  const blank = loading ? "…" : "—";
  const totalTags = stats?.tagsByDimension.reduce((sum, d) => sum + d.count, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* Header with refresh */}
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text">Pipeline health</h2>
        <button onClick={() => { fetchStats(); fetchHealth(); }} disabled={loading} className={BTN_SECONDARY}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {error && (
        <div role="alert" className="bg-ast-surface border border-ast-border rounded-lg px-4 py-3 text-xs">
          <span className="text-ast-pink">Failed to load pipeline stats</span>{" "}
          <span className="text-ast-muted">
            ({error}). {stats ? "The numbers below are from the last load." : "Press Refresh to try again."}
          </span>
        </div>
      )}

      <AddStoryForm onAdded={fetchStats} />

      {/* Manual digest trigger — sends one test email to the calling admin */}
      <DigestTestButton />

      {/* Coverage Section */}
      <AdminCard title="Coverage">
        <div className="grid grid-cols-2 gap-4 mb-4">
          <Stat label="Total articles" value={stats ? stats.articles.total.toLocaleString() : blank} />
          <Stat
            label="Tagged"
            value={stats ? stats.articles.tagged.toLocaleString() : blank}
            tone="text-ast-accent"
            sub={stats ? `${stats.articles.taggedPct.toFixed(1)}% of total` : undefined}
          />
        </div>

        {/* Dimension breakdown */}
        {stats && stats.tagsByDimension.length > 0 && (
          <div className="border-t border-ast-border pt-3">
            <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-2">
              Tags by dimension, share of all tags
            </div>
            <div className="space-y-2">
              {stats.tagsByDimension.map((dim) => {
                const pctNum = totalTags > 0 ? (dim.count / totalTags) * 100 : 0;
                return (
                  <div key={dim.dimension}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ast-text capitalize">{dim.dimension}</span>
                      <span className="text-ast-muted tabular-nums">
                        {dim.count.toLocaleString()} ({pctNum.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="mt-1 h-1 rounded bg-ast-border/60">
                      <div className="h-full rounded bg-ast-accent/70" style={{ width: `${pctNum}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Entity resolution summary; the triage queue lives on the Entities tab */}
        <div className="border-t border-ast-border pt-3 mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-ast-muted">
            Company tags resolved{" "}
            {stats ? (
              <>
                <span className="text-ast-text tabular-nums">{stats.entityResolution.resolvedPct.toFixed(1)}%</span>
                <span className="tabular-nums">
                  {" "}· {stats.entityResolution.resolved.toLocaleString()} / {stats.entityResolution.total.toLocaleString()}
                </span>
                {stats.entityResolution.topUnresolved.length > 0 && (
                  <span className="text-ast-gold"> · {stats.entityResolution.topUnresolved.length} to review</span>
                )}
              </>
            ) : (
              blank
            )}
          </span>
          <button
            type="button"
            onClick={onOpenEntities}
            className="text-xs font-mono uppercase tracking-wider text-ast-accent underline underline-offset-2 hover:text-ast-accent/80"
          >
            Resolve in Entities →
          </button>
        </div>
      </AdminCard>

      {/* Time-Series Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-ast-surface border border-ast-border rounded-lg p-4">
          <BarChart
            data={stats?.articleTimeSeries ?? []}
            color="rgb(var(--ast-accent-rgb))"
            label="Articles / day, last 14 days"
            unit="articles"
            emptyText={loading ? "Loading…" : undefined}
          />
        </div>
        <div className="bg-ast-surface border border-ast-border rounded-lg p-4">
          <BarChart
            data={stats?.signalTimeSeries ?? []}
            color="rgb(var(--ast-mint-rgb))"
            label="Signals / day, last 14 days"
            unit="signals"
            emptyText={loading ? "Loading…" : undefined}
          />
        </div>
      </div>

      {/* Signals Section */}
      <AdminCard title="Signals">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div>
            <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-1">
              Total signals
            </div>
            <div className={`text-2xl font-semibold tabular-nums mb-2 ${stats?.signals.total === 0 ? "text-ast-pink" : "text-ast-mint"}`}>
              {stats ? stats.signals.total.toLocaleString() : blank}
            </div>
            <ExtractSignalsButton onDone={fetchStats} />
            <BackfillEmbeddingsButton />
          </div>
          <Stat
            label="Cleared gate"
            value={stats ? stats.importanceGate.cleared.toLocaleString() : blank}
            sub={stats ? `${stats.importanceGate.clearedNoSignal} no signal yet` : undefined}
          />
          <Stat
            label="Last signal"
            value={!stats ? blank : stats.signals.lastCreatedAt ? timeAgo(stats.signals.lastCreatedAt) : "Never"}
            tone={!stats || stats.signals.lastCreatedAt ? "text-ast-text" : "text-ast-pink"}
          />
        </div>

        {/* Signals by type */}
        {stats && stats.signals.byType.length > 0 && (
          <div className="border-t border-ast-border pt-3">
            <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider mb-2">
              By type
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1 text-xs">
              {stats.signals.byType.map((st) => (
                <div key={st.signal_type} className="flex items-center justify-between">
                  <span className="text-ast-text">{st.signal_type}</span>
                  <span className="text-ast-muted tabular-nums">{st.count.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Relevance scoring preview (read-only) */}
        <div className="border-t border-ast-border pt-3 mt-3">
          <div className="text-[10px] font-mono text-ast-muted uppercase tracking-wider">
            Relevance scoring preview
          </div>
          <p className="text-[11px] text-ast-muted mt-1">
            Re-scores the 50 newest signals with the proposed rubric prompt and shows old and new scores side by side. Saves nothing.
          </p>
          <ScorePreviewButton />
        </div>
      </AdminCard>

      {/* Earnings comparisons: run, save as a draft, publish */}
      <AdminCard title="Earnings comparisons">
        <EarningsDiffPreview />
      </AdminCard>

      {/* API Readiness Section (collapsed: reference material, not a daily check) */}
      <details className="group bg-ast-surface border border-ast-border rounded-lg">
        <summary className="cursor-pointer list-none px-5 py-3 flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent rounded-lg">
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-ast-accent">API readiness</span>
          <span className="flex items-center gap-3 text-[11px] text-ast-muted tabular-nums">
            {healthFailed ? (
              <span className="text-ast-pink">health check failed</span>
            ) : health ? (
              <>
                <span>{healthResponseTime !== null ? `${healthResponseTime}ms` : "—"}</span>
                <span className="text-ast-mint">{health.build}</span>
              </>
            ) : (
              <span>checking…</span>
            )}
            <span aria-hidden="true" className="transition-transform group-open:rotate-90">▸</span>
          </span>
        </summary>
        <div className="px-5 pb-5 pt-1 border-t border-ast-border">
        {/* API key */}
        <div className="mb-3 text-xs text-ast-muted">
          Examples use <code className="text-ast-text">$AST_API_KEY</code>. Make a key under{" "}
          <a href="/profile#plan" className="text-ast-accent underline">Profile, Plan &amp; API</a>.
        </div>

        {/* Example curl commands */}
        <div className="space-y-2">
          <div className="text-[10px] text-ast-muted uppercase tracking-wider mb-1.5">
            Example Requests
          </div>
          
          {[
            { label: "Items", cmd: `curl "${BASE_URL}/api/v1/items?limit=5" -H "Authorization: Bearer ${API_KEY_VAR}"` },
            { label: "Signals", cmd: `curl "${BASE_URL}/api/v1/signals?limit=5" -H "Authorization: Bearer ${API_KEY_VAR}"` },
            { label: "Entities", cmd: `curl "${BASE_URL}/api/v1/entities?alias=Roblox" -H "Authorization: Bearer ${API_KEY_VAR}"` },
          ].map((item) => (
            <div key={item.label} className="border border-ast-border rounded p-2">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] text-ast-accent uppercase tracking-wider font-semibold">
                  {item.label}
                </span>
                <button
                  onClick={() => copyToClipboard(item.cmd, item.label)}
                  aria-label={`Copy ${item.label} request`}
                  className={BTN_SECONDARY}
                >
                  {copied === item.label ? "Copied" : "Copy"}
                </button>
              </div>
              <code className="block text-[10px] font-mono text-ast-muted break-all">
                {item.cmd}
              </code>
            </div>
          ))}
        </div>
        </div>
      </details>
    </div>
  );
}

// ── Main Admin Page ────────────────────────────────────────────────

export default function AdminPage() {
  const router = useRouter();
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [logs, setLogs] = useState<IngestionLogRow[]>([]);
  // Per-dataset load flags: only the tabs that actually render sources/logs
  // wait on them. The default Pipeline tab no longer blocks on /api/sources.
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("pipeline");
  const [sortField, setSortField] = useState<SortField>("articles");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [minArticles, setMinArticles] = useState("");
  const [maxArticles, setMaxArticles] = useState("");

  const fetchSources = useCallback(async () => {
    try {
      const res = await fetch("/api/sources");
      const data = await res.json();
      setSources(data.sources || []);
    } catch (err) {
      console.error("Failed to fetch sources:", err);
    } finally {
      setSourcesLoaded(true);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await fetch("/api/health/logs");
      const data = await res.json();
      setLogs(data.logs || []);
    } catch (err) {
      console.error("Failed to fetch logs:", err);
    } finally {
      setLogsLoaded(true);
    }
  }, []);

  useEffect(() => {
    // Check admin access
    fetch("/api/user/preferences")
      .then((r) => {
        if (r.status === 401 || r.status === 403) {
          router.push("/");
          return;
        }
        return r.json();
      })
      .then((data) => {
        if (data && data.profile?.role !== "admin") {
          router.push("/");
        }
      })
      .catch(() => {});
  }, [router]);

  // Fetch sources/logs lazily — only when a tab that renders them is active.
  // The default Pipeline tab needs neither, so its first paint no longer waits
  // on /api/sources (measured ~1 s warm / ~6 s cold).
  useEffect(() => {
    if ((tab === "sources" || tab === "health") && !sourcesLoaded) {
      fetchSources();
    }
    if (tab === "health" && !logsLoaded) {
      fetchLogs();
    }
  }, [tab, sourcesLoaded, logsLoaded, fetchSources, fetchLogs]);

  function handleSort(field: SortField) {
    if (field === sortField) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDir(field === "name" || field === "type" ? "asc" : "desc");
    }
  }

  const sortedSources = useMemo(() => {
    const mul = sortDir === "asc" ? 1 : -1;
    const min = minArticles !== "" ? parseInt(minArticles, 10) : null;
    const max = maxArticles !== "" ? parseInt(maxArticles, 10) : null;
    return [...sources]
      .filter((s) => {
        if (min !== null && !isNaN(min) && s.article_count < min) return false;
        if (max !== null && !isNaN(max) && s.article_count > max) return false;
        return true;
      })
      .sort((a, b) => {
      switch (sortField) {
        case "name":
          return mul * a.name.localeCompare(b.name);
        case "type":
          return mul * a.source_type.localeCompare(b.source_type);
        case "articles":
          return mul * (a.article_count - b.article_count);
        case "last_fetch": {
          const aT = a.last_fetched_at ? new Date(a.last_fetched_at).getTime() : 0;
          const bT = b.last_fetched_at ? new Date(b.last_fetched_at).getTime() : 0;
          return mul * (aT - bT);
        }
        case "latest_article": {
          const aT = a.latest_article_at ? new Date(a.latest_article_at).getTime() : 0;
          const bT = b.latest_article_at ? new Date(b.latest_article_at).getTime() : 0;
          return mul * (aT - bT);
        }
        case "status":
          return mul * (Number(a.active) - Number(b.active));
        default:
          return 0;
      }
    });
  }, [sources, sortField, sortDir, minArticles, maxArticles]);

  async function toggleSource(id: string, active: boolean) {
    await fetch("/api/sources", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, active: !active }),
    });
    fetchSources();
  }

  async function deleteSource(id: string) {
    try {
      const res = await fetch(`/api/sources?id=${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        alert(`Delete failed: ${data.error}`);
        return;
      }
    } catch (err) {
      alert("Delete failed — network error");
      return;
    }
    fetchSources();
  }

  return (
    <div className="min-h-screen">
      {/* Header */}
      <header className="border-b border-ast-border sticky top-0 z-50 bg-ast-bg/95 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-ast-muted hover:text-ast-accent transition-colors text-xs">
              ← Terminal
            </Link>
            <span className="text-ast-border">|</span>
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="text-ast-accent text-lg">⚙</span>
              <h1 className="font-semibold text-lg tracking-tight">
                <span className="text-ast-text">Admin</span>
              </h1>
            </div>
          </div>
          <HeaderAccount />
        </div>
      </header>

      {/* Tabs */}
      <div className="border-b border-ast-border bg-ast-bg/95 sticky top-[53px] z-40">
        <div role="tablist" aria-label="Admin sections" className="max-w-5xl mx-auto px-4 flex items-center gap-0 overflow-x-auto">
          <button
            role="tab"
            aria-selected={tab === "pipeline"}
            onClick={() => setTab("pipeline")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "pipeline"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Pipeline
          </button>
          <button
            role="tab"
            aria-selected={tab === "entities"}
            onClick={() => setTab("entities")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "entities"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Entities
          </button>
          <button
            role="tab"
            aria-selected={tab === "tags"}
            onClick={() => setTab("tags")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "tags"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Tags
          </button>
          <button
            role="tab"
            aria-selected={tab === "invites"}
            onClick={() => setTab("invites")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "invites"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Invites
          </button>
          <button
            role="tab"
            aria-selected={tab === "sources"}
            onClick={() => setTab("sources")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "sources"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Sources
          </button>
          <button
            role="tab"
            aria-selected={tab === "health"}
            onClick={() => setTab("health")}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
              tab === "health"
                ? "border-ast-accent text-ast-accent"
                : "border-transparent text-ast-muted hover:text-ast-text"
            }`}
          >
            Ingestion Health
          </button>
        </div>
      </div>

      {/* Content */}
      <main className="max-w-5xl mx-auto px-4 py-6">
        {tab === "sources" ? (
          !sourcesLoaded ? (
            <AdminSkeleton />
          ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text">
                Sources <span className="text-ast-muted tabular-nums">· {sources.length}</span>
              </h2>
              <div className="ml-auto">
                <FetchAllButton onDone={() => { fetchSources(); fetchLogs(); }} />
              </div>
              {/* Closed: a button beside Fetch all. Open: a full-width card (basis-full). */}
              <AddSourceForm onAdded={fetchSources} />
            </div>

            <AdminCard
              title="All sources"
              action={
                <SortSelect
                  options={[
                    { field: "name", label: "Name" },
                    { field: "type", label: "Type" },
                    { field: "articles", label: "Articles" },
                    { field: "last_fetch", label: "Last fetch" },
                    { field: "latest_article", label: "Latest article" },
                    { field: "status", label: "Status" },
                  ]}
                  field={sortField}
                  dir={sortDir}
                  onSort={handleSort}
                />
              }
            >
              {/* Article-count filter */}
              <div className="flex flex-wrap items-end gap-2 mb-4">
                <div className="w-28">
                  <label htmlFor="sources-min-articles" className={FIELD_LABEL}>Min articles</label>
                  <input
                    id="sources-min-articles"
                    type="number"
                    inputMode="numeric"
                    value={minArticles}
                    onChange={(e) => setMinArticles(e.target.value)}
                    className={`${TEXT_INPUT} py-1.5 tabular-nums`}
                  />
                </div>
                <div className="w-28">
                  <label htmlFor="sources-max-articles" className={FIELD_LABEL}>Max articles</label>
                  <input
                    id="sources-max-articles"
                    type="number"
                    inputMode="numeric"
                    value={maxArticles}
                    onChange={(e) => setMaxArticles(e.target.value)}
                    className={`${TEXT_INPUT} py-1.5 tabular-nums`}
                  />
                </div>
                <span role="status" className="ml-auto text-[11px] text-ast-muted tabular-nums">
                  Showing {sortedSources.length} of {sources.length}
                </span>
              </div>

              <div className="-mx-5 -mb-5 border-t border-ast-border">
                <div className={`hidden sm:grid ${SOURCE_GRID} gap-x-3 items-center px-5 py-2 border-b border-ast-border`}>
                  <span />
                  <SortHeader label="Name" field="name" currentField={sortField} currentDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Type" field="type" currentField={sortField} currentDir={sortDir} onSort={handleSort} />
                  <SortHeader label="Articles" field="articles" currentField={sortField} currentDir={sortDir} onSort={handleSort} className="justify-end" />
                  <SortHeader label="Last fetch" field="last_fetch" currentField={sortField} currentDir={sortDir} onSort={handleSort} className="justify-end" />
                  <SortHeader label="Latest article" field="latest_article" currentField={sortField} currentDir={sortDir} onSort={handleSort} className="justify-end" />
                  <SortHeader label="Status" field="status" currentField={sortField} currentDir={sortDir} onSort={handleSort} className="justify-center" />
                  <span />
                </div>

                <ul className="divide-y divide-ast-border">
                  {sortedSources.map((source) => (
                    <SourceTableRow
                      key={source.id}
                      source={source}
                      onToggle={() => toggleSource(source.id, source.active)}
                      onDelete={() => deleteSource(source.id)}
                      onRefresh={() => { fetchSources(); fetchLogs(); }}
                    />
                  ))}
                </ul>
              </div>
            </AdminCard>
          </div>
          )
        ) : tab === "health" ? (
          !sourcesLoaded || !logsLoaded ? (
            <AdminSkeleton />
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-mono font-semibold uppercase tracking-wider text-ast-text">Ingestion health</h2>
                <FetchAllButton onDone={() => { fetchSources(); fetchLogs(); }} />
              </div>
              <HealthDashboard sources={sources} logs={logs} onRefresh={() => { fetchSources(); fetchLogs(); }} />
            </div>
          )
        ) : tab === "entities" ? (
          <EntitiesDashboard />
        ) : tab === "tags" ? (
          <TagsPanel />
        ) : tab === "invites" ? (
          <InvitesDashboard />
        ) : (
          <PipelineDashboard onOpenEntities={() => setTab("entities")} />
        )}
      </main>
    </div>
  );
}

// ── Source Table Row ────────────────────────────────────────────────

// ── Fetch Now Button (shared) ──────────────────────────────────────

function FetchButton({ sourceId, onDone }: { sourceId: string; onDone: () => void }) {
  const [fetching, setFetching] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  async function handleFetch(e: React.MouseEvent) {
    e.stopPropagation(); // Don't trigger row expand
    setFetching(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/trigger-ingest-source", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ source_id: sourceId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setResult({
        ok: data.ok,
        msg: data.ok
          ? `${data.result.inserted} new / ${data.result.fetched} fetched`
          : data.result.errors?.[0] || "Error",
      });
      onDone();
    } catch (err: any) {
      setResult({ ok: false, msg: err.message || "Failed" });
    } finally {
      setFetching(false);
      setTimeout(() => setResult(null), 4000);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={handleFetch}
        disabled={fetching}
        aria-busy={fetching}
        className={BTN_SECONDARY}
      >
        {fetching ? "Fetching…" : "Fetch"}
      </button>
      <span role="status" className={`text-[11px] ${result?.ok ? "text-ast-mint" : "text-ast-pink"}`}>
        {result?.msg}
      </span>
    </div>
  );
}

// ── Source Table Row ────────────────────────────────────────────────

function SourceTableRow({
  source,
  onToggle,
  onDelete,
  onRefresh,
}: {
  source: SourceRow;
  onToggle: () => void;
  onDelete: () => void;
  onRefresh: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const byHand = isHandSource(source.feed_url);

  return (
    <li className={`px-5 py-3 grid grid-cols-[0.5rem_minmax(0,1fr)] ${SOURCE_GRID} gap-x-3 gap-y-2 items-center hover:bg-ast-bg/40 transition-colors`}>
      <span
        className={`w-2 h-2 rounded-full ${byHand ? "bg-ast-border" : healthDot(source.last_fetched_at)}`}
        title={byHand ? "No feed: stories are added by link" : healthTooltip(source.last_fetched_at)}
      />

      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`truncate text-sm ${source.active ? "text-ast-text" : "text-ast-muted"}`}>{source.name}</span>
          <span className="sm:hidden">
            <OnOffBadge active={source.active} />
          </span>
        </div>
        <div className="truncate text-[11px] text-ast-muted">{byHand ? "Stories added by link" : source.feed_url}</div>
        <p className="sm:hidden mt-1 text-[11px] text-ast-muted tabular-nums">
          {source.source_type} · {source.article_count.toLocaleString()} articles
          {!byHand && (
            <> · fetched <span className={healthColor(source.last_fetched_at)}>{timeAgo(source.last_fetched_at)}</span></>
          )}
        </p>
      </div>

      <span className="hidden sm:block truncate text-[11px] text-ast-muted">{source.source_type}</span>
      <span className="hidden sm:block text-right text-xs text-ast-text tabular-nums">{source.article_count.toLocaleString()}</span>
      <span className={`hidden sm:block text-right text-xs ${byHand ? "text-ast-muted" : healthColor(source.last_fetched_at)}`}>
        {byHand ? "—" : timeAgo(source.last_fetched_at)}
      </span>
      <span className="hidden sm:block text-right text-[11px] text-ast-muted">
        {source.latest_article_at ? timeAgo(source.latest_article_at) : "—"}
      </span>
      <span className="hidden sm:flex justify-center">
        <OnOffBadge active={source.active} />
      </span>

      <div className="col-start-2 sm:col-start-auto flex flex-wrap items-center gap-1.5 sm:justify-end">
        {!byHand && <FetchButton sourceId={source.id} onDone={onRefresh} />}
        <button type="button" onClick={onToggle} className={BTN_SECONDARY}>
          {source.active ? "Disable" : "Enable"}
        </button>
        {confirming ? (
          <span className="flex items-center gap-1.5">
            <span className="text-[11px] text-ast-muted">Delete?</span>
            <button
              type="button"
              onClick={() => { onDelete(); setConfirming(false); }}
              className={BTN_DANGER}
            >
              Yes
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={BTN_SECONDARY}>
              No
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete ${source.name}`}
            className={BTN_DANGER}
          >
            Delete
          </button>
        )}
      </div>
    </li>
  );
}

function OnOffBadge({ active }: { active: boolean }) {
  return active ? (
    <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-mint/40 text-ast-mint">On</span>
  ) : (
    <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-ast-border text-ast-muted">Off</span>
  );
}

/** Column template for the Sources table at sm and up. */
const SOURCE_GRID =
  "sm:grid-cols-[0.5rem_minmax(0,1fr)_5rem_4.5rem_5.5rem_6.5rem_3rem_15.5rem]";
