import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { getPrisma } from "../../database/prisma.js";
import { requireGuild } from "../../middleware/permissions.js";
import { triggerCycle } from "../../scheduler/hourly.js";
import { truncate } from "../../utils/text.js";
import { BRAND } from "../embeds.js";
import type { Command } from "./types.js";

export const news: Command = {
  data: new SlashCommandBuilder()
    .setName("news")
    .setDescription("Show recent anime news, or fetch fresh news now")
    .addIntegerOption((o) => o.setName("count").setDescription("How many items to show (1-10)").setMinValue(1).setMaxValue(10))
    .addBooleanOption((o) => o.setName("refresh").setDescription("Fetch new articles now (requires Manage Server)"))
    .toJSON(),

  async execute(interaction) {
    if (!(await requireGuild(interaction))) return;
    const count = interaction.options.getInteger("count") ?? 5;
    const refresh = interaction.options.getBoolean("refresh") ?? false;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let note = "";
    if (refresh) {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        note = "⚠️ `refresh` needs **Manage Server**; showing stored news instead.\n\n";
      } else {
        const outcome = await triggerCycle(interaction.client, "manual:/news");
        note = !outcome
          ? "⏳ A fetch cycle is already running.\n\n"
          : outcome.ran ? "✅ Fetch cycle finished.\n\n" : `⚠️ Cycle did not run (${outcome.reason}).\n\n`;
      }
    }

    const rows = await getPrisma().newsArticle.findMany({
      where: { status: "READY" },
      orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }],
      take: count,
      include: { source: { select: { name: true } } },
    });
    if (rows.length === 0) {
      await interaction.editReply(`${note}No processed anime news yet. The bot checks for news automatically.`);
      return;
    }
    const lines = rows.map(
      (r) => `**[${truncate(r.headline ?? r.title, 120)}](${r.url})**\n${truncate(r.summaryEn ?? "", 200)}\n*${r.category ?? "Anime news"} • ${r.source.name}*`,
    );
    const embed = new EmbedBuilder()
      .setColor(BRAND.purple)
      .setTitle("📰 Recent anime news")
      .setDescription(truncate(lines.join("\n\n"), 4000))
      .setFooter({ text: BRAND.name });
    await interaction.editReply({ content: note || undefined, embeds: [embed], allowedMentions: { parse: [] } });
  },
};
