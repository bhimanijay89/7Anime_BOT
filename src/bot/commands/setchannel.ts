
import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

import { requireManageGuild } from "../../middleware/permissions.js";
import { setChannel } from "../../services/settings.js";
import { SUPPORTED_CHANNEL_TYPES } from "../publisher.js";
import type { Command } from "./types.js";

export const setchannel: Command = {
  data: new SlashCommandBuilder()
    .setName("setchannel")
    .setDescription("Set the channel where anime news is published")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(0)
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Text or announcement channel")
        .addChannelTypes(...SUPPORTED_CHANNEL_TYPES)
        .setRequired(true),
    )
    .toJSON(),

  async execute(interaction) {
    // Check permissions before acknowledging the command.
    if (!(await requireManageGuild(interaction))) return;

    // Acknowledge immediately to prevent Discord interaction timeout.
    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const picked = interaction.options.getChannel("channel", true);

    const channel = await interaction.guild?.channels.fetch(picked.id);

    if (!channel || !channel.isTextBased()) {
      await interaction.editReply(
        "❌ Please choose a text or announcement channel.",
      );
      return;
    }

    const me = interaction.guild?.members.me;
    const perms = me ? channel.permissionsFor(me) : null;

    const needed = [
      [PermissionFlagsBits.ViewChannel, "View Channel"],
      [PermissionFlagsBits.SendMessages, "Send Messages"],
      [PermissionFlagsBits.EmbedLinks, "Embed Links"],
    ] as const;

    const missing = needed
      .filter(([permission]) => !perms?.has(permission))
      .map(([, name]) => name);

    if (missing.length > 0) {
      await interaction.editReply(
        `❌ I'm missing **${missing.join(", ")}** in <#${channel.id}>. Fix the channel permissions and try again.`,
      );
      return;
    }

    await setChannel(interaction.guildId!, channel.id);

    await interaction.editReply({
      content: `✅ News will be published in <#${channel.id}>. Run \`/test\` to verify.`,
      allowedMentions: { parse: [] },
    });
  },
};
