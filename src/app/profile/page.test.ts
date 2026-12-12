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
      '<TagPicker selected={interests} onChange={onChange} />'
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

  test('persists the full selection and reverts on failure', () => {
    const start = pageSrc.indexOf('const handleInterestsChange')
    const end = pageSrc.indexOf('const handleToggleSegment')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const body = pageSrc.slice(start, end)
    expect(body).toContain('"/api/user/preferences"')
    expect(body).toContain('method: "PATCH"')
    expect(body).toContain('setInterests(previous)') // revert on error
    expect(body).toContain('setInterestsStatus("error")')
  })

  test('surfaces interest save status accessibly', () => {
    expect(interestsSrc).toContain('aria-live="polite"')
    expect(interestsSrc).toContain('Saving…')
  })
})

// Card t_e690b33d: prod renamed entity 'Niantic' to 'Scopely Explore' (parent
// Scopely, 'Niantic' kept as former_name) and added a new 'Niantic Spatial'
// entity under Infrastructure / Middleware. The segment-picker descriptions
// are hard-coded copy and must match the DB.
describe('Profile segment descriptions — Niantic rename', () => {
  // E2: the SEGMENTS catalogue moved into the SegmentsCard component.
  const filePath = path.resolve(
    __dirname,
    '../../components/profile/SegmentsCard.tsx'
  )
  const content = fs.readFileSync(filePath, 'utf-8')

  test('Mobile-First / F2P lists Scopely Explore, not bare Niantic', () => {
    expect(content).toContain('Scopely Explore')
    expect(content).not.toMatch(/Scopely,\s*Dream Games,\s*Niantic\b/)
    // Former standalone 'Niantic' entry in the mobile segment is gone.
    expect(content).not.toMatch(/Dream Games,\s*Niantic,\s*Voodoo/)
  })

  test('Infrastructure / Middleware lists Niantic Spatial', () => {
    expect(content).toMatch(/ironSource,\s*Twitch,\s*Niantic Spatial/)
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
      handleSaveDisplayName: ['const handleSaveDisplayName', 'const handleInterestsChange'],
      handleInterestsChange: ['const handleInterestsChange', 'const handleToggleSegment'],
      handleToggleSegment: ['const handleToggleSegment', 'const segmentsDirty'],
      handleSaveSegments: ['const handleSaveSegments', 'const getInitials'],
      handleUnwatch: ['const handleUnwatch', 'const saveNotificationPrefs'],
      saveNotificationPrefs: ['const saveNotificationPrefs', 'const handleToggleDigest'],
      handleToggleDigest: ['const handleToggleDigest', 'const handleMinScoreChange'],
      handleMinScoreChange: ['const handleMinScoreChange', 'if (loadState === "loading")'],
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
    expect(src).toContain('Loading...')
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

