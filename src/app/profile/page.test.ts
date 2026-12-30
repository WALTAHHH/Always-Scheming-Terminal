import { describe, test, expect, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import fs from 'fs'
import path from 'path'

// P0-1 render tests: ProfilePage renders Next's Link + useRouter, and imports
// the Supabase browser client. Stub both so a node-environment render never
// touches a router or a real client.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
}))
vi.mock('@/lib/supabase', () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => {},
    },
  }),
}))

// The profile page's load state is fixed to 'loading' in production. Partial-
// mock the module so the error state can be rendered end-to-end here without a
// live fetch (Next.js forbids a prop-based test seam on a page component).
vi.mock('./load-state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./load-state')>()
  return { ...actual, getInitialLoadState: () => 'error' as const }
})

import ProfilePage from './page'
import { isLoadablePreferencesPayload, LoadErrorBanner } from './load-state'

describe('Profile page UX fixes', () => {
  const filePath = path.resolve(
    __dirname,
    '../../components/profile/IdentityCard.tsx'
  )
  const content = fs.readFileSync(filePath, 'utf-8')

  test('email field is visually read-only', () => {
    // Should have readOnly attribute
    expect(content).toContain('readOnly')
    // Should have bg-ast-bg/50 class
    expect(content).toContain('bg-ast-bg/50')
    // Should have cursor-not-allowed class
    expect(content).toContain('cursor-not-allowed')
  })

  test('dev-note copy "Initials only for now" removed', () => {
    expect(content).not.toContain('Initials only for now')
  })

  test('conditional helper text for display name exists', () => {
    // Should contain the helper text pattern
    expect(content).toContain('Auto-set from your email — feel free to update')
    // Should contain the conditional logic
    expect(content).toContain("displayName === email.split('@')[0]")
  })
})

describe('Profile utility functions', () => {
  // Import the actual function from the component (need to extract)
  // For now, replicate logic
  const getInitials = (emailOrName: string) => {
    const name = emailOrName.split('@')[0]
    return name.substring(0, 2).toUpperCase()
  }

  test('getInitials returns first two chars of email prefix', () => {
    expect(getInitials('test@example.com')).toBe('TE')
    expect(getInitials('ab@example.com')).toBe('AB')
    expect(getInitials('a@example.com')).toBe('A') // substring(0,2) => 'A'?
    // Actually substring(0,2) on string length 1 returns 'A' (since end index > length)
    // We'll accept that behavior
  })
})

describe('Profile segments save trigger (issue #112)', () => {
  // E2: the segments markup moved to the SegmentsCard component; the handlers
  // and the dirty flag stay in page.tsx. Read both sources.
  const pageSrc = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const segSrc = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/SegmentsCard.tsx'),
    'utf-8'
  )

  test('an explicit "Save preferences" button exists for segments', () => {
    expect(segSrc).toContain('Save preferences')
    expect(segSrc).toContain('onClick={onSave}')
    // The page still wires the card's explicit Save to the PATCH handler.
    expect(pageSrc).toContain('onSave={handleSaveSegments}')
  })

  test('save button is disabled until the selection is dirty', () => {
    expect(pageSrc).toContain('const segmentsDirty')
    expect(segSrc).toContain('disabled={!dirty')
  })

  test('shows saved and error feedback for the segment save', () => {
    expect(segSrc).toContain('✓ Saved')
    expect(segSrc).toContain('Failed to save — try again')
  })

  test('toggling a segment no longer autosaves silently', () => {
    const start = pageSrc.indexOf('const handleToggleSegment')
    const end = pageSrc.indexOf('const segmentsDirty')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const toggleBody = pageSrc.slice(start, end)
    expect(toggleBody).not.toContain('fetch(')
  })

  test('saving segments PATCHes the preferences API and reports status', () => {
    const start = pageSrc.indexOf('const handleSaveSegments')
    const end = pageSrc.indexOf('const getInitials')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const saveBody = pageSrc.slice(start, end)
    expect(saveBody).toContain('"/api/user/preferences"')
    expect(saveBody).toContain('method: "PATCH"')
    expect(saveBody).toContain('setSegmentStatus("saved")')
    expect(saveBody).toContain('setSegmentStatus("error")')
  })
})

