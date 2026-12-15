import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { createServerClient } from '@/lib/supabase'
import { embedContentRows } from '@/lib/embeddings'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Rows embedded per request. The admin button calls again until none remain. */
const BATCH_SIZE = 300

/**
 * POST: embed up to BATCH_SIZE content rows that have no embedding, newest first.
 * Admin only. Uses the server's GOOGLE_AI_API_KEY, so no one handles the key.
 */
export async function POST() {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth

  if (!process.env.GOOGLE_AI_API_KEY) {
    return NextResponse.json({ error: 'GOOGLE_AI_API_KEY is not set on the server' }, { status: 503 })
  }

  const db = createServerClient()
  const { data: rows, error } = await db
    .from('content')
    .select('id, title, body')
    .is('embedding', null)
    .order('published_at', { ascending: false, nullsFirst: false })
    .limit(BATCH_SIZE)
  if (error) return NextResponse.json({ error: 'Could not read content' }, { status: 500 })

  const batch = (rows ?? []) as Array<{ id: string; title: string; body: string | null }>
  const embedded = batch.length > 0 ? await embedContentRows(db as unknown as Parameters<typeof embedContentRows>[0], batch) : 0

  const { count: remaining, error: countError } = await db
    .from('content')
    .select('id', { count: 'exact', head: true })
    .is('embedding', null)
  if (countError) {
    return NextResponse.json({ error: 'Embedded this round, but could not count what is left' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, attempted: batch.length, embedded, remaining: remaining ?? 0 })
}
