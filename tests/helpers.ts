
import type { AiAnalysis } from "../src/ai/schemas.js";
import type { ArticleStore, PendingArticle } from "../src/services/article-store.js";
import type { NormalizedArticle } from "../src/ingestion/types.js";

export const validAi = (over: Partial<AiAnalysis> = {}): AiAnalysis => ({
  isAnimeRelated: true,
  confidence: 0.95,
  rejectionReason: "",
  category: "Anime Sequel",
  importance: "high",
  headline: "Frieren Season 2 Announced",
  summaryEn: "A second season of Frieren has been announced.",
  summaryHinglish: "Frieren ka doosra season announce ho gaya hai.",
  tags: ["Frieren"],
  ...over,
});

interface Row {
  id: string;
  sourceId: string;
  article: NormalizedArticle;
  status: "DISCOVERED" | "PROCESSING" | "READY" | "REJECTED" | "FAILED";
  retryCount: number;
  nextAttemptAt: Date;
  reason?: string;
  error?: string;
}

/** In-memory ArticleStore with the same semantics as the Prisma implementation. */
export class FakeArticleStore implements ArticleStore {
  rows = new Map<string, Row>();
  private seq = 0;

  async insertIfNew(sourceId: string, article: NormalizedArticle) {
    if (this.rows.has(article.urlHash)) return "duplicate" as const;

    this.rows.set(article.urlHash, {
      id: `a${++this.seq}`,
      sourceId,
      article,
      status: "DISCOVERED",
      retryCount: 0,
      nextAttemptAt: new Date(0),
    });

    return "inserted" as const;
  }

  private byId(id: string) {
    const r = [...this.rows.values()].find((x) => x.id === id);
    if (!r) throw new Error("not found");
    return r;
  }

  async claimForProcessing(
    limit: number,
    now: Date,
  ): Promise<PendingArticle[]> {
    const due = [...this.rows.values()]
      .filter((r) => r.status === "DISCOVERED" && r.nextAttemptAt <= now)
      .slice(0, limit);

    due.forEach((r) => (r.status = "PROCESSING"));

    return due.map((r) => ({
      id: r.id,
      title: r.article.title,
      description: r.article.description,
      url: r.article.url,
      publishedAt: r.article.publishedAt,
      retryCount: r.retryCount,
      sourceName: "Test Source",
    }));
  }

  async markReady(id: string) {
    this.byId(id).status = "READY";
  }

  async markRejected(id: string, reason: string) {
    const r = this.byId(id);
    r.status = "REJECTED";
    r.reason = reason;
  }

  async scheduleRetry(
    id: string,
    retryCount: number,
    next: Date,
    error: string,
  ) {
    Object.assign(this.byId(id), {
      status: "DISCOVERED",
      retryCount,
      nextAttemptAt: next,
      error,
    });
  }

  async releaseForRetry(
    articles: PendingArticle[],
    nextAttemptAt: Date,
    error: string,
  ) {
    for (const article of articles) {
      const row = this.byId(article.id);

      if (row.status !== "PROCESSING") continue;

      Object.assign(row, {
        status: "DISCOVERED",
        nextAttemptAt,
        error,
      });
    }
  }

  async markFailed(id: string, retryCount: number, error: string) {
    Object.assign(this.byId(id), {
      status: "FAILED",
      retryCount,
      error,
    });
  }

  async recoverStuck() {
    let n = 0;

    for (const r of this.rows.values()) {
      if (r.status === "PROCESSING") {
        r.status = "DISCOVERED";
        n++;
      }
    }

    return n;
  }
}