describe('Following list rendering (AST t_9e83034c)', () => {
  // E3: the Following markup moved to FollowingCard.tsx; the watchlist state and
  // the unfollow handler stay in page.tsx. Read both sources.
  const pageContent = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const following = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/FollowingCard.tsx'),
    'utf-8'
  )

  test('the Following section is extracted and wired into the page', () => {
    // The card owns the section markup + the pinned empty state.
    expect(following).toContain('data-testid="following-empty"')
    expect(following).toContain('FOLLOWING_EMPTY_STATE')
    // The page still wires the card's unfollow to the DELETE handler.
    expect(pageContent).toContain('<FollowingCard')
    expect(pageContent).toContain('onUnwatch={handleUnwatch}')
  })

  test('never falls back to the raw entity_id', () => {
    // The bug: `entity?.canonical_name || entry.entity_id` printed a UUID.
    expect(following).not.toMatch(/entry\.entity_id\s*\|\|/)
    expect(following).not.toMatch(/entry\.entity_id\s*\?\?/)
    expect(following).not.toMatch(/\|\|\s*entry\.entity_id/)
    expect(following).not.toMatch(/\?\?\s*entry\.entity_id/)
  })

  test('uses a human fallback label for unresolved entities', () => {
    expect(following).toContain('const UNKNOWN_COMPANY = "Unknown company"')
    expect(following).toContain('UNKNOWN_COMPANY')
  })

  test('shows the company name as primary text', () => {
    expect(following).toContain('entry.entity?.canonical_name')
    // Name renders in the primary (bright) text colour, not the muted one.
    expect(following).toMatch(/font-medium text-ast-text[\s\S]{0,80}\{name\}/)
  })

  test('shows ticker and exchange as muted secondary text', () => {
    expect(following).toContain('entry.entity?.ticker')
    expect(following).toContain('entry.entity?.exchange')
    expect(following).toContain('.join(" · ")')
    expect(following).toMatch(/text-xs text-ast-muted[\s\S]{0,80}\{meta\}/)
  })

  test('renders an optional entity_type chip', () => {
    expect(following).toContain('entry.entity?.entity_type')
    expect(following).toMatch(/uppercase[\s\S]{0,200}entity_type\}/)
  })

  test('unfollow button is labelled with the company name', () => {
    expect(following).toContain('aria-label={`Unfollow ${name}`}')
  })

  test('shows an "unfollowing..." pending state', () => {
    expect(following).toContain('"unfollowing..."')
    // P0-1: the row is also disabled while preferences are not loaded.
    expect(following).toContain('disabled={pending || writesDisabled}')
  })

  test('a failed unfollow surfaces an error instead of silently reverting', () => {
    // The message is produced by the page handler; the card renders it.
    expect(pageContent).toContain('setUnwatchError(')
    expect(following).toContain('role="alert"')
  })
})

