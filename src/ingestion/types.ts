/** Raw, unvalidated article as produced by a source adapter. */
export interface RawArticle {
  url: string;
  title: string;
  description?: string | undefined;
  imageUrl?: string | undefined;
  publishedAt?: Date | undefined;
  guid?: string | undefined;
}

export interface SourceRef {
  id: string;
  name: string;
  url: string;
}

/**
 * Adapter contract. RSS is implemented; implement this interface (and register it in
 * `adapters` in fetcher.ts) to add a JSON news API in the future.
 */
export interface NewsSourceAdapter {
  readonly type: string;
  fetchItems(source: SourceRef): Promise<RawArticle[]>;
}

/** Validated, deduplication-ready article. */
export interface NormalizedArticle {
  url: string;
  normalizedUrl: string;
  urlHash: string;
  contentHash: string;
  guid: string | null;
  title: string;
  description: string | null;
  imageUrl: string | null;
  publishedAt: Date | null;
}
