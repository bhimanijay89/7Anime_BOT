import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { requireManageGuild } from "../../middleware/permissions.js";
import { getSettings } from "../../services/settings.js";
import { DiscordSender } from "../publisher.js";
import type { Command } from "./types.js";

export const test: Command = {
  data: new SlashCommandBuilder()
    .setName("test")
    .setDescription("Test publishing permissions and channel connectivity")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(0)
    .toJSON(),

  async execute(interaction) {
    if (!(await requireManageGuild(interaction))) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const settings = await getSettings(interaction.guildId!);
    if (!settings?.channelId) {
      await interaction.editReply("❌ No news channel configured. Use `/setchannel` first.");
      return;
    }
    const result = await new DiscordSender(interaction.client).sendTest(settings.channelId);
    await interaction.editReply(
      result.ok
        ? `✅ Test message sent to <#${settings.channelId}>. Publishing is working.`
        : `❌ Could not publish to <#${settings.channelId}>: ${result.reason}`,
    );
  },
};
