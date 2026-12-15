/**
 * The Sources tab's article-count filter must re-run when min/max change.
 * The memo once listed only [sources, sortField, sortDir], so typing a min or
 * max did nothing until the sort changed.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'

const source = readFileSync(path.resolve(__dirname, 'page.tsx'), 'utf-8')

describe('Sources article filter', () => {
  it('recomputes sortedSources when min or max articles change', () => {
    const start = source.indexOf('const sortedSources = useMemo(')
    expect(start, 'sortedSources memo not found').toBeGreaterThan(-1)
    const deps = source.slice(start).match(/\}, \[([^\]]*)\]\);/)
    expect(deps, 'sortedSources deps not found').not.toBeNull()
    const list = deps![1].split(',').map((d) => d.trim())
    expect(list).toContain('minArticles')
    expect(list).toContain('maxArticles')
  })
})