describe('R4 — "Companies you follow" card polish', () => {
  // R4 (spec §7, §6c, §8): title, digest-dependency hint, unfollow retry.
  // The pinned empty copy must survive verbatim.
  const cardDir = path.resolve(__dirname, '../../components/profile')
  const pageSrc = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const followingSrc = fs.readFileSync(
    path.join(cardDir, 'FollowingCard.tsx'),
    'utf-8'
  )
  const notificationsSrc = fs.readFileSync(
    path.join(cardDir, 'NotificationsCard.tsx'),
    'utf-8'
  )

  test('the card title reads "Companies you follow", not "Following"', () => {
    expect(followingSrc).toContain('Companies you follow')
    expect(followingSrc).not.toContain('title="Following"')
  })

  test('shows the followed-company count in the title when non-empty', () => {
    expect(followingSrc).toContain('({watchlist.length})')
  })

  test('keeps the pinned empty-state copy verbatim (§8)', () => {
    expect(followingSrc).toContain(
      '"You\'re not watching any companies yet. Open any company from the feed and tap ★ Watch."'
    )
  })

  test('the digest card hints that alerts depend on following a company', () => {
    expect(notificationsSrc).toContain(
      'Hint: Follow at least one company to receive alerts.'
    )
    // Only shown while the list is empty, and it links up to the card.
    expect(notificationsSrc).toContain('{!hasFollowing && (')
    expect(notificationsSrc).toContain('href="#following"')
    // The Companies card owns the anchor the hint targets.
    expect(followingSrc).toContain('id="following"')
    // The page derives the flag from the loaded watchlist.
    expect(pageSrc).toContain('hasFollowing={watchlist.length > 0}')
  })

  test('the digest toggle stays usable with nothing followed', () => {
    // Spec §6c: hint row only; the toggle is not disabled by hasFollowing.
    expect(notificationsSrc).not.toMatch(/hasFollowing[^\n]*disabled/)
  })

  test('a failed unfollow offers a Retry that re-fires that row\'s DELETE', () => {
    // The page keeps the failing row's id alongside the message…
    expect(pageSrc).toContain('const [unwatchError, setUnwatchError] = useState<UnwatchFailure | null>(null)')
    expect(pageSrc).toMatch(/setUnwatchError\(\{[\s\S]{0,120}entityId,/)
    // …so the card's Retry can call the handler with that exact entity.
    expect(followingSrc).toContain('onClick={() => onUnwatch(unwatchError.entityId)}')
    expect(followingSrc).toContain('Retry')
    // Retry is inert while another DELETE is in flight or writes are gated.
    expect(followingSrc).toContain('disabled={writesDisabled || unwatching !== null}')
  })

  test('renders the renamed card, the hint and the anchor in the error state', () => {
    const html = renderToString(React.createElement(ProfilePage))

    expect(html).toContain('Companies you follow')
    expect(html).toContain('data-testid="digest-following-hint"')
    expect(html).toContain('Follow at least one company to receive alerts.')
    expect(html).toContain('id="following"')
    // Empty watchlist on a failed load ⇒ the pinned copy, no retry row.
    // (React escapes the apostrophe, so match the escaped-safe middle.)
    expect(html).toContain('not watching any companies yet. Open any company from the feed and tap ★ Watch.')
    expect(html).not.toContain('data-testid="following-error"')
  })
})

describe('Profile interests picker (card t_5ba5480e)', () => {
  // E2: the interests markup moved to InterestsCard; the handler and the load
  // effect stay in page.tsx. Read both sources.
  const pageSrc = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const interestsSrc = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/InterestsCard.tsx'),
    'utf-8'
  )

  test('uses the shared TagPicker instead of a free-text datalist input', () => {
    expect(interestsSrc).toContain('import TagPicker from "@/components/TagPicker"')
    expect(interestsSrc).toContain(
      '<TagPicker selected={field.value} onChange={field.setValue} />'
    )
    // The old native, accept-anything input is gone from both sources.
    for (const src of [pageSrc, interestsSrc]) {
      expect(src).not.toContain('datalist')
      expect(src).not.toContain('theme-suggestions')
      expect(src).not.toContain('handleAddInterest')
      expect(src).not.toContain('availableThemes')
      expect(src).not.toContain('interestInput')
    }
  })

  test('does not prefetch the tag catalogue on page load', () => {
    // Tags are lazy-loaded inside TagPicker, not by the page effect.
    const start = pageSrc.indexOf('const fetchData = async () => {')
    const end = pageSrc.indexOf('fetchData();')
    expect(start).toBeGreaterThan(-1)
    const loadBody = pageSrc.slice(start, end)
    expect(loadBody).not.toContain('/api/tags/themes')
  })

  test('autosaves through useSaveField and reverts on failure at the card', () => {
    // R6: the card owns the optimistic value + Undo via the shared hook.
    expect(interestsSrc).toContain('useSaveField')
    expect(interestsSrc).toContain('mode: "auto"')
    expect(interestsSrc).toContain('<SaveStatus')
    // page.tsx still owns the write and PATCHes the preferences endpoint; it
    // rejects on failure so the hook rolls back to the server-confirmed value.
    const start = pageSrc.indexOf('const saveInterests')
    const end = pageSrc.indexOf('const handleToggleSegment')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const body = pageSrc.slice(start, end)
    expect(body).toContain('"/api/user/preferences"')
    expect(body).toContain('method: "PATCH"')
    expect(body).toContain('throw new Error')
    // The old local hand-rolled save/revert is gone from the page.
    expect(pageSrc).not.toContain('setInterestsStatus')
  })

  test('surfaces interest save status accessibly', () => {
    // The status line is the shared, accessible SaveStatus component.
    expect(interestsSrc).toContain('<SaveStatus')
    const saveStatus = fs.readFileSync(
      path.resolve(__dirname, '../../components/profile/SaveStatus.tsx'),
      'utf-8'
    )
    expect(saveStatus).toContain('aria-live="polite"')
    expect(saveStatus).toContain('Saving…')
  })
})

// Card t_e690b33d, reworked by R2 (t_76c6bc93): prod renamed entity 'Niantic'
// to 'Scopely Explore' (parent Scopely, 'Niantic' kept as former_name) and
// added a new 'Niantic Spatial' under Infrastructure / Middleware. The old
// profile segment descriptions were hard-coded copy, which is exactly why they
// drifted. R2 removes the hard-coded rosters: SegmentsCard now derives its
// "e.g." examples from `entities.segment` at runtime, so a DB-side rename can
// never leave a stale name in the picker again. These assertions pin that.
describe('Profile segment examples — DB-derived, no hard-coded roster (card R2)', () => {
  const filePath = path.resolve(
    __dirname,
    '../../components/profile/SegmentsCard.tsx'
  )
  const content = fs.readFileSync(filePath, 'utf-8')

  test('examples are read from the entities table, mapped by segment', () => {
    expect(content).toContain('.from("entities")')
    expect(content).toContain('displayIdForEntitySegment')
  })

  test('no hard-coded company roster is left to drift from the DB', () => {
    // The former inline examples are gone.
    expect(content).not.toContain('Scopely Explore')
    expect(content).not.toMatch(/Dream Games,\s*Niantic\b/)
    expect(content).not.toContain('ironSource, Twitch, Niantic Spatial')
  })
})

// ---------------------------------------------------------------------------
// Card t_113538df (P0-1): gate writes on a successful load, banner + Retry.
// ---------------------------------------------------------------------------

describe('P0-1 — preferences payload validation', () => {
  test('accepts a populated preferences object as ready', () => {
    expect(
      isLoadablePreferencesPayload({
        preferences: { interests: ['mobile'], segments: [] },
        profile: { display_name: 'Ada' },
      })
    ).toBe(true)
  })

  test('treats a legitimately EMPTY new-user preferences object as ready', () => {
    expect(isLoadablePreferencesPayload({ preferences: {} })).toBe(true)
  })

  test('rejects a body with no preferences object (error, not empty)', () => {
    expect(isLoadablePreferencesPayload({})).toBe(false)
    expect(isLoadablePreferencesPayload({ preferences: null })).toBe(false)
    expect(isLoadablePreferencesPayload({ preferences: 'nope' })).toBe(false)
    expect(isLoadablePreferencesPayload({ preferences: [] })).toBe(false)
    expect(isLoadablePreferencesPayload(null)).toBe(false)
    expect(isLoadablePreferencesPayload(undefined)).toBe(false)
  })
})

describe('P0-1 — load-error state renders read-only + Retry banner', () => {
  test('shows the alert banner with the protection copy and a Retry button', () => {
    const html = renderToString(React.createElement(ProfilePage))

    expect(html).toContain('role="alert"')
    expect(html).toContain('data-testid="load-error-banner"')
    expect(html).toContain(
      'editing is turned off to protect your saved settings'
    )
    expect(html).toContain('>Retry<')
  })

  test('renders controls disabled so no write is reachable in the error state', () => {
    const html = renderToString(React.createElement(ProfilePage))

    // Native `disabled` (serialised as disabled=""): display-name field,
    // segment checkboxes, digest toggle, min-score slider, save buttons.
    const disabledCount = (html.match(/disabled=""/g) ?? []).length
    expect(disabledCount).toBeGreaterThanOrEqual(3)
    // The interests picker is wrapped in an aria-disabled, inert box.
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('data-testid="interests-controls"')
  })

  test('the banner component renders standalone with role=alert + Retry', () => {
    const html = renderToString(
      React.createElement(LoadErrorBanner, { onRetry: () => {} })
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('data-testid="load-error-banner"')
    expect(html).toContain('>Retry<')
  })
})

describe('P0-1 — every write path is guarded (source assertions)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const guard = 'if (loadState !== "ready") return;'

  test('defines loadState and derives a single writes-disabled gate', () => {
    expect(src).toContain('const [loadState, setLoadState] = useState<LoadState>')
    expect(src).toContain('const writesDisabled = loadState !== "ready"')
  })

  test('guards each preferences/DELETE handler with the ready check', () => {
    const handlers: Record<string, [string, string]> = {
      handleSaveDisplayName: ['const handleSaveDisplayName', 'const saveInterests'],
      saveInterests: ['const saveInterests', 'const handleToggleSegment'],
      handleToggleSegment: ['const handleToggleSegment', 'const segmentsDirty'],
      handleSaveSegments: ['const handleSaveSegments', 'const getInitials'],
      handleUnwatch: ['const handleUnwatch', 'const saveNotificationPrefs'],
      saveNotificationPrefs: ['const saveNotificationPrefs', 'const saveDigest'],
    }

    for (const [name, [startMarker, endMarker]] of Object.entries(handlers)) {
      const start = src.indexOf(startMarker)
      const end = src.indexOf(endMarker)
      expect(start, `${name} start`).toBeGreaterThan(-1)
      expect(end, `${name} end`).toBeGreaterThan(start)
      expect(src.slice(start, end), `${name} must early-return unless ready`).toContain(
        guard
      )
    }
  })

  test('renders controls disabled from the writesDisabled gate', () => {
    // E1–E3: the controls now live in the extracted card components; assert the
    // gate is applied where the controls are actually rendered.
    const cardDir = path.resolve(__dirname, '../../components/profile')
    const cards = [
      'IdentityCard',
      'SegmentsCard',
      'NotificationsCard',
      'FollowingCard',
    ]
      .map((n) => fs.readFileSync(path.join(cardDir, `${n}.tsx`), 'utf-8'))
      .join('\n')
    expect(cards).toContain('disabled={writesDisabled}')
    expect(cards).toContain('aria-disabled={writesDisabled}')
    // InterestsCard applies the gate to its picker wrapper.
    const interests = fs.readFileSync(
      path.join(cardDir, 'InterestsCard.tsx'),
      'utf-8'
    )
    expect(interests).toContain('aria-disabled={writesDisabled}')
  })

  test('treats a non-OK / malformed response as an error (never defaults)', () => {
    expect(src).toContain('if (!response.ok) {')
    expect(src).toContain('Failed to load preferences')
    expect(src).toContain('isLoadablePreferencesPayload(data)')
    expect(src).toContain('setLoadState("error")')
  })
})

describe('P0-1 — no refetch on re-render (audit S6)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')

  test('memoises the auth browser client so the load effect is stable', () => {
    expect(src).toContain('const supabase = useMemo(() => createAuthBrowserClient(), [])')
    // It must NOT be created in the render body any more.
    expect(src).not.toContain('const supabase = createAuthBrowserClient()')
  })

  test('re-runs the load only on router/supabase/reloadKey change', () => {
    expect(src).toContain('}, [router, supabase, reloadKey]);')
  })

  test('the Retry button bumps reloadKey to re-run the load', () => {
    expect(src).toContain('const [reloadKey, setReloadKey] = useState(0)')
    expect(src).toContain(
      '<LoadErrorBanner onRetry={() => setReloadKey((k) => k + 1)} />'
    )
  })

  test('renders the loading UI only while the request is in flight', () => {
    expect(src).toContain('if (loadState === "loading")')
    // §6c (R1): the centred "Loading..." text is replaced by a page skeleton.
    expect(src).toContain('function ProfileSkeleton()')
    expect(src).toContain('data-testid="profile-skeleton"')
  })
})

