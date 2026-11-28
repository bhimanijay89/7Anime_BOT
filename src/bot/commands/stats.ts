import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { getPrisma } from "../../database/prisma.js";
import { requireGuild } from "../../middleware/permissions.js";
import { BRAND } from "../embeds.js";
import type { Command } from "./types.js";

export const stats: Command = {
  data: new SlashCommandBuilder().setName("stats").setDescription("Show published article statistics").setContexts(0).toJSON(),

  async execute(interaction) {
    if (!(await requireGuild(interaction))) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const db = getPrisma();
    const guildId = interaction.guildId!;
    const since = new Date(Date.now() - 7 * 24 * 3600_000);

    const [published, last7d, byStatus, sources, published30] = await Promise.all([
      db.publishedNews.count({ where: { guildId, status: "PUBLISHED" } }),
      db.publishedNews.count({ where: { guildId, status: "PUBLISHED", publishedAt: { gte: since } } }),
      db.newsArticle.groupBy({ by: ["status"], _count: { _all: true } }),
      db.newsSource.count({ where: { enabled: true } }),
      db.publishedNews.findMany({
        where: { guildId, status: "PUBLISHED" },
        select: { article: { select: { category: true } } },
        orderBy: { publishedAt: "desc" },
        take: 500,
      }),
    ]);

    const cats = new Map<string, number>();
    for (const p of published30) {
      const c = p.article.category ?? "Other";
      cats.set(c, (cats.get(c) ?? 0) + 1);
    }
    const topCats = [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, n]) => `• ${c}: **${n}**`).join("\n") || "—";
    const statusText = byStatus.map((s) => `${s.status.toLowerCase()}: **${s._count._all}**`).join(" • ") || "—";

    const embed = new EmbedBuilder()
      .setColor(BRAND.purple)
      .setTitle("📊 AnimePulse stats")
      .addFields(
        { name: "Published here", value: `${published} total • ${last7d} in last 7 days`, inline: false },
        { name: "Top categories (recent)", value: topCats, inline: false },
        { name: "Article pipeline (all servers)", value: statusText, inline: false },
        { name: "Active sources", value: String(sources), inline: true },
      );
    await interaction.editReply({ embeds: [embed] });
  },
};
