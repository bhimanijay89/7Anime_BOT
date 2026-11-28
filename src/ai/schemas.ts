import { z } from "zod";

export const CATEGORIES = [
  "New Anime Announcement",
  "Anime Sequel",
  "Release Date",
  "Anime Trailer",
  "Cast Announcement",
  "Studio Announcement",
  "Anime Movie",
  "Industry News",
  "Other Relevant Anime News",
] as const;
export const IMPORTANCE_LEVELS = ["low", "medium", "high"] as const;

export type Category = (typeof CATEGORIES)[number];
export type Importance = (typeof IMPORTANCE_LEVELS)[number];

/** Strict validation of the model output (the model is never trusted to follow the schema). */
export const aiAnalysisSchema = z
  .object({
    isAnimeRelated: z.boolean(),
    confidence: z.number().min(0).max(1),
    rejectionReason: z.string().max(500),
    category: z.enum(CATEGORIES),
    importance: z.enum(IMPORTANCE_LEVELS),
    headline: z.string().max(200),
    summaryEn: z.string().max(900),
    summaryHinglish: z.string().max(900),
    tags: z.array(z.string().min(1).max(40)).max(8),
  })
  .superRefine((v, ctx) => {
    if (!v.isAnimeRelated) return;
    for (const key of ["headline", "summaryEn", "summaryHinglish"] as const) {
      if (v[key].trim().length < 5) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} must not be empty for accepted articles` });
      }
    }
  });

export type AiAnalysis = z.infer<typeof aiAnalysisSchema>;

/**
 * JSON Schema sent to the Gemini API for structured JSON output.
 * Hand-written for compatibility with Gemini's supported JSON Schema subset.
 * All fields are required, additionalProperties is false, and lengths
 * are enforced by Zod afterwards.
 */
export const AI_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "isAnimeRelated", "confidence", "rejectionReason", "category", "importance",
    "headline", "summaryEn", "summaryHinglish", "tags",
  ],
  properties: {
    isAnimeRelated: { type: "boolean", description: "True only if the article is genuinely about anime." },
    confidence: { type: "number", description: "0..1 confidence in the relevance decision." },
    rejectionReason: { type: "string", description: "Why it was rejected; empty string when accepted." },
    category: { type: "string", enum: [...CATEGORIES] },
    importance: { type: "string", enum: [...IMPORTANCE_LEVELS] },
    headline: { type: "string", description: "Short factual headline (max ~120 chars)." },
    summaryEn: { type: "string", description: "Concise English summary, 2-3 sentences, only facts from the source." },
    summaryHinglish: {
      type: "string",
      description: "Natural Hinglish (Hindi in Roman script mixed with English), same facts as summaryEn.",
    },
    tags: { type: "array", items: { type: "string" }, description: "Up to 8 anime-related tags." },
  },
} as const;
