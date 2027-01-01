/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';

// LiveFeed → SignalPanel → Feed uses the App Router hooks; renderToString has no
// router mounted, so stub next/navigation for this node-environment test.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

import {
  LiveFeed,
  parseLayout,
  layoutToPanels,
  migrateLegacyLayout,
  parseViewParam,
  parseFilterParam,
  resolveInitialLayout,
  LAYOUT_STORAGE_KEY,
  DEFAULT_LAYOUT,
} from './LiveFeed';

const componentSource = readFileSync(new URL('./LiveFeed.tsx', import.meta.url), 'utf8');

describe('LiveFeed desktop layout', () => {
  const mockProps = {
    initialItems: [],
    initialHasMore: false,
    sources: [],
  };

  it('has no Feed / Signals / Split tab bar', () => {
    const html = renderToString(<LiveFeed {...mockProps} />);
    expect(html).not.toContain('SPLIT');
    expect(html).not.toMatch(/aria-pressed="(true|false)" class="flex-1/);
  });

  it('offers Hide on both columns and Swap on signals in the default view', () => {
    const html = renderToString(<LiveFeed {...mockProps} />);
    expect(html).toContain('Hide signals (feed only)');
    expect(html).toContain('Hide feed (signals only)');
    expect(html).toContain('aria-label="Swap sides with the feed"');
    expect(html).not.toContain('aria-label="Show feed"');
    expect(html).not.toContain('aria-label="Show signals"');
  });

  it('should have dark mode background class bg-ast-bg', () => {
    const html = renderToString(<LiveFeed {...mockProps} />);
    expect(html).toContain('bg-ast-bg');
  });
});

describe('LiveFeed layout state model', () => {
  it('parseLayout accepts feed, signals and split; anything else, old signal included, is split', () => {
    expect(parseLayout('feed')).toBe('feed');
    expect(parseLayout('signals')).toBe('signals');
    expect(parseLayout('signal')).toBe('split');
    expect(parseLayout('split')).toBe('split');
    expect(parseLayout(null)).toBe('split');
    expect(parseLayout('')).toBe('split');
    expect(parseLayout('nonsense')).toBe('split');
    expect(DEFAULT_LAYOUT).toBe('split');
  });

  it('layoutToPanels maps each state to pane visibility', () => {
    expect(layoutToPanels('feed')).toEqual({ feed: true, signal: false });
    expect(layoutToPanels('split')).toEqual({ feed: true, signal: true });
    expect(layoutToPanels('signals')).toEqual({ feed: false, signal: true });
  });

  it('migrateLegacyLayout maps the legacy ast-panel-visibility blob', () => {
    expect(migrateLegacyLayout(JSON.stringify({ feed: true, signal: true }))).toBe('split');
    expect(migrateLegacyLayout(JSON.stringify({ feed: true, signal: false }))).toBe('feed');
    expect(migrateLegacyLayout(JSON.stringify({ feed: false, signal: true }))).toBe('split');
    expect(migrateLegacyLayout(JSON.stringify({ feed: false, signal: false }))).toBeNull();
    expect(migrateLegacyLayout(null)).toBeNull();
    expect(migrateLegacyLayout('not json')).toBeNull();
  });

  it('parses only allowlisted deep-link view/filter values', () => {
    expect(parseViewParam('signals')).toBe('split');
    expect(parseViewParam('signal')).toBe('split');
    expect(parseViewParam('feed')).toBe('feed');
    expect(parseViewParam('split')).toBe('split');
    expect(parseViewParam('nonsense')).toBeNull();
    expect(parseViewParam(null)).toBeNull();

    expect(parseFilterParam('watchlist')).toBe('watchlist');
    expect(parseFilterParam('deals')).toBe('deals');
    expect(parseFilterParam('analysis')).toBe('all');
    expect(parseFilterParam('news')).toBe('all');
    expect(parseFilterParam('all')).toBe('all');
    expect(parseFilterParam('javascript:alert(1)')).toBeNull();
    expect(parseFilterParam(null)).toBeNull();
  });
});

describe('LiveFeed default layout', () => {
  // Probe the key a first-time visitor would have: nothing stored yet.
  const freshUser = { requestedView: null, savedLayout: null, legacyPanels: null };

  it('defaults a first-time desktop visitor to the split view', () => {
    expect(resolveInitialLayout(freshUser)).toBe('split');
    expect(DEFAULT_LAYOUT).toBe('split');
    // Missing keys (undefined, not just null) behave the same.
    expect(resolveInitialLayout({})).toBe('split');
  });

  it('renders feed and signals side by side on that default', () => {
    const html = renderToString(
      <LiveFeed initialItems={[]} initialHasMore={false} sources={[]} />
    );
    // Both panes render at 50% and the draggable divider between them exists —
    // i.e. the split view, not a single full-width pane.
    const halves = html.match(/style="width:50%;order:\d"/g) ?? [];
    expect(halves).toHaveLength(2);
    expect(html).toContain('cursor-col-resize');
  });

  it('honours a saved preference instead of the default', () => {
    expect(resolveInitialLayout({ ...freshUser, savedLayout: 'feed' })).toBe('feed');
    expect(resolveInitialLayout({ ...freshUser, savedLayout: 'signals' })).toBe('signals');
    expect(resolveInitialLayout({ ...freshUser, savedLayout: 'signal' })).toBe('split');
    expect(resolveInitialLayout({ ...freshUser, savedLayout: 'split' })).toBe('split');
    // A corrupt/unknown saved value never traps the user off the default.
    expect(resolveInitialLayout({ ...freshUser, savedLayout: 'bogus' })).toBe('split');
    expect(resolveInitialLayout({ ...freshUser, savedLayout: '' })).toBe('split');
  });

  it('lets the digest deep link (/?view=signals) win over a saved preference', () => {
    expect(
      resolveInitialLayout({ requestedView: 'split', savedLayout: 'feed', legacyPanels: null })
    ).toBe('split');
    expect(
      resolveInitialLayout({ requestedView: 'feed', savedLayout: 'split', legacyPanels: null })
    ).toBe('feed');
    // An invalid ?view= is already null after parsing, so the saved choice holds.
    expect(
      resolveInitialLayout({ requestedView: parseViewParam('nope'), savedLayout: 'feed' })
    ).toBe('feed');
  });

  it('migrates the legacy panel blob only when no ast.layout choice exists', () => {
    const legacy = JSON.stringify({ feed: true, signal: false });
    expect(resolveInitialLayout({ ...freshUser, legacyPanels: legacy })).toBe('feed');
    expect(resolveInitialLayout({ ...freshUser, legacyPanels: legacy, savedLayout: 'split' })).toBe(
      'split'
    );
    // Legacy blob with both panes hidden carries no intent → default split.
    expect(
      resolveInitialLayout({
        ...freshUser,
        legacyPanels: JSON.stringify({ feed: false, signal: false }),
      })
    ).toBe('split');
  });
});

describe('LiveFeed source assertions', () => {
  it('persists the layout choice under the ast.layout key', () => {
    expect(LAYOUT_STORAGE_KEY).toBe('ast.layout');
    expect(componentSource).toContain('LAYOUT_STORAGE_KEY');
    // Read after mount (inside an effect) so SSR/hydration stay consistent.
    expect(componentSource).toMatch(/localStorage\.getItem\(LAYOUT_STORAGE_KEY\)/);
  });

  it('does not reintroduce panel-toggle/resize keyboard shortcuts', () => {
    expect(componentSource).not.toMatch(/keydown/i);
    expect(componentSource).not.toMatch(/addEventListener\(\s*['"]key/);
  });
});

describe('LiveFeed new-item check', () => {
  it('runs only while the tab is on screen (decision 072)', () => {
    const source = readFileSync('src/components/LiveFeed.tsx', 'utf-8')
    expect(source).toContain('return everyWhileVisible(() => void checkForNew(), POLL_INTERVAL);')
    expect(source).not.toContain('setInterval(')
  })
})
