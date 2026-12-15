/**
 * Gemini gemini-embedding-001, truncated to 1536 dimensions.
 * Fire-and-forget safe — returns [] on any failure.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    console.warn('[embeddings] GOOGLE_AI_API_KEY not set');
    return [];
  }
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: { parts: [{ text }] }, outputDimensionality: 1536 }),
        signal: controller.signal,
      }
    );
    clearTimeout(tid);
    if (!res.ok) {
      console.warn(`[embeddings] API error ${res.status}`);
      return [];
    }
    const data = await res.json();
    return data.embedding?.values ?? [];
  } catch (err) {
    console.warn('[embeddings] failed:', err);
    return [];
  }
}

export const EMBEDDING_DIMENSIONS = 1536;
const BATCH_LIMIT = 100; // Gemini batchEmbedContents accepts up to 100 requests per call

/** Text embedded for a content row: title and body, capped at 8000 characters. */
export function embeddingText(title: string, body: string | null): string {
  return `${title} ${body ?? ''}`.trim().slice(0, 8000);
}

/** pgvector literal, e.g. '[0.1,0.2]'. */
export function toVectorLiteral(values: number[]): string {
  return `[${values.join(',')}]`;
}

/**
 * Embed many texts in one Gemini call per 100. Returns one entry per input,
 * in order; an entry is [] when that text could not be embedded.
 */
export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const out: number[][] = texts.map(() => []);
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey || texts.length === 0) return out;

  for (let start = 0; start < texts.length; start += BATCH_LIMIT) {
    const chunk = texts.slice(start, start + BATCH_LIMIT);
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: chunk.map((text) => ({
              model: 'models/gemini-embedding-001',
              content: { parts: [{ text }] },
              outputDimensionality: EMBEDDING_DIMENSIONS,
            })),
          }),
          signal: controller.signal,
        }
      );
      clearTimeout(tid);
      if (!res.ok) {
        console.warn(`[embeddings] batch API error ${res.status}`);
        continue;
      }
      const data = await res.json();
      const embeddings: Array<{ values?: number[] }> = data.embeddings ?? [];
      embeddings.forEach((e, i) => {
        if (Array.isArray(e.values) && e.values.length === EMBEDDING_DIMENSIONS) out[start + i] = e.values;
      });
    } catch (err) {
      console.warn('[embeddings] batch failed:', err);
    }
  }
  return out;
}

interface EmbeddingWriter {
  from(table: 'content'): {
    update(values: { embedding: string }): { eq(column: 'id', value: string): PromiseLike<{ error: { message: string } | null }> };
  };
}

/**
 * Embed newly ingested content rows and store the vectors, so `ast_brief`
 * vector search can find them. Never throws; returns how many rows were stored.
 */
export async function embedContentRows(
  supabase: EmbeddingWriter,
  rows: Array<{ id: string; title: string; body: string | null }>
): Promise<number> {
  const usable = rows.filter((r) => embeddingText(r.title, r.body).length > 0);
  if (usable.length === 0) return 0;
  const vectors = await generateEmbeddings(usable.map((r) => embeddingText(r.title, r.body)));
  const writes = usable.map(async (row, i) => {
    if (vectors[i].length === 0) return false;
    try {
      const { error } = await supabase.from('content').update({ embedding: toVectorLiteral(vectors[i]) }).eq('id', row.id);
      if (error) console.warn(`[embeddings] store failed for ${row.id}: ${error.message}`);
      return !error;
    } catch (err) {
      console.warn(`[embeddings] store failed for ${row.id}:`, err);
      return false;
    }
  });
  return (await Promise.all(writes)).filter(Boolean).length;
}
