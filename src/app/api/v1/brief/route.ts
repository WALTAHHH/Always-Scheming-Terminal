import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { withApiAnalytics } from '@/lib/analytics-server';
import { requireApiKey } from '@/lib/api-auth';
import { isDemoKeyOwner } from '@/lib/api-keys-shared';
import { RECENT_ONLY_NOTICE, briefLimitError, countBrief, recentCutoff, tooManyRequests } from '@/lib/api-limits';
import { isIsoDate, unknownParam } from '@/lib/api-params';
import { answerBrief } from '@/lib/brief';

export const runtime = 'nodejs';
/** Embedding the question, up to three searches and a 20 s model call. */
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const BRIEF_FIELDS = ['query', 'limit', 'date_from', 'entity'];

export const POST = withApiAnalytics("brief", handlePost);

async function handlePost(request: Request) {
  const auth = await requireApiKey(request);
  if (auth instanceof NextResponse) return auth;
  if (isDemoKeyOwner(auth.owner)) {
    return NextResponse.json(
      { error: 'The demo key cannot run briefs. Sign in and create your own key under Profile, Plan & API.' },
      { status: 403 }
    );
  }

  let body: { query?: string; limit?: unknown; date_from?: string; entity?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'The body must be a JSON object with a query' }, { status: 400 });
  }
  const unknown = unknownParam(Object.keys(body), BRIEF_FIELDS, { company: 'Use entity.' });
  if (unknown) return NextResponse.json({ error: unknown }, { status: 400 });

  const { query, limit = 5, date_from, entity } = body;
  if (typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ error: 'query is required: send JSON like {"query": "What M&A happened in mobile gaming this month?"}' }, { status: 400 });
  }

  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
    return NextResponse.json({ error: `limit must be a whole number of at least 1 (values above 20 are capped); got ${JSON.stringify(limit)}` }, { status: 400 });
  }

  if (date_from != null && (typeof date_from !== 'string' || !isIsoDate(date_from))) {
    return NextResponse.json({ error: `date_from must be an ISO date, e.g. 2026-12-01; got ${JSON.stringify(date_from)}` }, { status: 400 });
  }

  // Counted once the request is valid and before anything is spent.
  const allowance = await countBrief(auth);
  if (!allowance.ok) return tooManyRequests(briefLimitError(auth.limits), allowance.retryAfter);

  const supabase = createClient<Database>(supabaseUrl, supabaseKey);
  const k = Math.min(limit, 20);

  const { recentOnly } = auth.limits;
  const result = await answerBrief(supabase, { query, k, date_from, entity, earliest: recentOnly ? recentCutoff() : undefined });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ...result.answer, ...(recentOnly ? { notice: RECENT_ONLY_NOTICE } : {}) });
}
