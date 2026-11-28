import { isHttpsUrl, normalizeUrl, sha256, titleHash } from "../utils/url.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { NormalizedArticle, RawArticle } from "./types.js";

/**
 * Validates and normalises a raw feed item. Returns null for unusable items
 * (no title, invalid URL, non-http scheme).
 */
export function normalizeArticle(raw: RawArticle): NormalizedArticle | null {
  const title = stripHtml(raw.title ?? "").replace(/\s+/g, " ").trim();
  if (!title) return null;

  const normalizedUrl = normalizeUrl(raw.url ?? "");
  if (!normalizedUrl) return null;

  const description = raw.description ? truncate(stripHtml(raw.description), 4000) : "";
  const imageUrl = isHttpsUrl(raw.imageUrl) ? raw.imageUrl : null;

  let publishedAt: Date | null = raw.publishedAt ?? null;
  if (publishedAt && Number.isNaN(publishedAt.getTime())) publishedAt = null;
  // Reject timestamps far in the future (broken feeds).
  if (publishedAt && publishedAt.getTime() > Date.now() + 24 * 3600_000) publishedAt = null;

  return {
    url: raw.url.trim(),
    normalizedUrl,
    urlHash: sha256(normalizedUrl),
    contentHash: titleHash(title),
    guid: raw.guid?.trim() || null,
    title: truncate(title, 500),
    description: description || null,
    imageUrl,
    publishedAt,
  };
}
