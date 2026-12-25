"use client";

import Link from "next/link";
import { Suspense, use, useEffect, useState } from "react";
import { openCompanyDrawer } from "@/components/CompanyDrawer";
import { SIGNAL_CHIP_BASE, getSignalChip } from "@/lib/chip-styles";
import type { SegmentEvent, WatchChange, WatchedCompany, WatchReport, WatchStory } from "@/lib/company-watch";
import { MissedStory } from "./MissedStory";
import { TestEmail } from "./TestEmail";

const FOCUS = "rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent";
const LINK = `text-ast-accent hover:underline ${FOCUS}`;
const CARD = "rounded-lg border border-ast-border bg-ast-surface/50";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const companies = (n: number) => count(n, "company", "companies");

function chip(kind: string) {
  if (kind === "shutdown") return { label: "SHUT DOWN", className: `${SIGNAL_CHIP_BASE} bg-ast-pink/20 text-ast-text` };
  return getSignalChip(kind === "comparison" ? "earnings" : kind);
}

/** The reader's own clock, so it is only filled in once the browser has the page. */
function LocalTime({ iso }: { iso: string }) {
  const [text, setText] = useState(day(iso));
  useEffect(() => {
    setText(new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
  }, [iso]);
  return <time dateTime={iso}>{text}</time>;
}

function Name({ company }: { company: { name: string } }) {
  return (
    <button type="button" onClick={() => openCompanyDrawer(company.name)} className={`text-left font-semibold ${LINK}`}>
      {company.name}
    </button>
  );
}

function StoryLink({ url, children, className }: { url: string; children: React.ReactNode; className: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" data-story="watch" className={`${className} ${FOCUS}`}>
      {children}
    </a>
  );
}

function Change({ change, company }: { change: WatchChange; company: WatchedCompany }) {
  const { label, className } = chip(change.kind);
  return (
    <li className="border-t border-ast-border px-4 py-3">
      {change.url ? (
        <StoryLink url={change.url} className="text-[15px] font-semibold leading-snug text-ast-text hover:text-ast-accent">{change.title}</StoryLink>
      ) : (
        <button
          type="button"
          onClick={() => openCompanyDrawer(company.name)}
          className={`text-left text-[15px] font-semibold leading-snug text-ast-text hover:text-ast-accent ${FOCUS}`}
        >
          {change.title}
        </button>
      )}
      {change.why && <p className="mt-1 text-[13px] leading-relaxed text-ast-muted">{change.why}</p>}
      {change.via && <p className="mt-1 text-[13px] text-ast-muted">Counted here because {company.name} owns {change.via}.</p>}
      <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ast-muted">
        <span className={className}>{label}</span>
        {change.source && <span>{change.source}</span>}
        {change.reports > 1 && <span>{change.reports} reports</span>}
        {change.date && <span>{day(change.date)}</span>}
      </p>
    </li>
  );
}

function Stories({ stories }: { stories: WatchStory[] }) {
  return (
    <ul className="space-y-2.5 px-4 pb-4 pt-1 text-[13px]">
      {stories.map((s) => (
        <li key={s.id}>
          <StoryLink url={s.url} className="leading-snug text-ast-text hover:text-ast-accent">{s.title}</StoryLink>
          <span className="block text-xs text-ast-muted">{[s.source, s.published_at && day(s.published_at)].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
    </ul>
  );
}

const SUMMARY = `cursor-pointer px-4 py-2.5 text-xs text-ast-muted hover:text-ast-accent ${FOCUS}`;

function ChangedCard({ company }: { company: WatchedCompany }) {
  return (
    <section aria-label={company.name} className={CARD}>
      <div className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-3">
        <h3 className="text-base"><Name company={company} /></h3>
        {company.ticker && <span className="text-xs text-ast-muted">{company.ticker}</span>}
      </div>
      <ul>{company.changes.map((c) => <Change key={c.id} change={c} company={company} />)}</ul>
      {company.stories.length > 0 && (
        <details className="border-t border-ast-border">
          <summary className={SUMMARY}>{count(company.stories.length, "other story", "other stories")}</summary>
          <Stories stories={company.stories} />
        </details>
      )}
    </section>
  );
}

function QuietRow({ company }: { company: WatchedCompany }) {
  const n = company.stories.length;
  return (
    <li className="border-t border-ast-border first:border-t-0">
      <div className="px-4 pt-3 text-sm"><Name company={company} /></div>
      {n > 0 ? (
        <details>
          <summary className={SUMMARY}>{count(n, "story", "stories")}</summary>
          <Stories stories={company.stories} />
        </details>
      ) : (
        <p className="px-4 pb-3 pt-1.5 text-xs text-ast-muted">No stories</p>
      )}
    </li>
  );
}

const SEGMENT_EVENTS_SHOWN = 10;

function SegmentRow({ event: { change, companies, segment } }: { event: SegmentEvent }) {
  const { label, className } = chip(change.kind);
  return (
    <li className="border-t border-ast-border px-4 py-3 first:border-t-0">
      <p className="mb-1 flex flex-wrap gap-x-2.5 text-[13px]">
        {companies.map((name) => <Name key={name} company={{ name }} />)}
        <span className="text-ast-muted">{segment}</span>
      </p>
      <StoryLink url={change.url ?? ""} className="text-sm leading-snug text-ast-text hover:text-ast-accent">{change.title}</StoryLink>
      <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ast-muted">
        <span className={className}>{label}</span>
        {change.source && <span>{change.source}</span>}
        {change.reports > 1 && <span>{change.reports} reports</span>}
        {change.date && <span>{day(change.date)}</span>}
      </p>
    </li>
  );
}

function Segments({ events }: { events: SegmentEvent[] }) {
  const more = events.slice(SEGMENT_EVENTS_SHOWN);
  return (
    <section aria-labelledby="segments" className="mt-7">
      <h2 id="segments" className="text-[13px] font-semibold text-ast-accent">In segments you follow</h2>
      <p className="mb-2.5 mt-1 text-xs text-ast-muted">High-scoring news about companies you don’t follow yourself. The bell may alert you to these too.</p>
      <div className={CARD}>
        <ul>{events.slice(0, SEGMENT_EVENTS_SHOWN).map((e) => <SegmentRow key={e.change.id} event={e} />)}</ul>
        {more.length > 0 && (
          <details className="border-t border-ast-border">
            <summary className={SUMMARY}>{more.length} more</summary>
            <ul className="border-t border-ast-border">{more.map((e) => <SegmentRow key={e.change.id} event={e} />)}</ul>
          </details>
        )}
      </div>
    </section>
  );
}

export type WatchDays = 7 | 30;
type Loading = Promise<WatchReport | null>;
const PERIODS: readonly WatchDays[] = [7, 30];

/** Both periods arrive with the page, so switching needs no trip to the server. */
export function WatchView({ reports, initialDays }: { reports: Record<WatchDays, Loading>; initialDays: WatchDays }) {
  const [days, setDays] = useState(initialDays);
  const choose = (d: WatchDays) => {
    setDays(d);
    window.history.replaceState(null, "", d === 7 ? "/watch" : `/watch?days=${d}`);
  };
  return (
    <div className="mx-auto max-w-3xl px-4 pb-24 pt-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <Suspense key={days} fallback={<LoadingHeading days={days} />}>
          <Heading loading={reports[days]} />
        </Suspense>
        <div role="group" aria-label="Period" className="flex flex-none self-start overflow-hidden rounded border border-ast-border text-xs">
          {PERIODS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => choose(d)}
              aria-pressed={days === d}
              className={`px-3 py-2 ${FOCUS} ${days === d ? "bg-ast-accent/15 text-ast-accent" : "text-ast-muted hover:text-ast-text"}`}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>
      <Suspense key={`body-${days}`} fallback={<LoadingBody />}>
        <Body loading={reports[days]} />
      </Suspense>
    </div>
  );
}

function LoadingHeading({ days }: { days: WatchDays }) {
  return (
    <div role="status">
      <h1 className="text-xl font-semibold tracking-tight text-ast-text sm:text-2xl">Checking your companies</h1>
      <p className="mt-1.5 text-[13px] text-ast-muted">Reading the last {days} days of news.</p>
    </div>
  );
}

function LoadingBody() {
  return (
    <div aria-hidden className="mt-7 space-y-3">
      {[0, 1, 2].map((i) => <div key={i} className={`h-28 motion-safe:animate-pulse ${CARD}`} />)}
    </div>
  );
}

function headline({ changed, quiet, stale }: WatchReport): string {
  const total = changed.length + quiet.length;
  if (!total) return "You don’t follow any companies yet";
  if (changed.length) return `${changed.length} of your ${companies(total)} changed`;
  return stale ? "Your companies have not been checked" : `Nothing material for your ${companies(total)}`;
}

function Heading({ loading }: { loading: Loading }) {
  const report = use(loading);
  if (!report) {
    return (
      <div>
        <h1 className="text-xl font-semibold text-ast-text">Company watch could not load</h1>
        <p className="mt-2 text-sm text-ast-muted">This says nothing about your companies. Reload the page to try again.</p>
      </div>
    );
  }
  const { sources, lastChecked } = report;
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight text-ast-text sm:text-2xl">{headline(report)}</h1>
      <p className="mt-1.5 text-[13px] text-ast-muted">
        {day(report.since)} to {day(report.until)}. Last checked: {lastChecked ? <LocalTime iso={lastChecked} /> : "never"}.
        {sources.failing > 0 && ` ${sources.failing} of ${sources.total} news sources could not be read last time.`}
      </p>
    </div>
  );
}

function Body({ loading }: { loading: Loading }) {
  const report = use(loading);
  if (!report) return null;
  const { changed, quiet, segments, stale, lastChecked } = report;
  return (
    <>
      {stale && (
        <p role="alert" className="mt-5 rounded border border-ast-gold/50 bg-ast-gold/10 px-4 py-3 text-[13px] text-ast-text">
          AST has not collected news since {lastChecked ? <LocalTime iso={lastChecked} /> : "it started"}, so a company without changes may still have some.
        </p>
      )}

      {changed.length > 0 && (
        <section aria-labelledby="changed" className="mt-7">
          <h2 id="changed" className="mb-2.5 text-[13px] font-semibold text-ast-accent">Changed</h2>
          <div className="space-y-3">{changed.map((c) => <ChangedCard key={c.id} company={c} />)}</div>
        </section>
      )}

      {quiet.length > 0 && (
        <section aria-labelledby="quiet" className="mt-7">
          <h2 id="quiet" className="mb-2.5 text-[13px] font-semibold text-ast-accent">{stale ? "Not checked" : "Nothing material"}</h2>
          <ul className={CARD}>{quiet.map((c) => <QuietRow key={c.id} company={c} />)}</ul>
        </section>
      )}

      {changed.length + quiet.length === 0 && (
        <p className="mt-4 text-sm text-ast-muted">
          Follow companies in <Link href="/companies" className={LINK}>Markets</Link> and they show here.
        </p>
      )}

      {segments.length > 0 && <Segments events={segments} />}

      {changed.length + quiet.length + segments.length > 0 && (
        <div className="mt-8 flex flex-col items-start gap-2 border-t border-ast-border pt-4 [&>form]:w-full"><MissedStory /><TestEmail /></div>
      )}
    </>
  );
}
