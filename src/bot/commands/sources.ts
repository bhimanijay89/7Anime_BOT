import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { z } from "zod";
import { addSource, listSources, removeSource, setSourceEnabled, updateSourceUrl } from "../../ingestion/source-manager.js";
import { requireManageGuild } from "../../middleware/permissions.js";
import { truncate } from "../../utils/text.js";
import { BRAND } from "../embeds.js";
import type { Command } from "./types.js";

const nameSchema = z.string().trim().min(2).max(60);
const urlSchema = z.url({ protocol: /^https?$/ }).max(500);

const nameOpt = (o: import("discord.js").SlashCommandStringOption) =>
  o.setName("name").setDescription("Source name").setMinLength(2).setMaxLength(60).setRequired(true);
const urlOpt = (o: import("discord.js").SlashCommandStringOption) =>
  o.setName("url").setDescription("RSS/Atom feed URL (http/https)").setMaxLength(500).setRequired(true);

export const sources: Command = {
  data: new SlashCommandBuilder()
    .setName("sources")
    .setDescription("Display and manage news sources")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(0)
    .addSubcommand((s) => s.setName("list").setDescription("List all news sources"))
    .addSubcommand((s) => s.setName("add").setDescription("Add an RSS source (verified before enabling)").addStringOption(nameOpt).addStringOption(urlOpt))
    .addSubcommand((s) => s.setName("update").setDescription("Change a source's feed URL").addStringOption(nameOpt).addStringOption(urlOpt))
    .addSubcommand((s) => s.setName("enable").setDescription("Enable a source (re-verifies the feed)").addStringOption(nameOpt))
    .addSubcommand((s) => s.setName("disable").setDescription("Disable a source").addStringOption(nameOpt))
    .addSubcommand((s) => s.setName("remove").setDescription("Remove a source and its articles").addStringOption(nameOpt))
    .toJSON(),

  async execute(interaction) {
    if (!(await requireManageGuild(interaction))) return;
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (sub === "list") {
      const all = await listSources();
      if (all.length === 0) {
        await interaction.editReply("No sources configured. Run `npm run sources:seed` or use `/sources add`.");
        return;
      }
      const lines = all.map((s) => {
        const icon = s.enabled ? "🟢" : "⚫";
        const err = s.lastError ? ` — ⚠️ ${truncate(s.lastError, 60)}` : "";
        return `${icon} **${s.name}** (${s.type})${err}`;
      });
      const embed = new EmbedBuilder().setColor(BRAND.indigo).setTitle("📡 News sources").setDescription(truncate(lines.join("\n"), 4000));
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    const name = nameSchema.safeParse(interaction.options.getString("name", true));
    if (!name.success) {
      await interaction.editReply("❌ Invalid name (2-60 characters).");
      return;
    }
    let result;
    if (sub === "add" || sub === "update") {
      const url = urlSchema.safeParse(interaction.options.getString("url", true));
      if (!url.success) {
        await interaction.editReply("❌ Invalid URL. Provide a full http(s) feed URL.");
        return;
      }
      result = sub === "add" ? await addSource(name.data, url.data) : await updateSourceUrl(name.data, url.data);
    } else if (sub === "enable") result = await setSourceEnabled(name.data, true);
    else if (sub === "disable") result = await setSourceEnabled(name.data, false);
    else result = await removeSource(name.data);

    await interaction.editReply({ content: `${result.ok ? "✅" : "❌"} ${result.message}`, allowedMentions: { parse: [] } });
  },
};
