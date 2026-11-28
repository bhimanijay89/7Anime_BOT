import { Client, Events, GatewayIntentBits, MessageFlags } from "discord.js";
import { logger, safeErrorMessage } from "../utils/logger.js";
import { commandMap } from "./commands/index.js";

/**
 * Only the Guilds intent is needed: slash commands + publishing to a channel.
 * No privileged intents (Message Content / Members / Presence) are requested.
 */
export function createClient(): Client {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [], repliedUser: false }, // never ping anyone
  });

  client.once(Events.ClientReady, (c) => logger.info({ tag: c.user.tag, guilds: c.guilds.cache.size }, "Discord client ready"));
  client.on(Events.Error, (err) => logger.error({ err: safeErrorMessage(err) }, "Discord client error"));
  client.on(Events.Warn, (msg) => logger.warn({ msg }, "Discord warning"));
  client.on(Events.ShardError, (err) => logger.error({ err: safeErrorMessage(err) }, "Discord shard error"));
  client.on(Events.ShardDisconnect, () => logger.warn("Discord shard disconnected"));
  client.on(Events.ShardReconnecting, () => logger.info("Discord shard reconnecting"));

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const command = commandMap.get(interaction.commandName);
    if (!command) return;
    try {
      await command.execute(interaction);
    } catch (err) {
      logger.error({ command: interaction.commandName, err: safeErrorMessage(err) }, "Command failed");
      const content = "❌ Something went wrong while running that command.";
      try {
        if (interaction.deferred || interaction.replied) await interaction.editReply({ content });
        else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      } catch (replyErr) {
        logger.warn({ err: safeErrorMessage(replyErr) }, "Could not send command error reply");
      }
    }
  });
  return client;
}
