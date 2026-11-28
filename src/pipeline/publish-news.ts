import { getPrisma } from "../database/prisma.js";
import { logger, safeErrorMessage } from "../utils/logger.js";
import { sleep } from "../utils/retry.js";
import type { Importance } from "../ai/schemas.js";
import { PublishError, type MessageSender } from "../bot/publisher.js";
import type { EmbedArticle } from "../bot/embeds.js";
import { listActiveGuilds } from "../services/settings.js";
import { isEligibleForPublish } from "./eligibility.js";

export interface PublishOptions {
  maxPerCycle: number;
  minImportance: Importance;
  maxAgeHours: number;
  maxAttempts?: number;
  delayMs?: number;
}

export interface PublishSummary {
  published: number;
  failed: number;
  deferred: number;
  recovered: number;
}

type ArticleRow = {
  url: string; headline: string | null; title: string; summaryEn: string | null; summaryHinglish: string | null;
  category: string | null; importance: string | null; imageUrl: string | null; publishedAt: Date | null;
  source: { name: string };
};

const toEmbedArticle = (a: ArticleRow): EmbedArticle => ({
  url: a.url, headline: a.headline, title: a.title, summaryEn: a.summaryEn, summaryHinglish: a.summaryHinglish,
  category: a.category, importance: a.importance, imageUrl: a.imageUrl, publishedAt: a.publishedAt, sourceName: a.source.name,
});

/**
 * Discord send + DB commit cannot be atomic. We use a recoverable state machine:
 *   PENDING --(claim, CAS)--> SENDING --(Discord OK)--> PUBLISHED
 * A crash while SENDING is ambiguous (message may or may not exist). On recovery we scan the
 * channel's recent history for an embed with the article URL: found => PUBLISHED, else => PENDING.
 * Limitation: if the message is older than the last 50 messages or the bot lacks Read Message History,
 * a rare duplicate is possible (never a lost article).
 */
export async function recoverStaleSending(sender: MessageSender, olderThanMs = 2 * 60_000): Promise<number> {
  const db = getPrisma();
  const stale = await db.publishedNews.findMany({
    where: { status: "SENDING", updatedAt: { lt: new Date(Date.now() - olderThanMs) } },
    include: { article: { include: { source: { select: { name: true } } } } },
  });
  let recovered = 0;
  for (const row of stale) {
    const existing = await sender.findExisting(row.channelId, toEmbedArticle(row.article));
    if (existing) {
      await db.publishedNews.update({ where: { id: row.id }, data: { status: "PUBLISHED", messageId: existing, publishedAt: new Date() } });
      logger.info({ url: row.article.url }, "Recovered ambiguous send: message already exists");
    } else {
      await db.publishedNews.update({ where: { id: row.id }, data: { status: "PENDING" } });
      logger.info({ url: row.article.url }, "Recovered ambiguous send: re-queued for publishing");
    }
    recovered++;
  }
  return recovered;
}

export async function publishReadyArticles(sender: MessageSender, opts: PublishOptions): Promise<PublishSummary> {
  const db = getPrisma();
  const maxAttempts = opts.maxAttempts ?? 5;
  const summary: PublishSummary = { published: 0, failed: 0, deferred: 0, recovered: 0 };

  summary.recovered = await recoverStaleSending(sender);
  const guilds = await listActiveGuilds();

  for (const { guildId, channelId } of guilds) {
    // 1) Reserve rows. The unique (articleId, guildId, channelId) constraint guarantees no double publish.
    const candidates = await db.newsArticle.findMany({
      where: { status: "READY", published: { none: { guildId, channelId } } },
      orderBy: { publishedAt: { sort: "asc", nulls: "last" } },
      take: opts.maxPerCycle * 3,
    });
    const eligible = candidates.filter((a) =>
      isEligibleForPublish(a, { paused: false, hasChannel: true, minImportance: opts.minImportance, maxAgeHours: opts.maxAgeHours }),
    );
    if (eligible.length > 0) {
      await db.publishedNews.createMany({
        data: eligible.map((a) => ({ articleId: a.id, guildId, channelId })),
        skipDuplicates: true,
      });
    }

    // 2) Send PENDING rows (new + retries), oldest first.
    const pending = await db.publishedNews.findMany({
      where: { guildId, channelId, status: "PENDING", attempts: { lt: maxAttempts } },
      include: { article: { include: { source: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
      take: opts.maxPerCycle,
    });
    summary.deferred += Math.max(0, eligible.length - pending.length);

    for (const row of pending) {
      const claim = await db.publishedNews.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "SENDING", attempts: { increment: 1 } },
      });
      if (claim.count !== 1) continue; // another worker took it

      try {
        const { messageId } = await sender.send(channelId, toEmbedArticle(row.article));
        await db.publishedNews.update({
          where: { id: row.id },
          data: { status: "PUBLISHED", messageId, publishedAt: new Date(), lastError: null },
        });
        summary.published++;
        logger.info({ url: row.article.url, guildId, channelId, messageId }, "Article published");
      } catch (err) {
        const permanent = err instanceof PublishError && err.permanent;
        const attempts = row.attempts + 1;
        const exhausted = attempts >= maxAttempts;
        const message = safeErrorMessage(err);
        await db.publishedNews.update({
          where: { id: row.id },
          data: { status: permanent || exhausted ? "FAILED" : "PENDING", lastError: message },
        });
        summary.failed++;
        logger.error({ url: row.article.url, guildId, channelId, attempts, permanent, err: message }, "Publishing failed");
        if (permanent) break; // channel unusable: stop hammering it this cycle
      }
      if (opts.delayMs) await sleep(opts.delayMs);
    }
  }
  return summary;
}
