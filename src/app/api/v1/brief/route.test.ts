import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ owner: 'public', embed: vi.fn(async () => [] as number[]) }));

vi.mock('@/lib/api-auth', () => ({
  requireApiKey: vi.fn(async () => ({ ok: true, keyId: 'k', owner: mocks.owner })),
}));
vi.mock('@/lib/embeddings', () => ({ generateEmbedding: mocks.embed }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        gte: () => chain,
        in: () => chain,
        eq: () => chain,
        then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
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
  delete process.env.GOOGLE_AI_API_KEY;
});

describe('POST /api/v1/brief', () => {
  it('refuses the public demo key before spending anything', async () => {
    mocks.owner = 'public';
    const res = await ask();
    expect(res.status).toBe(403);
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it('answers a personal key', async () => {
    mocks.owner = 'user:11111111-1111-1111-1111-111111111111';
    const res = await ask();
    expect(res.status).toBe(200);
    expect(mocks.embed).toHaveBeenCalledTimes(1);
  });
});
