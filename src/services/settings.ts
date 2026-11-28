import { getPrisma } from "../database/prisma.js";
import { getEnv } from "../config/env.js";
import { logger } from "../utils/logger.js";

export async function getSettings(guildId: string) {
  return getPrisma().botSettings.findUnique({ where: { guildId } });
}

export async function setChannel(guildId: string, channelId: string) {
  return getPrisma().botSettings.upsert({
    where: { guildId },
    create: { guildId, channelId },
    update: { channelId },
  });
}

export async function setPaused(guildId: string, paused: boolean) {
  return getPrisma().botSettings.upsert({
    where: { guildId },
    create: { guildId, paused },
    update: { paused },
  });
}

/** Guilds that currently have a channel configured and are not paused. */
export async function listActiveGuilds() {
  const rows = await getPrisma().botSettings.findMany({ where: { channelId: { not: null }, paused: false } });
  return rows.flatMap((r) => (r.channelId ? [{ guildId: r.guildId, channelId: r.channelId }] : []));
}

/** Seeds the initial guild/channel from the environment without overriding later /setchannel changes. */
export async function ensureDefaultSettings(): Promise<void> {
  const { DISCORD_GUILD_ID, DISCORD_NEWS_CHANNEL_ID } = getEnv();
  if (!DISCORD_GUILD_ID || !DISCORD_NEWS_CHANNEL_ID) return;
  const existing = await getSettings(DISCORD_GUILD_ID);
  if (!existing || !existing.channelId) {
    await setChannel(DISCORD_GUILD_ID, DISCORD_NEWS_CHANNEL_ID);
    logger.info({ guildId: DISCORD_GUILD_ID }, "Initial news channel configured from environment");
  }
}
