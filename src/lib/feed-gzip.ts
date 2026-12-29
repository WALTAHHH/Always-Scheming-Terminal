import { gunzipSync } from "node:zlib";

/**
 * Some feeds (Google DeepMind's blog, at times) send a gzipped body that was
 * not asked for. rss-parser does not unzip it and fails on the first byte.
 */
export function isGzipParseError(err: unknown): boolean {
  return err instanceof Error && /^Non-whitespace before first tag\.[\s\S]*Char: \u001f/.test(err.message);
}

/** Reads a feed's text, unzipped whether or not the server labels it as gzip. */
export async function readFeedText(url: string, headers: Record<string, string>, timeoutMs: number): Promise<string> {
  // fetch unzips a body that has a content-encoding header.
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Status code ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const zipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return (zipped ? gunzipSync(bytes) : bytes).toString("utf8");
}