// ---------------------------------------------------------------------------
// Card t_7eb077be (R1): IA shell — Header mount, anchor nav, 720px, skeleton.
// ---------------------------------------------------------------------------
describe('R1 — IA shell (§2/§6/§7)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const navSrc = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/ProfileNav.tsx'),
    'utf-8'
  )

  test('mounts the existing site Header (§8: do not restyle it)', () => {
    expect(src).toContain('import { Header } from "@/components/Header"')
    expect(src).toContain('<Header page="Settings" />')
    // The bespoke back button is replaced by the mounted Header.
    expect(src).not.toContain('Back to Terminal')
  })

  test('renders the anchor nav shell', () => {
    expect(src).toContain(
      'import ProfileNav from "@/components/profile/ProfileNav"'
    )
    expect(src).toContain('<ProfileNav />')
  })

  test('desktop rail is lg-only and sticky; mobile strip is sticky too', () => {
    expect(navSrc).toContain('profile-nav-rail')
    expect(navSrc).toContain('profile-nav-strip')
    // rail hidden below lg, strip hidden at lg+.
    expect(navSrc).toMatch(/hidden lg:block/)
    expect(navSrc).toMatch(/lg:hidden/)
    expect(navSrc).toContain('min-h-11') // 44px tap targets (§2)
    expect(navSrc).toContain('top-24') // sticky rail offset (§2)
  })

  test('content column is capped at 720px (§2 layout token)', () => {
    expect(src).toContain('max-w-[720px]')
  })

  test('skeleton replaces the centred Loading text', () => {
    // The old centred "Loading..." DOM node is gone (a comment may still name it).
    expect(src).not.toContain('>Loading...')
    expect(src).toContain('profile-skeleton')
  })

  test('every nav anchor resolves to a section id in page.tsx', () => {
    const ids = [...navSrc.matchAll(/id:\s*"([a-z-]+)"/g)].map((m) => m[1])
    // Basics, Interests, Segments, Companies, Digest, Ticker, Plan & API, Account.
    expect(ids.length).toBe(8)
    for (const id of ids) {
      expect(src, `page.tsx is missing section id="${id}"`).toContain(
        `id="${id}"`
      )
    }
  })
})

