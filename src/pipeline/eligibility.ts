import type { Importance } from "../ai/schemas.js";

const RANK: Record<Importance, number> = { low: 0, medium: 1, high: 2 };

export function isStale(publishedAt: Date | null, maxAgeHours: number, now = new Date()): boolean {
  if (!publishedAt) return false; // unknown date: let the AI/relevance decide
  return now.getTime() - publishedAt.getTime() > maxAgeHours * 3600_000;
}

export interface PublishCandidate {
  status: string;
  importance: string | null;
  headline: string | null;
  summaryEn: string | null;
  summaryHinglish: string | null;
  publishedAt: Date | null;
}

/** Whether a READY article may be posted to a guild right now. Pure function. */
export function isEligibleForPublish(
  article: PublishCandidate,
  opts: { paused: boolean; hasChannel: boolean; minImportance: Importance; maxAgeHours: number; now?: Date },
): boolean {
  if (opts.paused || !opts.hasChannel) return false;
  if (article.status !== "READY") return false;
  if (!article.headline || !article.summaryEn || !article.summaryHinglish) return false;
  const imp = (article.importance ?? "low") as Importance;
  if ((RANK[imp] ?? 0) < RANK[opts.minImportance]) return false;
  if (isStale(article.publishedAt, opts.maxAgeHours, opts.now)) return false;
  return true;
}
