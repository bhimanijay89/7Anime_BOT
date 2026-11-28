import Parser from "rss-parser";
import { getEnv } from "../config/env.js";
import { logger } from "../utils/logger.js";
import type { NewsSourceAdapter, RawArticle, SourceRef } from "./types.js";

type CustomItem = {
  "media:content"?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  "media:thumbnail"?: { $?: { url?: string } } | Array<{ $?: { url?: string } }>;
  "content:encoded"?: string;
};

const parser: Parser<Record<string, unknown>, CustomItem> = new Parser({
  customFields: { item: ["media:content", "media:thumbnail", "content:encoded"] },
});

const MAX_FEED_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
export const DEFAULT_USER_AGENT = "AnimePulseBot/1.0 (+https://github.com/your-org/animepulse; RSS reader)";

function firstUrl(v: CustomItem["media:content"]): string | undefined {
  const entry = Array.isArray(v) ? v[0] : v;
  return entry?.$?.url;
}

function imageFromHtml(html: string | undefined): string | undefined {
  if (!html) return undefined;
  return /<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1];
}

/** Parses feed XML into raw articles. Pure (no network) so it is unit-testable. */
export async function parseFeedXml(xml: string): Promise<RawArticle[]> {
  const feed = await parser.parseString(xml);
  const out: RawArticle[] = [];
  for (const item of feed.items) {
    const url = item.link ?? item.guid;
    if (!url || !item.title) continue;
    const imageUrl =
      item.enclosure?.type?.startsWith("image/") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(item.enclosure?.url ?? "")
        ? item.enclosure?.url
        : (firstUrl(item["media:content"]) ?? firstUrl(item["media:thumbnail"]) ??
            imageFromHtml(item["content:encoded"] ?? item.content));
    const dateStr = item.isoDate ?? item.pubDate;
    const publishedAt = dateStr ? new Date(dateStr) : undefined;
    out.push({
      url,
      title: item.title,
      description: item.contentSnippet ?? item.content ?? item["content:encoded"],
      imageUrl,
      publishedAt,
      guid: item.guid,
    });
  }
  return out;
}

/** Fetches a URL with timeout and size limits; throws on non-2xx. */
export async function fetchText(url: string, userAgent: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": userAgent, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_FEED_BYTES) throw new Error(`Feed too large (${declared} bytes)`);
  const text = await res.text();
  if (text.length > MAX_FEED_BYTES) throw new Error("Feed too large");
  return text;
}

export class RssAdapter implements NewsSourceAdapter {
  readonly type = "RSS";

  async fetchItems(source: SourceRef): Promise<RawArticle[]> {
    const ua = getEnv().USER_AGENT ?? DEFAULT_USER_AGENT;
    logger.debug({ source: source.name }, "Fetching RSS feed");
    const xml = await fetchText(source.url, ua);
    return parseFeedXml(xml);
  }
}

/** Verifies a feed URL is reachable and parses to at least one valid item. */
export async function verifyFeed(url: string): Promise<{ ok: true; itemCount: number } | { ok: false; error: string }> {
  try {
    const xml = await fetchText(url, getEnv().USER_AGENT ?? DEFAULT_USER_AGENT);
    const items = await parseFeedXml(xml);
    if (items.length === 0) return { ok: false, error: "Feed parsed but contains no usable items" };
    return { ok: true, itemCount: items.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 300) : "Unknown error" };
  }
}
