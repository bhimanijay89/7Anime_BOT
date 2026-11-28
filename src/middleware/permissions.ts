import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from "discord.js";

/** Guard for admin-only commands. Returns true when the caller may proceed (otherwise it has already replied). */
export async function requireManageGuild(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    return false;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: "⛔ You need the **Manage Server** permission to use this command.",
      flags: MessageFlags.Ephemeral,
    });
    return false;
  }
  return true;
}

export async function requireGuild(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    return false;
  }
  return true;
}
