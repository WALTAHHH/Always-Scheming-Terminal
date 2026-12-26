import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  owner: 'public',
  recentOnly: false,
  searches: [] as Array<{ date_from: string | null }>,
  embed: vi.fn(async () => [1, ...Array(1535).fill(0)] as number[]),
  rows: [] as unknown[],
  allowance: { ok: true } as { ok: true } | { ok: false; retryAfter: number },
}));

vi.mock('@/lib/api-auth', () => ({
  requireApiKey: vi.fn(async () => ({ ok: true, keyId: 'k', owner: mocks.owner, limits: { briefsPerDay: 50, recentOnly: mocks.recentOnly } })),
}));
vi.mock('@/lib/api-limits', async (original) => ({
  ...(await original<typeof import('@/lib/api-limits')>()),
  countBrief: vi.fn(async () => mocks.allowance),
}));
vi.mock('@/lib/embeddings', () => ({ generateEmbedding: mocks.embed }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: async (_name: string, args: { date_from: string | null }) => {
      mocks.searches.push(args);
      return { data: mocks.rows, error: null };
    },
    from: () => {
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        gte: () => chain,
        in: () => chain,
        eq: () => chain,
        then: (resolve: (v: unknown) => void) => resolve({ data: mocks.rows, error: null }),
      };
      return chain;
    },
  }),
}));

import { POST } from './route';

const ask = () =>
  POST(new Request('http://x/api/v1/brief', { method: 'POST', body: JSON.stringify({ query: 'Roblox this week' }) }));

beforeEach(() => {
  mocks.embed.mockClear();
  mocks.rows = [];
  mocks.recentOnly = false;
  mocks.searches = [];
  mocks.allowance = { ok: true };
  delete process.env.GOOGLE_AI_API_KEY;
});

describe('POST /api/v1/brief', () => {
  it('refuses the public demo key before spending anything', async () => {
    mocks.owner = 'public';
    const res = await ask();
    expect(res.status).toBe(403);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it('answers 429 once the daily briefs are used, before spending anything', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    mocks.allowance = { ok: false, retryAfter: 3600 };
    const res = await ask();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('3600');
    expect((await res.json()).error).toMatch(/50 briefs/);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it('answers a personal key', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const res = await ask();
    expect(res.status).toBe(200);
    expect(mocks.embed).toHaveBeenCalledTimes(1);
  });

  it('holds a plan with recent stories only to the last 7 days, and says so', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const send = () => POST(new Request('http://x/api/v1/brief', { method: 'POST', body: JSON.stringify({ query: 'Roblox', date_from: '2020-01-01' }) }));
    expect(await (await send()).json()).not.toHaveProperty('notice');
    expect(mocks.searches[0].date_from).toBe('2020-01-01');
    mocks.recentOnly = true;
    mocks.searches = [];
    expect((await (await send()).json()).notice).toMatch(/last 7 days/);
    expect(mocks.searches).not.toHaveLength(0);
    for (const s of mocks.searches) expect(Date.now() - Date.parse(s.date_from!)).toBeLessThan(7.01 * 86_400_000);
  });

  it('says plainly when no items match, without a model call', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const res = await ask();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ status: 'no_match', sources: [], closest: [] });
    expect(json.brief).toMatch(/nothing close to this question/);
  });

  it('answers 400 for a date_from that is not a date, before spending anything', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const res = await POST(new Request('http://x/api/v1/brief', { method: 'POST', body: JSON.stringify({ query: 'q', date_from: 'last week' }) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/date_from must be an ISO date/);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it('returns an error status, not an error dressed as a brief, when the model is unavailable', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    mocks.rows = [{ id: 'c1', title: 'Roblox raises guidance', body: 'x', url: 'https://e.com', published_at: null, signals: [], similarity: 0.7 }];
    const res = await ask();
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json).not.toHaveProperty('brief');
    expect(json.error).toMatch(/unavailable/);
  });

  it('explains the expected body when query is missing', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const res = await POST(new Request('http://x/api/v1/brief', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('{"query":');
  });

  it('answers 400 for a limit that is not a whole number of at least 1', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    for (const limit of [0, -2, 2.5, 'ten']) {
      const res = await POST(new Request('http://x/api/v1/brief', { method: 'POST', body: JSON.stringify({ query: 'q', limit }) }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/limit must be a whole number of at least 1/);
    }
  });

  it('refuses a field it does not know, or a bad date, before counting or spending anything', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    mocks.allowance = { ok: false, retryAfter: 3600 };
    const send = (body: unknown) => POST(new Request('http://x/api/v1/brief', { method: 'POST', body: JSON.stringify(body) }));
    for (const [body, error] of [
      [{ query: 'q', company: 'Roblox' }, /"company".*Use entity/],
      [{ query: 'q', date_from: 'lastweek' }, /date_from/],
      [null, /JSON object/],
    ] as const) {
      const res = await send(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(error);
    }
  });
});
