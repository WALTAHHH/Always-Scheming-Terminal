/**
 * What the feed sends to the browser for each item: every content column except
 * `embedding`, which is about 20 KB per item and only used on the server.
 * The home page and /api/feed share it, so both give items the same shape.
 */
export const FEED_ITEM_SELECT =
  "id, source_id, external_id, title, body, url, author, published_at, ingested_at, tags, content_type, signals_extracted_at, importance_score, origin_cluster_id, sources!inner(name, url, source_type, active)";