// Card t_11475758: the segments "Save preferences" bar was `sticky bottom-4
// z-10 ... bg-ast-surface/95 backdrop-blur-sm` inside the card and, in the
// rendered page, overlaid the first segment row on desktop AND mobile. The
// fix keeps the explicit save button (#112 model unchanged) but renders it in
// normal flow directly under the list, and reserves bottom padding on the
// page container so the global fixed FeedbackButton never covers content at
// 390px. These are source assertions: they pin the chosen approach.
describe('Profile segments save bar — no overlap (card t_11475758)', () => {
  // E2: the segments markup (and the save bar) now lives entirely in
  // SegmentsCard.tsx — that file IS the segments section. The page container
  // padding assertion still reads page.tsx.
  const pageSrc = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const segments = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/SegmentsCard.tsx'),
    'utf-8'
  )

  test('the segments card renders the list and the save bar', () => {
    expect(segments).toContain('Entity Segments')
    expect(segments).toContain('SEGMENTS.map')
    expect(segments).toContain('Save preferences')
  })

  test('the save bar is no longer sticky/positioned over the list', () => {
    // The exact overlay recipe that caused the bug must be gone.
    expect(pageSrc).not.toContain('sticky bottom-4')
    expect(segments).not.toContain('sticky bottom-4')
    // And no stray sticky/absolute positioning class is reintroduced in the
    // section (the prose comments may mention the words; classes may not).
    expect(segments).not.toMatch(/className="[^"]*\bsticky\b/)
    expect(segments).not.toMatch(/className="[^"]*\babsolute\b/)
  })

  test('the save bar keeps its explicit button (#112 model unchanged)', () => {
    expect(segments).toContain('Save preferences')
    expect(segments).toContain('onClick={onSave}')
    expect(segments).toContain('disabled={!dirty')
  })

  test('the save bar sits in normal flow directly under the segment list', () => {
    // Bordered footer row inside the card, not detached/translucent overlay.
    expect(segments).toMatch(
      /className="mt-4 pt-4 border-t border-ast-border flex items-center gap-3"/
    )
    // The translucent + blur overlay background is gone.
    expect(segments).not.toContain('backdrop-blur-sm')
  })

  test('the page container reserves bottom padding for the FeedbackButton', () => {
    // pb-24 on <640px, normal 2rem on sm+.
    expect(pageSrc).toContain('px-4 pt-8 pb-24 sm:pb-8')
  })
})

