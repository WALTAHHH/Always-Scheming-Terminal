import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { extractSignal, shouldExtractSignal, type ItemForGate } from './signal-extractor';

describe('signal-extractor.ts', () => {
  describe('shouldExtractSignal()', () => {
    it('should fire on importanceScore >= 0.4 + high-value category', () => {
      const item: ItemForGate = {
        id: 'test-1',
        title: 'Test',
        body: '',
        tags: { category: ['earnings'] },
        sources: { source_type: 'analysis' },
      };
      const importanceScore = 0.5;
      const hasResolvedEntity = false;

      const result = shouldExtractSignal(item, importanceScore, hasResolvedEntity);
      expect(result).toBe(true);
    });

    it('should fire on resolved entity + category', () => {
      const item: ItemForGate = {
        id: 'test-2',
        title: 'Test',
        body: '',
        tags: { category: ['analysis'] },
        sources: { source_type: 'news' },
      };
      const importanceScore = 0.2; // low
      const hasResolvedEntity = true;

      const result = shouldExtractSignal(item, importanceScore, hasResolvedEntity);
      expect(result).toBe(true);
    });

    it('should NOT fire on low score + non-high-value category', () => {
      const item: ItemForGate = {
        id: 'test-3',
        title: 'Test',
        body: '',
        tags: { category: ['opinion'] }, // not high-value
        sources: { source_type: 'news' },
      };
      const importanceScore = 0.3; // below 0.4
      const hasResolvedEntity = false;

      const result = shouldExtractSignal(item, importanceScore, hasResolvedEntity);
      expect(result).toBe(false);
    });

    it('should NOT fire when no category present (even with resolved entity)', () => {
      const item: ItemForGate = {
        id: 'test-4',
        title: 'Test',
        body: '',
        tags: {}, // no category
        sources: { source_type: 'news' },
      };
      const importanceScore = 0.0;
      const hasResolvedEntity = true;

      const result = shouldExtractSignal(item, importanceScore, hasResolvedEntity);
      expect(result).toBe(false);
    });

    it('should fire on high-value category even with low importance?', () => {
      const item: ItemForGate = {
        id: 'test-5',
        title: 'Test',
        body: '',
        tags: { category: ['earnings'] },
        sources: { source_type: 'news' },
      };
      const importanceScore = 0.4; // threshold exactly
      const hasResolvedEntity = false;

      const result = shouldExtractSignal(item, importanceScore, hasResolvedEntity);
      expect(result).toBe(true);
    });
  });
});

describe('extractSignal() with the rubric-v2 scorer', () => {
  function stubSupabase(insertError: { message: string } | null = null) {
    const inserts: Record<string, unknown>[] = [];
    const stamped: string[] = [];
    return {
      inserts,
      stamped,
      from(table: string) {
        const chain: Record<string, unknown> = {};
        for (const m of ['select', 'in', 'eq', 'not']) chain[m] = () => chain;
        (chain as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
          resolve({
            data: table === 'content_tags'
              ? [{ content_id: 'c1', value: 'Krafton', entity: { canonical_name: 'Krafton', is_public: true, market_cap_b: 11, segment: 'Asia' } }]
              : null,
            error: null,
          });
        chain.insert = (row: Record<string, unknown>) => { inserts.push(row); return Promise.resolve({ error: insertError }); };
        chain.update = () => ({ eq: (_c: string, id: string) => { stamped.push(id); return Promise.resolve({ error: null }); } });
        return chain;
      },
    };
  }
  function reply(fields: Record<string, unknown>) {
    const text = JSON.stringify({ signal_type: 'acquisition', summary: 'Krafton buys studio', companies: ['Krafton'], reasoning: 'why', ...fields });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  }
  const item = (title: string) => ({ id: 'c1', title, body: 'b', tags: { company: ['Krafton'], category: ['m-and-a'] } });

  beforeEach(() => { vi.stubEnv('GOOGLE_AI_API_KEY', 'k'); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('stores a scored signal with its factors and the scoring version', async () => {
    const prompts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      prompts.push(JSON.parse(String(init.body)).contents[0].parts[0].text);
      return reply({ listed_impact: 2, scale: 2, certainty: 2, format: 'news' });
    }));
    const supabase = stubSupabase();
    await extractSignal({ supabase, item: item('Krafton buys studio for $210M'), hasResolvedEntity: true, deadline: undefined });
    expect(supabase.inserts).toHaveLength(1);
    const row = supabase.inserts[0] as { investment_relevance_score: number; raw_llm_output: Record<string, unknown> };
    expect(row.investment_relevance_score).toBe(0.73);
    expect(supabase.stamped).toEqual(['c1']);
    expect(row.raw_llm_output.scoring_version).toBe('rubric-v2');
    expect(row.raw_llm_output.factors).toEqual({ listed_impact: 2, scale: 2, certainty: 2, format: 'news' });
    expect(prompts[0]).toContain('Krafton (listed, market cap about $11B, Asia)');
  });

  it('leaves an item for the daily extraction when its signal cannot be stored', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ listed_impact: 2, scale: 2, certainty: 2, format: 'news' })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const supabase = stubSupabase({ message: 'connection reset' });
    await extractSignal({ supabase, item: item('Krafton buys studio for $210M'), hasResolvedEntity: true, deadline: undefined });
    expect(supabase.inserts).toHaveLength(1);
    expect(supabase.stamped).toEqual([]);
    warn.mockRestore();
  });

  it('scores nothing past the deadline, and leaves the item for the daily extraction', async () => {
    const fetchSpy = vi.fn(async () => reply({ listed_impact: 2, scale: 2, certainty: 2, format: 'news' }));
    vi.stubGlobal('fetch', fetchSpy);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const supabase = stubSupabase();
    const run = (deadline: number) => extractSignal({ supabase, item: item('Krafton buys studio for $210M'), hasResolvedEntity: true, deadline });
    await run(Date.now() - 1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(supabase.stamped).toEqual([]);
    await run(Date.now() + 60_000);
    expect(supabase.inserts).toHaveLength(1);
    warn.mockRestore();
  });

  it('stores nothing below the threshold, including capped commentary', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ listed_impact: 3, scale: 3, certainty: 1, format: 'news' })));
    const supabase = stubSupabase();
    await extractSignal({ supabase, item: item('Podcast: what the Krafton deal means'), hasResolvedEntity: true, deadline: undefined });
    expect(supabase.inserts).toHaveLength(0);
    // Scored items are stamped so the daily route doesn't score them again.
    expect(supabase.stamped).toEqual(['c1']);

    vi.stubGlobal('fetch', vi.fn(async () => reply({ listed_impact: 0, scale: 1, certainty: 1, format: 'news' })));
    await extractSignal({ supabase, item: item('Tiny studio raises seed round'), hasResolvedEntity: true, deadline: undefined });
    expect(supabase.inserts).toHaveLength(0);
  });
});
