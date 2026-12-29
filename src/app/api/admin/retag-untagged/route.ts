import { requireAdmin } from '@/lib/admin-auth'
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { tagItemWithAI } from '@/lib/tagger'
import { getActiveTaxonomy } from '@/lib/custom-tags'
import { hasValidCronSecret, chainDepth, chainHeaders, shouldChain } from '@/lib/cron-auth'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function POST(req: Request) {
  // Chained calls carry the shared secret; the admin UI carries an admin session.
  // The chain depth is only honoured on secret-authenticated (chained) calls.
  const depth = hasValidCronSecret(req) ? chainDepth(req) : 0
  if (!hasValidCronSecret(req)) {
    const auth = await requireAdmin()
    if (auth instanceof NextResponse) return auth
    // auth is { userId: string } – we don't need it for now
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  )

  // Query items with null tags OR missing company tags
  // Fetch a larger batch and filter in JS (same pattern as extract-signals)
  const { data: items, error: queryError } = await supabase
    .from('content')
    .select('id, title, body, tags')
    .order('published_at', { ascending: false, nullsFirst: false })
    .limit(500)

  if (queryError) {
    console.error('Failed to query content:', queryError)
    return NextResponse.json(
      { ok: false, error: 'Database query failed', details: queryError.message },
      { status: 500 }
    )
  }

  // Filter to items missing company tags
  const untagged = (items || []).filter((item) => {
    const tags = (item.tags as Record<string, string[]>) || {}
    return !tags.company || tags.company.length === 0
  }).slice(0, 200)

  const processed = untagged.length
  let tagged = 0
  // Items that gained at least one company tag. Only these leave the untagged
  // queue, so only these count as progress for chaining.
  let gainedCompany = 0
  let errors = 0

  const custom = await getActiveTaxonomy(supabase)
  for (const item of untagged) {
    try {
      const aiTags = await tagItemWithAI(item.title, item.body, custom)

      // Merge AI tags with existing tags (same pattern as applyAITagsAsync)
      const currentTags = item.tags as {
        category: string[]
        platform: string[]
        theme: string[]
        company: string[]
      } | null

      const baseTags = currentTags || {
        category: [],
        platform: [],
        theme: [],
        company: [],
      }

      const mergedTags = {
        category: baseTags.category,
        platform: baseTags.platform,
        theme: Array.from(new Set([...baseTags.theme, ...aiTags.theme])),
        company: Array.from(new Set([...baseTags.company, ...aiTags.company])),
      }

      // Update content.tags JSONB column
      const { error: contentUpdateError } = await supabase
        .from('content')
        .update({ tags: mergedTags })
        .eq('id', item.id)

      if (contentUpdateError) {
        console.error(`Failed to update content.tags for item ${item.id}:`, contentUpdateError)
        errors++
        continue
      }

      // Add new AI-discovered tags to content_tags (won't duplicate existing ones)
      const newTagRows: { content_id: string; dimension: string; value: string; manual: boolean }[] = []

      for (const theme of aiTags.theme) {
        if (!baseTags.theme.includes(theme)) {
          newTagRows.push({ content_id: item.id, dimension: 'theme', value: theme, manual: false })
        }
      }
      for (const company of aiTags.company) {
        if (!baseTags.company.includes(company)) {
          newTagRows.push({ content_id: item.id, dimension: 'company', value: company, manual: false })
        }
      }

      if (newTagRows.length > 0) {
        const { error: tagUpsertError } = await supabase
          .from('content_tags')
          .upsert(newTagRows, { onConflict: 'content_id,dimension,value', ignoreDuplicates: true })
        if (tagUpsertError) {
          console.error(`Failed to upsert content_tags for item ${item.id}:`, tagUpsertError)
          // Non-fatal; we still updated content.tags, so count as tagged
        }
      }

      tagged++
      if (mergedTags.company.length > 0) gainedCompany++
    } catch (err) {
      console.error(`Failed to tag item ${item.id}:`, err)
      errors++
    }
  }

  // Count remaining untagged after this batch
  const { count: remaining, error: countError } = await supabase
    .from('content')
    .select('*', { count: 'exact', head: true })
    .or('tags->>company.is.null,tags->company.eq.[]')

  if (countError) {
    console.error('Failed to count remaining untagged:', countError)
  }

  // Self-chain only when this batch moved an item out of the untagged queue
  // (an item the tagger finds no company for stays untagged, so neither
  // "remaining > 0" nor "the tagger answered" means progress) and the
  // per-trigger batch cap has not been reached.
  if (shouldChain(depth, gainedCompany, remaining)) {
    const baseUrl = process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000'
    fetch(`${baseUrl}/api/admin/retag-untagged`, {
      method: 'POST',
      headers: chainHeaders(depth),
    }).catch(() => {})
  }

  return NextResponse.json({
    ok: true,
    summary: {
      processed,
      tagged,
      errors,
      remaining: remaining || 0,
    },
  })
}