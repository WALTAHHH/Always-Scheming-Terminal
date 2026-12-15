import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { embedContentRows, generateEmbeddings, embeddingText, toVectorLiteral, EMBEDDING_DIMENSIONS } from './embeddings';

const vec = (n: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, () => n);

function fakeSupabase() {
  const updates: Array<{ id: string; embedding: string }> = [];
  const client = {
    from: () => ({
      update: (values: { embedding: string }) => ({
        eq: async (_col: 'id', id: string) => {
          updates.push({ id, embedding: values.embedding });
          return { error: null };
        },
      }),
    }),
  };
  return { client, updates };
}

describe('embeddings', () => {
  beforeEach(() => {
    process.env.GOOGLE_AI_API_KEY = 'test-key';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GOOGLE_AI_API_KEY;
  });

  it('builds text and vector literals', () => {
    expect(embeddingText('Title', null)).toBe('Title');
    expect(embeddingText('Title', 'Body')).toBe('Title Body');
    expect(toVectorLiteral([0.1, -2])).toBe('[0.1,-2]');
  });

  it('stores a vector for each newly ingested row', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ embeddings: body.requests.map((_: unknown, i: number) => ({ values: vec(i) })) }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { client, updates } = fakeSupabase();

    const stored = await embedContentRows(client, [
      { id: 'a', title: 'Roblox earnings', body: 'Bookings up' },
      { id: 'b', title: 'Unity layoffs', body: null },
    ]);

    expect(stored).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(':batchEmbedContents');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sent.requests[0]).toEqual({
      model: 'models/gemini-embedding-001',
      content: { parts: [{ text: 'Roblox earnings Bookings up' }] },
      outputDimensionality: EMBEDDING_DIMENSIONS,
    });
    expect(updates.map((u) => u.id)).toEqual(['a', 'b']);
    expect(updates[1].embedding.startsWith('[1,1,')).toBe(true);
  });

  it('splits more than 100 texts into several calls', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ embeddings: body.requests.map(() => ({ values: vec(1) })) }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const out = await generateEmbeddings(Array.from({ length: 150 }, (_, i) => `t${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out.filter((v) => v.length === EMBEDDING_DIMENSIONS)).toHaveLength(150);
  });

  it('stores nothing and does not throw when the API fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { client, updates } = fakeSupabase();
    const stored = await embedContentRows(client, [{ id: 'a', title: 'x', body: null }]);
    expect(stored).toBe(0);
    expect(updates).toHaveLength(0);
  });

  it('skips vectors of the wrong size', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ embeddings: [{ values: [1, 2, 3] }] }))));
    const out = await generateEmbeddings(['x']);
    expect(out).toEqual([[]]);
  });

  it('does nothing without an API key', async () => {
    delete process.env.GOOGLE_AI_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await generateEmbeddings(['x'])).toEqual([[]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
