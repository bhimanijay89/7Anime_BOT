
import { logger, safeErrorMessage } from "../utils/logger.js";
import { computeBackoffMs, sleep } from "../utils/retry.js";
import { getGeminiRetryInfo } from "../ai/gemini-errors.js";
import type { Summarizer } from "../ai/summarizer.js";
import { evaluateRelevance } from "../ai/relevance.js";
import type { Importance } from "../ai/schemas.js";
import type { ArticleStore, PendingArticle } from "../services/article-store.js";
import { isStale } from "./eligibility.js";

export interface ProcessOptions {
  batchSize: number;
  maxRetries: number;
  maxAgeHours: number;
  minConfidence: number;
  minImportance: Importance;
  /** Delay between AI calls to stay under provider rate limits. */
  delayMs?: number;
  now?: () => Date;
}

export interface ProcessSummary {
  claimed: number;
  accepted: number;
  rejected: number;
  retried: number;
  failed: number;
}

export async function processPendingArticles(
  store: ArticleStore,
  summarizer: Summarizer,
  opts: ProcessOptions,
): Promise<ProcessSummary> {
  const now = opts.now ?? (() => new Date());

  const summary: ProcessSummary = {
    claimed: 0,
    accepted: 0,
    rejected: 0,
    retried: 0,
    failed: 0,
  };

  const batch = await store.claimForProcessing(opts.batchSize, now());
  summary.claimed = batch.length;

  for (let index = 0; index < batch.length; index++) {
    const article = batch[index]!;

    try {
      if (isStale(article.publishedAt, opts.maxAgeHours, now())) {
        await store.markRejected(
          article.id,
          `Older than ${opts.maxAgeHours}h; skipped`,
        );

        summary.rejected++;
        logger.info({ url: article.url }, "Article skipped: too old");
        continue;
      }

      const ai = await summarizer.analyze({
        title: article.title,
        description: article.description,
        sourceName: article.sourceName,
      });

      const decision = evaluateRelevance(ai, {
        minConfidence: opts.minConfidence,
        minImportance: opts.minImportance,
      });

      if (decision.accepted) {
        await store.markReady(article.id, ai, summarizer.model);
        summary.accepted++;

        logger.info(
          {
            url: article.url,
            category: ai.category,
            importance: ai.importance,
          },
          "Article accepted by AI",
        );
      } else {
        await store.markRejected(
          article.id,
          decision.reason,
          ai,
          summarizer.model,
        );

        summary.rejected++;

        logger.info(
          { url: article.url, reason: decision.reason },
          "Article rejected",
        );
      }
    } catch (err) {
      const message = safeErrorMessage(err);
      const attempt = article.retryCount + 1;
      const retryInfo = getGeminiRetryInfo(err);

      if (attempt >= opts.maxRetries) {
        await store.markFailed(article.id, attempt, message);
        summary.failed++;

        logger.error(
          { url: article.url, attempt, err: message },
          "Article failed permanently",
        );
      } else {
        const backoffMs = computeBackoffMs(attempt);

        const retryDelayMs = Math.max(
          backoffMs,
          retryInfo.retryDelayMs ?? 0,
        );

        const next = new Date(now().getTime() + retryDelayMs);

        await store.scheduleRetry(
          article.id,
          attempt,
          next,
          message,
        );

        summary.retried++;

        logger.warn(
          {
            url: article.url,
            attempt,
            nextAttemptAt: next.toISOString(),
            retryDelayMs,
            rateLimited: retryInfo.isRateLimited,
            err: message,
          },
          "AI processing failed; will retry",
        );

        if (retryInfo.isRateLimited) {
          const remaining = batch.slice(index + 1);

          if (remaining.length > 0) {
            await store.releaseForRetry(
              remaining,
              next,
              message,
            );

            summary.retried += remaining.length;

            logger.warn(
              {
                releasedArticles: remaining.length,
                nextAttemptAt: next.toISOString(),
              },
              "Remaining batch released after Gemini rate limit",
            );
          }

          break;
        }
      }
    }

    if (opts.delayMs && index < batch.length - 1) {
      await sleep(opts.delayMs);
    }
  }

  return summary;
}
