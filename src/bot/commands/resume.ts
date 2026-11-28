import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { requireManageGuild } from "../../middleware/permissions.js";
import { setPaused } from "../../services/settings.js";
import type { Command } from "./types.js";

export const resume: Command = {
  data: new SlashCommandBuilder()
    .setName("resume")
    .setDescription("Resume automatic news publishing in this server")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(0)
    .toJSON(),
  async execute(interaction) {
    if (!(await requireManageGuild(interaction))) return;
    await setPaused(interaction.guildId!, false);
    await interaction.reply({ content: "▶️ Automatic publishing **resumed**.", flags: MessageFlags.Ephemeral });
  },
};
