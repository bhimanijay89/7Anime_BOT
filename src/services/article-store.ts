
import { Prisma, getPrisma } from "../database/prisma.js";
import type { NormalizedArticle } from "../ingestion/types.js";
import type { AiAnalysis } from "../ai/schemas.js";

/** Minimal article shape the pipeline needs. */
export interface PendingArticle {
  id: string;
  title: string;
  description: string | null;
  url: string;
  publishedAt: Date | null;
  retryCount: number;
  sourceName: string;
}

/**
 * Persistence boundary for the processing pipeline.
 * Tests use an in-memory fake; production uses Prisma.
 */
export interface ArticleStore {
  insertIfNew(
    sourceId: string,
    article: NormalizedArticle,
  ): Promise<"inserted" | "duplicate">;

  claimForProcessing(limit: number, now: Date): Promise<PendingArticle[]>;

  markReady(id: string, ai: AiAnalysis, model: string): Promise<void>;

  markRejected(
    id: string,
    reason: string,
    ai?: AiAnalysis,
    model?: string,
  ): Promise<void>;

  scheduleRetry(
    id: string,
    retryCount: number,
    nextAttemptAt: Date,
    error: string,
  ): Promise<void>;

  /** Releases unprocessed claimed articles after a rate-limit error. */
  releaseForRetry(
    articles: PendingArticle[],
    nextAttemptAt: Date,
    error: string,
  ): Promise<void>;

  markFailed(id: string, retryCount: number, error: string): Promise<void>;

  recoverStuck(olderThan: Date): Promise<number>;
}

export class PrismaArticleStore implements ArticleStore {
  async insertIfNew(
    sourceId: string,
    a: NormalizedArticle,
  ): Promise<"inserted" | "duplicate"> {
    const db = getPrisma();

    try {
      await db.newsArticle.create({
        data: {
          sourceId,
          url: a.url,
          normalizedUrl: a.normalizedUrl,
          urlHash: a.urlHash,
          contentHash: a.contentHash,
          guid: a.guid,
          title: a.title,
          description: a.description,
          imageUrl: a.imageUrl,
          publishedAt: a.publishedAt,
        },
      });

      return "inserted";
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        return "duplicate";
      }

      throw err;
    }
  }

  async claimForProcessing(
    limit: number,
    now: Date,
  ): Promise<PendingArticle[]> {
    const db = getPrisma();

    const candidates = await db.newsArticle.findMany({
      where: {
        status: "DISCOVERED",
        nextAttemptAt: { lte: now },
      },
      orderBy: [
        { publishedAt: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: limit,
      include: {
        source: { select: { name: true } },
      },
    });

    const claimed: PendingArticle[] = [];

    for (const c of candidates) {
      const res = await db.newsArticle.updateMany({
        where: {
          id: c.id,
          status: "DISCOVERED",
        },
        data: {
          status: "PROCESSING",
        },
      });

      if (res.count === 1) {
        claimed.push({
          id: c.id,
          title: c.title,
          description: c.description,
          url: c.url,
          publishedAt: c.publishedAt,
          retryCount: c.retryCount,
          sourceName: c.source.name,
        });
      }
    }

    return claimed;
  }

  async markReady(
    id: string,
    ai: AiAnalysis,
    model: string,
  ): Promise<void> {
    await getPrisma().newsArticle.update({
      where: { id },
      data: {
        status: "READY",
        isAnime: true,
        category: ai.category,
        importance: ai.importance,
        headline: ai.headline,
        summaryEn: ai.summaryEn,
        summaryHinglish: ai.summaryHinglish,
        tags: ai.tags,
        aiModel: model,
        processedAt: new Date(),
        lastError: null,
      },
    });
  }

  async markRejected(
    id: string,
    reason: string,
    ai?: AiAnalysis,
    model?: string,
  ): Promise<void> {
    await getPrisma().newsArticle.update({
      where: { id },
      data: {
        status: "REJECTED",
        rejectionReason: reason.slice(0, 500),
        isAnime: ai ? ai.isAnimeRelated : null,
        category: ai?.category ?? null,
        importance: ai?.importance ?? null,
        aiModel: model ?? null,
        processedAt: new Date(),
      },
    });
  }

  async scheduleRetry(
    id: string,
    retryCount: number,
    nextAttemptAt: Date,
    error: string,
  ): Promise<void> {
    await getPrisma().newsArticle.update({
      where: { id },
      data: {
        status: "DISCOVERED",
        retryCount,
        nextAttemptAt,
        lastError: error.slice(0, 1000),
      },
    });
  }

  /** Returns unprocessed claimed articles to DISCOVERED without increasing retries. */
  async releaseForRetry(
    articles: PendingArticle[],
    nextAttemptAt: Date,
    error: string,
  ): Promise<void> {
    if (articles.length === 0) return;

    const db = getPrisma();

    await db.$transaction(
      articles.map((article) =>
        db.newsArticle.updateMany({
          where: {
            id: article.id,
            status: "PROCESSING",
          },
          data: {
            status: "DISCOVERED",
            nextAttemptAt,
            lastError: error.slice(0, 1000),
          },
        }),
      ),
    );
  }

  async markFailed(
    id: string,
    retryCount: number,
    error: string,
  ): Promise<void> {
    await getPrisma().newsArticle.update({
      where: { id },
      data: {
        status: "FAILED",
        retryCount,
        lastError: error.slice(0, 1000),
      },
    });
  }

  async recoverStuck(olderThan: Date): Promise<number> {
    const res = await getPrisma().newsArticle.updateMany({
      where: {
        status: "PROCESSING",
        updatedAt: { lt: olderThan },
      },
      data: {
        status: "DISCOVERED",
      },
    });

    return res.count;
  }
}
