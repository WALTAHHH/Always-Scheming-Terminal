"use client";

import { useState, useEffect } from "react";
import type { ReactNode } from "react";
import type { FeedItem } from "@/lib/database.types";
import { TimeAgo } from "./TimeAgo";
import Image from "next/image";
import { CompanyTag } from "./CompanyTag";

function truncate(text: string | null, maxLen: number): string {
  if (!text) return "";
  const clean = text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen).trimEnd() + "…";
}

function cleanContent(text: string | null): string {
  if (!text) return "";
  return text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

const TAG_DIMENSION_COLORS: Record<string, string> = {
  company: "border-l-ast-gold text-ast-gold",
  platform: "border-l-ast-accent text-ast-accent",
  theme: "border-l-ast-pink text-ast-pink",
  category: "border-l-ast-mint text-ast-mint",
};

/** Companies first: they are what an investor scans a row for. */
const TAG_DIMENSION_ORDER = ["company", "category", "platform", "theme"];

/** Flattens a row's tags into chips, companies first, then category, platform, theme. */
export function orderedTagChips(
  tags: Record<string, string[]> | null
): { dimension: string; value: string }[] {
  if (!tags) return [];
  const rank = (dim: string) => {
    const i = TAG_DIMENSION_ORDER.indexOf(dim);
    return i === -1 ? TAG_DIMENSION_ORDER.length : i;
  };
  const dims = Object.keys(tags).sort((a, b) => rank(a) - rank(b));
  const allTags: { dimension: string; value: string }[] = [];
  for (const dim of dims) {
    const values = tags[dim];
    if (Array.isArray(values)) {
      for (const v of values) {
        allTags.push({ dimension: dim, value: v });
      }
    }
  }
  return allTags;
}

function TagChips({ tags }: { tags: Record<string, string[]> | null }) {
  const [expanded, setExpanded] = useState(false);

  if (!tags) return null;

  const allTags = orderedTagChips(tags);

  if (allTags.length === 0) return null;

  const MAX_TAGS = 3;
  const visible = expanded ? allTags : allTags.slice(0, MAX_TAGS);
  const overflow = allTags.length - MAX_TAGS;

  return (
    <div className="flex gap-1 mt-1.5 flex-wrap overflow-hidden">
      {visible.map((tag, i) => {
        if (tag.dimension === "company") {
          return (
            <CompanyTag 
              key={`${tag.dimension}-${tag.value}-${i}`} 
              name={tag.value}
              className="border-l-2 border-l-ast-gold"
            />
          );
        }
        const colors = TAG_DIMENSION_COLORS[tag.dimension] || "border-l-ast-muted text-ast-muted";
        return (
          <span
            key={`${tag.dimension}-${tag.value}-${i}`}
            className={`px-1.5 py-0.5 text-[10px] bg-ast-tag border-l-2 rounded-sm whitespace-nowrap flex-shrink-0 ${colors}`}
          >
            {tag.value}
          </span>
        );
      })}
      {!expanded && overflow > 0 && (
        <button
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setExpanded(true); }}
          className="px-1.5 py-0.5 text-[10px] text-ast-muted hover:text-ast-text transition-colors whitespace-nowrap flex-shrink-0"
        >
          +{overflow}
        </button>
      )}
      {expanded && overflow > 0 && (
        <button
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setExpanded(false); }}
          className="px-1.5 py-0.5 text-[10px] text-ast-muted hover:text-ast-text transition-colors whitespace-nowrap flex-shrink-0"
        >
          ↑
        </button>
      )}
    </div>
  );
}

const SOURCE_COLORS: Record<string, string> = {
  newsletter: "border-l-ast-mint",
  news: "border-l-ast-accent",
  analysis: "border-l-ast-pink",
  podcast: "border-l-ast-gold",
};

// ── Favicon ────────────────────────────────────────────────────────

function getFaviconUrl(siteUrl: string | undefined): string | null {
  if (!siteUrl) return null;
  try {
    const domain = new URL(siteUrl).hostname;
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
  } catch {
    return null;
  }
}

// ── Article freshness ──────────────────────────────────────────────

const FRESH_HOURS = 4;
const FADE_DAYS = 3;

function getArticleAge(publishedAt: string | null): "fresh" | "normal" | "old" {
  if (!publishedAt) return "normal";
  const hoursAgo = (Date.now() - new Date(publishedAt).getTime()) / 3600000;
  if (hoursAgo < FRESH_HOURS) return "fresh";
  if (hoursAgo > FADE_DAYS * 24) return "old";
  return "normal";
}

