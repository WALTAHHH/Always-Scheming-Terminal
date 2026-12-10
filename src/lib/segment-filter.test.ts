import { describe, it, expect } from 'vitest'
import {
  SEGMENT_LABELS,
  segmentFromStoredString,
  mapStoredSegments,
  resolveDefaultSegments,
  hasExplicitFilterParams,
  EXPLICIT_FILTER_PARAMS,
  SEGMENTS_DEFAULT_DISMISSED_KEY,
} from './segment-filter'

describe('segment-filter constants', () => {
  it('exposes the 8 distinct entities.segment values', () => {
    expect(SEGMENT_LABELS).toHaveLength(8)
    expect(new Set(SEGMENT_LABELS).size).toBe(8)
  })
})

describe('segmentFromStoredString', () => {
  it('maps every profile display string to a real entities.segment value', () => {
    const display = [
      'Platform Holders & Big Tech',
      'Major Western Publishers',
      'Major Asian Publishers',
      'Mobile-First / F2P Specialists',
      'PC/Console Studios & Indies',
      'Mid-Market / European Publishers',
      'Infrastructure / Middleware / Services',
      'Investment / Holding / Corporate',
    ]
    for (const d of display) {
      const mapped = segmentFromStoredString(d)
      expect(mapped).not.toBeNull()
      expect(SEGMENT_LABELS).toContain(mapped)
    }
  })

  it('corrects the three display strings that drift from the DB value', () => {
    expect(segmentFromStoredString('Mobile-First / F2P Specialists')).toBe('Mobile-First / F2P')
    expect(segmentFromStoredString('Infrastructure / Middleware / Services')).toBe(
      'Infrastructure / Middleware',
    )
    expect(segmentFromStoredString('Investment / Holding / Corporate')).toBe('Investment / Holding')
  })

  it('accepts a value that is already an entities.segment string', () => {
    expect(segmentFromStoredString('Mobile-First / F2P')).toBe('Mobile-First / F2P')
  })

  it('returns null for unknown / legacy strings', () => {
    expect(segmentFromStoredString('tencent holding stakes')).toBeNull()
    expect(segmentFromStoredString('')).toBeNull()
    expect(segmentFromStoredString('Some Retired Segment')).toBeNull()
  })
})

describe('mapStoredSegments', () => {
  it('maps, de-duplicates and drops unknown strings', () => {
    const result = mapStoredSegments([
      'Mobile-First / F2P Specialists',
      'Platform Holders & Big Tech',
      'Infrastructure / Middleware / Services',
      'tencent holding stakes', // legacy/unknown → ignored
      'Platform Holders & Big Tech', // duplicate
    ])
    expect(result).toEqual([
      'Mobile-First / F2P',
      'Platform Holders & Big Tech',
      'Infrastructure / Middleware',
    ])
  })

  it('returns [] when nothing maps (unknown-only input)', () => {
    expect(mapStoredSegments(['nonsense', 'tencent holding stakes'])).toEqual([])
  })

  it('returns [] for empty / null / non-array input', () => {
    expect(mapStoredSegments([])).toEqual([])
    expect(mapStoredSegments(null)).toEqual([])
    expect(mapStoredSegments(undefined)).toEqual([])
    expect(mapStoredSegments('Mobile-First / F2P')).toEqual([])
    expect(mapStoredSegments([1, 2, null])).toEqual([])
  })
})

describe('session dismissal key', () => {
  it('is a stable, namespaced key', () => {
    expect(SEGMENTS_DEFAULT_DISMISSED_KEY).toBe('ast.segments-default-dismissed')
  })
})

describe('hasExplicitFilterParams (explicit-filter guard)', () => {
  const params = (...entries: [string, string][]) => new URLSearchParams(entries)

  it('treats an empty URL as no explicit filter state', () => {
    expect(hasExplicitFilterParams(params())).toBe(false)
    expect(hasExplicitFilterParams(new URLSearchParams())).toBe(false)
  })

  it('treats seg= as explicit so a manually picked segment filter is respected', () => {
    // Regression: excluding `seg` let the stored-segment default overwrite a
    // manual segment selection on reload.
    expect(EXPLICIT_FILTER_PARAMS).toContain('seg')
    expect(hasExplicitFilterParams(params(['seg', 'Platform Holders & Big Tech']))).toBe(true)
    // `has()` semantics: a present-but-empty param still counts as explicit.
    expect(hasExplicitFilterParams(params(['seg', '']))).toBe(true)
  })

  it('treats every other filter param as explicit', () => {
    for (const key of EXPLICIT_FILTER_PARAMS) {
      expect(hasExplicitFilterParams(params([key, 'x']))).toBe(true)
    }
  })

  it('ignores unrelated query params', () => {
    expect(hasExplicitFilterParams(params(['utm_source', 'x'], ['page', '2']))).toBe(false)
  })
})

describe('resolveDefaultSegments (first-load default decision)', () => {
  const stored = ['Platform Holders & Big Tech', 'Mobile-First / F2P Specialists']

  it('applies the mapped segments for a signed-in user with no guards tripped', () => {
    expect(
      resolveDefaultSegments({ storedSegments: stored, hasExplicitFilter: false, dismissed: false }),
    ).toEqual(['Platform Holders & Big Tech', 'Mobile-First / F2P'])
  })

  it('applies nothing when the user arrived with explicit filter state', () => {
    expect(
      resolveDefaultSegments({ storedSegments: stored, hasExplicitFilter: true, dismissed: false }),
    ).toEqual([])
  })

  it('applies nothing once the user cleared the default this session', () => {
    expect(
      resolveDefaultSegments({ storedSegments: stored, hasExplicitFilter: false, dismissed: true }),
    ).toEqual([])
  })

  it('applies nothing for empty / null / unknown-only segments', () => {
    expect(
      resolveDefaultSegments({ storedSegments: [], hasExplicitFilter: false, dismissed: false }),
    ).toEqual([])
    expect(
      resolveDefaultSegments({ storedSegments: null, hasExplicitFilter: false, dismissed: false }),
    ).toEqual([])
    expect(
      resolveDefaultSegments({
        storedSegments: ['legacy unknown'],
        hasExplicitFilter: false,
        dismissed: false,
      }),
    ).toEqual([])
  })
})