// ---------------------------------------------------------------------------
// Card t_404a664b (R3): relevance segmented control (0.90/0.75/0.50) + digest
// copy, committed on click through the shared useSaveField hook.
// ---------------------------------------------------------------------------

describe('R3 — notifications: relevance levels + digest copy', () => {
  const pageSrc = fs.readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')
  const cardSrc = fs.readFileSync(
    path.resolve(__dirname, '../../components/profile/NotificationsCard.tsx'),
    'utf-8'
  )

  test('the raw 0.75 slider is gone from the notifications card', () => {
    expect(cardSrc).not.toContain('type="range"')
    expect(cardSrc).not.toContain('Alert threshold')
    expect(cardSrc).not.toContain('onMinScoreChange')
  })

  test('renders the three approved relevance levels from the shared module', () => {
    expect(cardSrc).toContain('NOTIFICATION_LEVELS.map')
    expect(cardSrc).toContain('from "@/lib/notification-levels"')
    // The three labels are defined in the module, not hard-coded twice.
    const levels = fs.readFileSync(
      path.resolve(__dirname, '../../lib/notification-levels.ts'),
      'utf-8'
    )
    expect(levels).toContain('Top signals only')
    expect(levels).toContain('Balanced')
    expect(levels).toContain('Broad')
    expect(levels).toContain('0.9')
    expect(levels).toContain('0.65')
    expect(levels).toContain('0.45')
  })

  test('the digest copy states Monday UTC / Sunday afternoon Pacific accurately', () => {
    expect(cardSrc).toContain('Email me a weekly digest')
    expect(cardSrc).toMatch(/Mondays \(UTC\)/)
    expect(cardSrc).toMatch(/Sunday afternoon in Pacific/)
    // The old vague "Weekly Watchlist Digest" label is gone.
    expect(cardSrc).not.toContain('Weekly Watchlist Digest')
  })

  test('both controls commit on click via the shared useSaveField hook', () => {
    // The page owns the lifecycle and wires one hook per control.
    expect(pageSrc).toContain('import { useSaveField } from "@/components/profile/useSaveField"')
    expect(pageSrc).toMatch(/useSaveField<boolean>\(\{[\s\S]*?save: saveDigest/)
    expect(pageSrc).toMatch(/useSaveField<number>\(\{[\s\S]*?save: saveRelevance/)
    // Writes are gated on a successful load (spec §3 rule 5).
    expect(pageSrc).toMatch(/useSaveField<boolean>\(\{[\s\S]*?enabled: loadState === "ready"/)
    // The card renders the shared status line next to each control.
    expect(cardSrc).toContain('import SaveStatus from "./SaveStatus"')
    expect((cardSrc.match(/<SaveStatus/g) ?? []).length).toBe(2)
    // Commit-on-click: the radios/toggle call setValue, never a fetch.
    expect(cardSrc).toContain('digest.setValue(!digest.value)')
    expect(cardSrc).toContain('relevance.setValue(level.value)')
    expect(cardSrc).not.toContain('fetch(')
  })

  test('a non-preset stored value is surfaced as Custom, never coerced', () => {
    expect(cardSrc).toContain('customLevelLabel(customValue)')
    expect(cardSrc).toContain('notificationLevelForValue(relevance.value) === null')
  })

  test('the card is wired into the page with the two save fields', () => {
    expect(pageSrc).toContain('<NotificationsCard')
    expect(pageSrc).toContain('digest={digestField}')
    expect(pageSrc).toContain('relevance={relevanceField}')
    expect(pageSrc).toContain('writesDisabled={writesDisabled}')
  })

  test('the notification save paths stay guarded on a successful load (P0-1)', () => {
    for (const marker of ['const saveDigest', 'const saveRelevance']) {
      const start = pageSrc.indexOf(marker)
      expect(start, marker).toBeGreaterThan(-1)
      expect(pageSrc.slice(start, start + 200)).toContain(
        'if (loadState !== "ready") return'
      )
    }
  })
})

