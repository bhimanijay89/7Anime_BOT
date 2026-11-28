import type { AiAnalysis, Importance } from "./schemas.js";

const RANK: Record<Importance, number> = { low: 0, medium: 1, high: 2 };

export interface RelevanceDecision {
  accepted: boolean;
  reason: string;
}

/** Decides whether AI output is good enough to publish. Pure function. */
export function evaluateRelevance(
  ai: AiAnalysis,
  opts: { minConfidence: number; minImportance: Importance },
): RelevanceDecision {
  if (!ai.isAnimeRelated) {
    return { accepted: false, reason: ai.rejectionReason.trim() || "Not anime related" };
  }
  if (ai.confidence < opts.minConfidence) {
    return { accepted: false, reason: `Low relevance confidence (${ai.confidence.toFixed(2)} < ${opts.minConfidence})` };
  }
  if (RANK[ai.importance] < RANK[opts.minImportance]) {
    return { accepted: false, reason: `Importance ${ai.importance} below minimum ${opts.minImportance}` };
  }
  return { accepted: true, reason: "" };
}

/** Removes links and mass-mention triggers from model-generated text (defence in depth). */
export function sanitizeAiText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/discord(?:app)?\.(?:gg|com\/invite)\/\S+/gi, "")
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .replace(/<@[!&]?\d+>/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function sanitizeAnalysis(ai: AiAnalysis): AiAnalysis {
  return {
    ...ai,
    headline: sanitizeAiText(ai.headline),
    summaryEn: sanitizeAiText(ai.summaryEn),
    summaryHinglish: sanitizeAiText(ai.summaryHinglish),
    tags: ai.tags.map((t) => sanitizeAiText(t).replace(/^#/, "")).filter(Boolean),
  };
}
