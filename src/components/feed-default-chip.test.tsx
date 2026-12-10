/// <reference types="vitest" />
/// @vitest-environment node

import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))

import { Feed } from './Feed'
import { EMPTY_FILTERS } from './FilterBar'

const baseProps = {
  items: [],
  sources: [],
  filters: EMPTY_FILTERS,
}

describe('Feed default-segments chip', () => {
  it('renders the "Filtered to your segments · Clear" chip when the default is applied', () => {
    const html = renderToString(
      <Feed
        {...baseProps}
        segmentsDefaultApplied
        onClearSegmentsDefault={() => {}}
      />,
    )
    expect(html).toContain('Filtered to your segments')
    expect(html).toContain('Clear')
  })

  it('does not render the chip when the default is not applied', () => {
    const html = renderToString(
      <Feed {...baseProps} segmentsDefaultApplied={false} onClearSegmentsDefault={() => {}} />,
    )
    expect(html).not.toContain('Filtered to your segments')
  })

  it('does not render the chip for callers that never pass the default props', () => {
    const html = renderToString(<Feed {...baseProps} />)
    expect(html).not.toContain('Filtered to your segments')
  })
})
