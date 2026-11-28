import type { Client } from "discord.js";
import { getEnv } from "../config/env.js";
import { logger, safeErrorMessage } from "../utils/logger.js";
import { fetchAllSources } from "../ingestion/fetcher.js";
import { GeminiSummarizer } from "../ai/summarizer.js";
import { DiscordSender } from "../bot/publisher.js";
import { PrismaArticleStore } from "../services/article-store.js";
import { acquireLock, releaseLock, renewLock, type LockResult } from "../services/lock.js";
import { processPendingArticles } from "./process-news.js";
import { publishReadyArticles } from "./publish-news.js";

export const CYCLE_LOCK_KEY = "animepulse:fetch-cycle";
const LOCK_TTL_MS = 5 * 60_000; // short TTL + heartbeat => crashed holders free the lock quickly
const HEARTBEAT_MS = 60_000;

export type CycleOutcome =
  | { ran: true; summary: Record<string, unknown> }
  | { ran: false; reason: "lock-held"; heldUntil: Date | null }
  | { ran: false; reason: "error"; error: string };

/** One full cycle: fetch -> AI process -> publish, guarded by a DB lock so instances never overlap. */
export async function runCycle(client: Client): Promise<CycleOutcome> {
  const env = getEnv();
  const lock: LockResult = await acquireLock(CYCLE_LOCK_KEY, LOCK_TTL_MS);
  if (!lock.acquired) {
    logger.info({ heldUntil: lock.heldUntil }, "Cycle skipped: another run holds the lock");
    return { ran: false, reason: "lock-held", heldUntil: lock.heldUntil };
  }
  const heartbeat = setInterval(() => {
    renewLock(lock.handle, LOCK_TTL_MS).catch((e) => logger.warn({ err: safeErrorMessage(e) }, "Lock heartbeat failed"));
  }, HEARTBEAT_MS);

  const started = Date.now();
  logger.info("Fetch cycle started");
  try {
    const store = new PrismaArticleStore();
    const fetched = await fetchAllSources(store);
    const processed = await processPendingArticles(store, new GeminiSummarizer(), {
      batchSize: env.MAX_AI_PER_CYCLE,
      maxRetries: env.MAX_ARTICLE_RETRIES,
      maxAgeHours: env.MAX_ARTICLE_AGE_HOURS,
      minConfidence: env.MIN_AI_CONFIDENCE,
      minImportance: env.MIN_IMPORTANCE,
      delayMs: 15_000,
    });
    const published = await publishReadyArticles(new DiscordSender(client), {
      maxPerCycle: env.MAX_PUBLISH_PER_CYCLE,
      minImportance: env.MIN_IMPORTANCE,
      maxAgeHours: env.MAX_ARTICLE_AGE_HOURS,
      delayMs: 1500,
    });
    const summary = { fetched, processed, published, durationMs: Date.now() - started };
    await releaseLock(lock.handle, { ok: true, result: JSON.parse(JSON.stringify(summary)) });
    logger.info(summary, "Fetch cycle complete");
    return { ran: true, summary };
  } catch (err) {
    const error = safeErrorMessage(err);
    logger.error({ err: error }, "Fetch cycle failed");
    await releaseLock(lock.handle, { ok: false, error }).catch(() => undefined);
    return { ran: false, reason: "error", error };
  } finally {
    clearInterval(heartbeat);
  }
}
