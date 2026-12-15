import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  admin: true,
  rows: [] as Array<{ id: string; title: string; body: string | null }>,
  remaining: 0,
  embed: vi.fn(async (_db: unknown, rows: unknown[]) => rows.length),
  nullFilters: 0,
}))

vi.mock('@/lib/admin-auth', () => ({
  requireAdmin: vi.fn(async () =>
    mocks.admin ? { userId: 'u' } : NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  ),
}))
vi.mock('@/lib/embeddings', () => ({ embedContentRows: mocks.embed }))
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: () => ({
      select: (_c: string, opts?: { head?: boolean }) => {
        if (opts?.head) {
          return { is: async () => ({ count: mocks.remaining, error: null }) }
        }
        const chain = {
          is: (col: string, val: unknown) => {
            if (col === 'embedding' && val === null) mocks.nullFilters++
            return chain
          },
          order: () => chain,
          limit: async () => ({ data: mocks.rows, error: null }),
        }
        return chain
      },
    }),
  }),
}))

import { POST } from './route'

beforeEach(() => {
  mocks.admin = true
  mocks.rows = []
  mocks.remaining = 0
  mocks.embed.mockClear()
  mocks.nullFilters = 0
  process.env.GOOGLE_AI_API_KEY = 'k'
})

describe('POST /api/admin/backfill-embeddings', () => {
  it('is admin only', async () => {
    mocks.admin = false
    expect((await POST()).status).toBe(403)
    expect(mocks.embed).not.toHaveBeenCalled()
  })

  it('embeds only rows without an embedding and reports what is left', async () => {
    mocks.rows = [{ id: 'a', title: 't', body: null }, { id: 'b', title: 'u', body: 'x' }]
    mocks.remaining = 40
    const res = await POST()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, attempted: 2, embedded: 2, remaining: 40 })
    expect(mocks.nullFilters).toBe(1)
    expect(mocks.embed).toHaveBeenCalledTimes(1)
  })

  it('says so when the server has no Gemini key', async () => {
    delete process.env.GOOGLE_AI_API_KEY
    expect((await POST()).status).toBe(503)
  })
})
