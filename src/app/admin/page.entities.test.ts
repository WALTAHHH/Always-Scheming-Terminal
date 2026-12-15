/**
 * The entity resolution queue must show on the Entities tab even while the
 * entity list is loading, has failed, or is empty. It once sat after those
 * early returns, so any of them hid the queue entirely.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'

const source = readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')

describe('Entities tab resolution queue', () => {
  const start = source.indexOf('function EntitiesDashboard()')
  const end = source.indexOf('\nfunction ', start + 1)
  const body = source.slice(start, end)

  it('renders the queue before any early return', () => {
    expect(start, 'EntitiesDashboard not found').toBeGreaterThan(-1)
    const panel = body.indexOf('<EntityResolutionPanel')
    const firstReturn = body.search(/\n  if \([^)]*\) \{\n    return/)
    expect(panel).toBeGreaterThan(-1)
    expect(firstReturn).toBeGreaterThan(-1)
    expect(panel).toBeLessThan(firstReturn)
  })

  it('includes the queue in every top-level return', () => {
    const returns = body.split(/\n  (?:if \([^)]*\) \{\n    )?return \(/).slice(1)
    expect(returns.length).toBeGreaterThanOrEqual(4)
    for (const r of returns) expect(r).toContain('{top}')
  })
})
