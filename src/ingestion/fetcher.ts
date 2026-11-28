import { getPrisma } from "../database/prisma.js";
import { logger, safeErrorMessage } from "../utils/logger.js";
import { sleep } from "../utils/retry.js";
import type { ArticleStore } from "../services/article-store.js";
import { normalizeArticle } from "./normalizer.js";
import { RssAdapter } from "./rss.adapter.js";
import { recordFetchFailure, recordFetchSuccess } from "./source-manager.js";
import type { NewsSourceAdapter, RawArticle, SourceRef } from "./types.js";

/** Register new adapters here (e.g. a JSON news API) keyed by NewsSource.type. */
export const adapters: Record<string, NewsSourceAdapter> = { RSS: new RssAdapter() };

const MAX_ITEMS_PER_SOURCE = 30;
const DELAY_BETWEEN_SOURCES_MS = 1000;

export interface IngestResult {
  discovered: number;
  duplicates: number;
  invalid: number;
}

/** Normalises items and stores the new ones. Duplicates are detected by unique URL hash. */
export async function ingestItems(store: ArticleStore, sourceId: string, items: RawArticle[]): Promise<IngestResult> {
  const result: IngestResult = { discovered: 0, duplicates: 0, invalid: 0 };
  const seenInBatch = new Set<string>();
  for (const raw of items.slice(0, MAX_ITEMS_PER_SOURCE)) {
    const article = normalizeArticle(raw);
    if (!article) {
      result.invalid++;
      continue;
    }
    if (seenInBatch.has(article.urlHash)) {
      result.duplicates++;
      continue;
    }
    seenInBatch.add(article.urlHash);
    const outcome = await store.insertIfNew(sourceId, article);
    if (outcome === "inserted") {
      result.discovered++;
      logger.debug({ url: article.normalizedUrl }, "Article discovered");
    } else {
      result.duplicates++;
      logger.debug({ url: article.normalizedUrl }, "Duplicate article skipped");
    }
  }
  return result;
}

export interface FetchSummary extends IngestResult {
  sources: number;
  failedSources: number;
}

/** Fetches all enabled sources sequentially (polite to publishers). One failing feed never stops the rest. */
export async function fetchAllSources(store: ArticleStore): Promise<FetchSummary> {
  const sources = await getPrisma().newsSource.findMany({ where: { enabled: true }, orderBy: { name: "asc" } });
  const total: FetchSummary = { sources: sources.length, failedSources: 0, discovered: 0, duplicates: 0, invalid: 0 };

  for (const [i, s] of sources.entries()) {
    if (i > 0) await sleep(DELAY_BETWEEN_SOURCES_MS);
    const adapter = adapters[s.type];
    const ref: SourceRef = { id: s.id, name: s.name, url: s.url };
    if (!adapter) {
      logger.warn({ source: s.name, type: s.type }, "No adapter registered for source type");
      continue;
    }
    try {
      const items = await adapter.fetchItems(ref);
      const r = await ingestItems(store, s.id, items);
      total.discovered += r.discovered;
      total.duplicates += r.duplicates;
      total.invalid += r.invalid;
      await recordFetchSuccess(s.id);
      logger.info({ source: s.name, items: items.length, ...r }, "Feed fetched");
    } catch (err) {
      total.failedSources++;
      const message = safeErrorMessage(err);
      logger.warn({ source: s.name, err: message }, "Feed fetch failed (will retry next cycle)");
      await recordFetchFailure(s.id, message).catch((e) => logger.error({ err: safeErrorMessage(e) }, "Could not record fetch failure"));
    }
  }
  logger.info(total, "Fetch phase complete");
  return total;
}
