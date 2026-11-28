import { EmbedBuilder } from "discord.js";
import { truncate } from "../utils/text.js";
import { isHttpsUrl } from "../utils/url.js";

export interface EmbedArticle {
  url: string;
  headline: string | null;
  title: string;
  summaryEn: string | null;
  summaryHinglish: string | null;
  category: string | null;
  importance: string | null;
  imageUrl: string | null;
  publishedAt: Date | null;
  sourceName: string;
}

export const BRAND = {
  purple: 0x7c3aed,
  indigo: 0x6366f1,
  blue: 0x3b82f6,
  name: "AnimePulse",
} as const;

const IMPORTANCE_LABEL: Record<string, { label: string; color: number }> = {
  high: { label: "🔥 High", color: BRAND.purple },
  medium: { label: "⭐ Medium", color: BRAND.indigo },
  low: { label: "🔹 Low", color: BRAND.blue },
};

export function importanceInfo(importance: string | null) {
  return IMPORTANCE_LABEL[importance ?? "low"] ?? IMPORTANCE_LABEL["low"]!;
}

/** One embed per article containing both English and Hinglish summaries. Respects Discord field limits. */
export function buildNewsEmbed(a: EmbedArticle): EmbedBuilder {
  const imp = importanceInfo(a.importance);
  const embed = new EmbedBuilder()
    .setColor(imp.color)
    .setAuthor({ name: `${BRAND.name} ⚡ Anime News` })
    .setTitle(truncate(a.headline || a.title, 256))
    .setURL(a.url)
    .addFields(
      { name: "🇬🇧 English", value: truncate(a.summaryEn ?? "—", 1024) },
      { name: "🇮🇳 Hinglish", value: truncate(a.summaryHinglish ?? "—", 1024) },
      { name: "📂 Category", value: truncate(a.category ?? "Other Relevant Anime News", 1024), inline: true },
      { name: "📊 Importance", value: imp.label, inline: true },
      { name: "📰 Source", value: truncate(a.sourceName, 1024), inline: true },
      { name: "🔗 Original article", value: `[Read the full story](${a.url})` },
    )
    .setFooter({ text: `${BRAND.name} • English + Hinglish anime news` })
    .setTimestamp(a.publishedAt ?? new Date());
  if (isHttpsUrl(a.imageUrl)) embed.setImage(a.imageUrl);
  return embed;
}

export function buildTestEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(BRAND.indigo)
    .setAuthor({ name: `${BRAND.name} ⚡` })
    .setTitle("✅ AnimePulse test message")
    .setDescription("Publishing permissions and channel connectivity look good. News will appear here automatically.")
    .setFooter({ text: `${BRAND.name} • connectivity test` })
    .setTimestamp(new Date());
}