interface FeedRowProps {
  isRelated?: boolean;
  item: FeedItem;
  /**
   * Optional badge (e.g. a cluster's importance tier) rendered in the row's
   * right gutter, stacked above the external-link icon so the two never
   * overlap. Passed as a slot so ClusterRow owns the badge content/styling.
   */
  importanceBadge?: ReactNode;
}

export function FeedRow({ item, isRelated = false, importanceBadge }: FeedRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [age, setAge] = useState<"fresh" | "normal" | "old">("normal");
  
  const sourceType = item.sources?.source_type || "news";
  const borderColor = SOURCE_COLORS[sourceType] || "border-l-ast-accent";
  const fullContent = cleanContent(item.body);
  const hasMoreContent = fullContent.length > 180;
  const faviconUrl = getFaviconUrl(item.sources?.url);

  // 10–12px meta text sits on the row's mint tint (bg-ast-mint/5) whenever the
  // row is hovered, and permanently when expanded. Opaque text-ast-muted only
  // reaches 4.33:1 against that tint in the light theme (WCAG AA needs 4.5:1),
  // so step the meta one notch darker while the tint is active.
  const metaColor = expanded
    ? "text-ast-text/80"
    : "text-ast-muted group-hover:text-ast-text/80";

  // Calculate age client-side only to avoid hydration mismatch
  useEffect(() => {
    setAge(getArticleAge(item.published_at));
  }, [item.published_at]);

  return (
    <div className={`${isRelated ? "" : `border-l-2 ${borderColor}`} ${age === "old" ? "opacity-50" : ""}`}>
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        data-feed-item
        data-story="feed"
        className={`block py-3 px-3 transition-colors group ${expanded ? 'bg-ast-mint/5 border-l-2 border-ast-accent' : 'hover:bg-ast-mint/5'}`}
      >
        <div className="flex items-start gap-2 sm:gap-3">
          {/* Timestamp — desktop only (separate column) */}
          <div className="hidden sm:block flex-shrink-0 w-[40px] pt-0.5 text-right">
            <TimeAgo date={item.published_at} className={`${metaColor} text-xs`} />
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 mb-0.5 flex-wrap">
              {faviconUrl && (
                <Image
                  src={faviconUrl}
                  alt=""
                  width={14}
                  height={14}
                  className="rounded-sm flex-shrink-0"
                  unoptimized
                />
              )}
              <span className="text-ast-accent text-xs font-medium">
                {item.sources?.name || "Unknown"}
              </span>
              {/* Timestamp — mobile only (inline) */}
              <span className="sm:hidden">
                <TimeAgo date={item.published_at} className={`${metaColor} text-[10px]`} />
              </span>
              {item.author && (
                <span className={`${metaColor} text-xs hidden sm:inline`}>
                  · {item.author}
                </span>
              )}
              {age === "fresh" && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-ast-mint/10 border border-ast-mint/30 text-ast-mint font-semibold tracking-wider">
                  FRESH
                </span>
              )}
            </div>
            <h3 className="text-ast-text text-sm font-medium leading-snug group-hover:text-ast-accent transition-colors">
              {item.title}
            </h3>
            {item.body && !expanded && (
              <p className={`${metaColor} text-xs mt-1 leading-relaxed hidden sm:block`}>
                {truncate(item.body, 180)}
              </p>
            )}
            <TagChips tags={item.tags as Record<string, string[]> | null} />
          </div>

          {/* Right gutter — an optional importance badge stacked above the
              external-link indicator (flex-col items-end) so the two share a
              column and never overlap. */}
          <div className="flex-shrink-0 flex flex-col items-end gap-1 pt-1">
            {importanceBadge}
            <div
              className="text-ast-muted/40 group-hover:text-ast-accent transition-colors"
              aria-hidden="true"
              title="Opens in a new tab"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </div>
          </div>
        </div>
      </a>

      {/* Inline expand toggle */}
      {hasMoreContent && (
        <div className="px-3 pb-2 sm:ml-[52px]">
          <button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            className="text-[10px] text-ast-muted hover:text-ast-accent transition-all duration-150"
          >
            {expanded ? "▾ Collapse" : "▸ Preview"}
          </button>
        </div>
      )}

      {/* Expanded content */}
      {expanded && fullContent && (
        <div className="px-3 pb-3 sm:ml-[52px]">
          <div className="text-xs text-ast-text/80 leading-relaxed bg-ast-surface/30 rounded px-3 py-2 border border-ast-border/30">
            {fullContent}
          </div>
        </div>
      )}
    </div>
  );
}
