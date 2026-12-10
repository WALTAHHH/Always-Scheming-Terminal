/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect, vi } from 'vitest'
import { parseFiltersFromParams } from './Feed'
import { hasExplicitFilterParams, resolveDefaultSegments } from '../lib/segment-filter'

// Feed imports App Router hooks at module scope; stub them so importing the
// component in a node-environment test does not need a mounted router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))

describe('parseFiltersFromParams (URL hydration)', () => {
  it('hydrates the seg dimension from the URL', () => {
    const params = new URLSearchParams('seg=Platform+Holders+%26+Big+Tech')
    const filters = parseFiltersFromParams(params)
    expect(filters.segments).toEqual(['Platform Holders & Big Tech'])
  })

  it('hydrates multiple seg values and the other dimensions', () => {
    const params = new URLSearchParams(
      'seg=Major+Asian+Publishers&seg=PC%2FConsole+Studios+%26+Indies&theme=Deals&q=mobile&mode=and',
    )
    const filters = parseFiltersFromParams(params)
    expect(filters.segments).toEqual(['Major Asian Publishers', 'PC/Console Studios & Indies'])
    expect(filters.themes).toEqual(['Deals'])
    expect(filters.search).toBe('mobile')
    expect(filters.mode).toBe('and')
  })

  it('returns empty filters for an empty URL', () => {
    const filters = parseFiltersFromParams(new URLSearchParams())
    expect(filters.segments).toEqual([])
    expect(filters.themes).toEqual([])
    expect(filters.search).toBe('')
    expect(filters.mode).toBe('or')
  })

  it('hydration makes a reloaded seg filter explicit, so the default cannot replace it', () => {
    const params = new URLSearchParams('seg=Major+Asian+Publishers')
    // Reload path: URL filter → hydrated state, default seeded only when the
    // URL carries no explicit filter state.
    expect(parseFiltersFromParams(params).segments).toEqual(['Major Asian Publishers'])
    expect(hasExplicitFilterParams(params)).toBe(true)
    expect(
      resolveDefaultSegments({
        storedSegments: ['Platform Holders & Big Tech'],
        hasExplicitFilter: hasExplicitFilterParams(params),
        dismissed: false,
      }),
    ).toEqual([])
  })

  it('still seeds the default when the URL has no filter params', () => {
    const params = new URLSearchParams('view=signals')
    expect(hasExplicitFilterParams(params)).toBe(false)
    expect(
      resolveDefaultSegments({
        storedSegments: ['Platform Holders & Big Tech'],
        hasExplicitFilter: hasExplicitFilterParams(params),
        dismissed: false,
      }),
    ).toEqual(['Platform Holders & Big Tech'])
  })
})