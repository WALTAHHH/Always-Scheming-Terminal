"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { TourEnd, TourStep } from "@/lib/tour";

const CARD_WIDTH = 340;
const GAP = 16;
/** Room left around a highlighted part, so its edge is not cut. */
const PAD = 4;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The on-screen boxes of the parts a step highlights. Hidden parts are left out. */
function measure(targets: readonly string[]): Box[] {
  return targets.flatMap((name) => {
    const r = document.querySelector(`[data-tour="${name}"]`)?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return [];
    return [{ left: r.left, top: r.top, width: r.width, height: r.height }];
  });
}

/**
 * Where the card goes: under the highlighted parts, else beside them, else at
 * the bottom of the screen on top of them (phones, narrow windows).
 */
export function placeCard(
  boxes: Box[],
  card: { width: number; height: number },
  view: { width: number; height: number }
): { left: number; top: number } {
  const clampX = (x: number) => Math.max(GAP, Math.min(x, view.width - card.width - GAP));
  const middle = { left: clampX((view.width - card.width) / 2), top: Math.max(GAP, (view.height - card.height) / 2) };
  if (boxes.length === 0) return middle;
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  const bottom = Math.max(...boxes.map((b) => b.top + b.height));
  const last = boxes[boxes.length - 1];
  if (view.height - bottom >= card.height + 2 * GAP) {
    return { left: clampX(last.left + last.width / 2 - card.width / 2), top: bottom + GAP };
  }
  if (view.width - right >= card.width + 2 * GAP) return { left: right + GAP, top: middle.top };
  if (left >= card.width + 2 * GAP) return { left: left - card.width - GAP, top: middle.top };
  return { left: middle.left, top: Math.max(GAP, view.height - card.height - GAP) };
}

/**
 * The first-visit tour (decision 066): the page goes grey except for the part
 * a step is about, and a card explains it. Nothing behind it can be clicked,
 * and page shortcuts are off, until it is finished or skipped.
 */
export function GuidedTour({
  steps,
  index,
  onStep,
  onEnd,
}: {
  steps: readonly TourStep[];
  index: number;
  onStep: (index: number) => void;
  onEnd: (how: TourEnd) => void;
}) {
  const step = steps[index];
  const last = index === steps.length - 1;
  const id = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  // Follow the parts while the page loads, resizes or changes tab.
  const update = useCallback(() => {
    const next = measure(step.targets);
    const card = cardRef.current;
    const at = placeCard(
      next,
      { width: card?.offsetWidth ?? CARD_WIDTH, height: card?.offsetHeight ?? 0 },
      { width: window.innerWidth, height: window.innerHeight }
    );
    setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setPlace((prev) => (prev && prev.left === at.left && prev.top === at.top ? prev : at));
  }, [step]);
  useLayoutEffect(() => {
    update();
    const timer = setInterval(update, 150);
    window.addEventListener("resize", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", update);
    };
  }, [update]);

  // Give the keyboard back to where it was when the tour closes.
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  useEffect(() => {
    nextRef.current?.focus();
  }, [index]);

  useEffect(() => {
    // Runs before the page's own shortcuts and keeps every key from them.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") onEnd("skipped");
      else if (e.key === "ArrowRight" && !last) onStep(index + 1);
      else if (e.key === "ArrowLeft" && index > 0) onStep(index - 1);
      else if (e.key === "Tab") {
        const buttons = Array.from(cardRef.current?.querySelectorAll("button") ?? []);
        if (buttons.length === 0) return;
        e.preventDefault();
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const to = at === -1 ? 0 : (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
        buttons[to].focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, last, onStep, onEnd]);

  const quiet = "py-1.5 text-xs text-ast-muted hover:text-ast-text transition-colors";
  return createPortal(
    <div className="fixed inset-0 z-[10000] font-mono" data-testid="guided-tour">
      <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
          <mask id={`${id}-holes`}>
            <rect width="100%" height="100%" fill="white" />
            {boxes.map((b, i) => (
              <rect key={i} x={b.left - PAD} y={b.top - PAD} width={b.width + 2 * PAD} height={b.height + 2 * PAD} rx={6} fill="black" />
            ))}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="black" fillOpacity={0.72} mask={`url(#${id}-holes)`} />
      </svg>
      {boxes.map((b, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-md border border-ast-accent"
          style={{ left: b.left - PAD, top: b.top - PAD, width: b.width + 2 * PAD, height: b.height + 2 * PAD }}
        />
      ))}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        className="absolute rounded-lg border border-ast-accent/60 bg-ast-surface p-4 shadow-2xl"
        style={{
          width: `min(${CARD_WIDTH}px, calc(100vw - ${2 * GAP}px))`,
          left: place?.left ?? 0,
          top: place?.top ?? 0,
          visibility: place ? undefined : "hidden",
        }}
      >
        <div className="flex items-center justify-between text-[11px] text-ast-muted">
          <span>
            {index + 1} of {steps.length}
          </span>
          {!last && (
            <button type="button" onClick={() => onEnd("skipped")} className={quiet}>
              Skip tour
            </button>
          )}
        </div>
        <div aria-live="polite">
          <h2 id={`${id}-title`} className="mt-1 text-sm font-semibold text-ast-text">
            {step.title}
          </h2>
          <p id={`${id}-text`} className="mt-1.5 text-xs leading-relaxed text-ast-muted">
            {step.text}
          </p>
        </div>
        <div className="mt-3 flex items-center justify-end gap-4">
          {index > 0 && (
            <button type="button" onClick={() => onStep(index - 1)} className={`${quiet} mr-auto`}>
              Back
            </button>
          )}
          {last && (
            <button
              type="button"
              onClick={() => onEnd("markets")}
              className="py-1.5 text-xs text-ast-accent hover:underline"
            >
              Open Markets →
            </button>
          )}
          <button
            ref={nextRef}
            type="button"
            onClick={() => (last ? onEnd("finished") : onStep(index + 1))}
            className="rounded bg-ast-accent px-3 py-1.5 text-xs font-semibold text-ast-bg hover:bg-ast-accent/90 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ast-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-ast-surface"
          >
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
