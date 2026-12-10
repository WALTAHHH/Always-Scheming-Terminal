/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect, vi } from 'vitest'

// Feed imports App Router hooks at module scope; stub them so importing the
// component in a node-environment test does not need a mounted router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))

import { matchesFilter } from './Feed'
import type { FilterState } from './FilterBar'

const EMPTY: FilterState = {
  sources: [],
  categories: [],
  platforms: [],
  themes: [],
  companies: [],
  segments: [],
  search: '',
  mode: 'or',
}

// Lowercased company tag → entities.segment, as Feed builds it from
// /api/v1/entity-aliases (aliases + canonical names both keyed lowercase).
const companySegments = new Map<string, string>([
  ['microsoft gaming', 'Platform Holders & Big Tech'],
  ['microsoft', 'Platform Holders & Big Tech'],
  ['valve', 'Platform Holders & Big Tech'],
  ['supercell', 'Mobile-First / F2P'],
])

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function item(companyTags: string[]): any {
  return {
    id: 'i1',
    title: 't',
    body: '',
    sources: { name: 'Src' },
    tags: { company: companyTags },
  }
}

describe('matchesFilter — segment dimension', () => {
  it('ignores the segment filter when none selected', () => {
    expect(matchesFilter(item(['Supercell']), EMPTY, companySegments)).toBe(true)
  })

  it('matches an item whose company belongs to a selected segment', () => {
    const filters = { ...EMPTY, segments: ['Platform Holders & Big Tech'] }
    expect(matchesFilter(item(['Valve']), filters, companySegments)).toBe(true)
    expect(matchesFilter(item(['Supercell']), filters, companySegments)).toBe(false)
  })

  it('is OR across multiple selected segments', () => {
    const filters = {
      ...EMPTY,
      segments: ['Platform Holders & Big Tech', 'Mobile-First / F2P'],
    }
    expect(matchesFilter(item(['Valve']), filters, companySegments)).toBe(true)
    expect(matchesFilter(item(['Supercell']), filters, companySegments)).toBe(true)
    expect(matchesFilter(item(['Unknown Co']), filters, companySegments)).toBe(false)
  })

  it('applies no segment constraint until the company→segment map is loaded', () => {
    const filters = { ...EMPTY, segments: ['Platform Holders & Big Tech'] }
    // Empty map → constraint cannot be evaluated → item is not hidden.
    expect(matchesFilter(item(['Anything']), filters, new Map())).toBe(true)
    expect(matchesFilter(item(['Anything']), filters)).toBe(true)
  })
})
