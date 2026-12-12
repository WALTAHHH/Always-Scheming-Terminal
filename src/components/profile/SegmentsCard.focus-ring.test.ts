import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';

/**
 * Ported from audit/profile/q3/findings/focus-ring.test.ts.
 *
 * QA bug report: keyboard focus on the /profile "Save preferences" button
 * (bg-ast-accent) showed no visible focus indicator — the only control in the
 * Profile redesign with no `focus-visible:ring-*` classes, so it was out of
 * parity with every other control on the page.
 *
 * The repo deliberately avoids jsdom/RTL for component tests (see
 * WatchlistUi.test.ts), so this asserts the shipped source carries the ring
 * utilities on that button rather than rendering it.
 */

const source = readFileSync(path.resolve(__dirname, 'SegmentsCard.tsx'), 'utf-8');

/** The exact `<button ... className="...">` block that renders the save trigger. */
function saveButtonTag(): string {
  // Match the opening tag that owns the onClick={onSave} handler.
  const match = source.match(/<button\b[^>]*onClick=\{onSave\}[\s\S]*?>/);
  if (!match) throw new Error('Save preferences <button> not found in SegmentsCard.tsx');
  return match[0];
}

function classNames(tag: string): string[] {
  const match = tag.match(/className="([^"]*)"/);
  if (!match) throw new Error('Save preferences button has no literal className');
  return match[1].split(/\s+/).filter(Boolean);
}

describe('Focus ring accessibility — Save preferences button', () => {
  it('is the bg-ast-accent button labelled "Save preferences"', () => {
    expect(saveButtonTag()).toContain('onClick={onSave}');
    expect(classNames(saveButtonTag())).toContain('bg-ast-accent');
    expect(source).toContain('Save preferences');
  });

  it('shows a visible keyboard focus ring (focus-visible parity)', () => {
    const classes = classNames(saveButtonTag());
    expect(classes).toContain('focus-visible:ring-2');
    expect(classes).toContain('focus-visible:ring-ast-accent/50');
  });

  it('suppresses the default outline only in favour of that ring', () => {
    const classes = classNames(saveButtonTag());
    expect(classes).toContain('focus-visible:outline-none');
  });

  it('offsets the ring off the accent fill so it stays visible against it', () => {
    const classes = classNames(saveButtonTag());
    expect(classes).toContain('focus-visible:ring-offset-2');
    expect(classes).toContain('focus-visible:ring-offset-ast-bg');
  });
});