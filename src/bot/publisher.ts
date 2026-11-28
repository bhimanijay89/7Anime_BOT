import { ChannelType, DiscordAPIError, PermissionFlagsBits, type Client, type MessageCreateOptions } from "discord.js";
import { logger } from "../utils/logger.js";
import { buildNewsEmbed, buildTestEmbed, type EmbedArticle } from "./embeds.js";

/** Error raised when sending fails. `permanent` means retrying cannot help (missing access, deleted channel). */
export class PublishError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message);
  }
}

/** Abstraction used by the pipeline so it can be tested without Discord. */
export interface MessageSender {
  send(channelId: string, article: EmbedArticle): Promise<{ messageId: string }>;
  /** Looks for an already-posted message for this article (used to recover ambiguous sends). */
  findExisting(channelId: string, article: EmbedArticle): Promise<string | null>;
}

const PERMANENT_CODES = new Set([10003, 10004, 50001, 50013, 50007]); // unknown channel/guild, missing access/permissions
const REQUIRED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

/** Safe default: no pings of any kind, ever. */
export const SAFE_ALLOWED_MENTIONS = { parse: [] as never[], repliedUser: false };

export class DiscordSender implements MessageSender {
  constructor(private readonly client: Client) {}

  private async getSendableChannel(channelId: string) {
    let channel;
    try {
      channel = await this.client.channels.fetch(channelId);
    } catch (err) {
      throw this.wrap(err);
    }
    if (!channel || !("send" in channel) || !channel.isTextBased() || channel.isDMBased()) {
      throw new PublishError("Configured channel is not a guild text channel", true);
    }
    const me = channel.guild.members.me;
    const perms = me ? channel.permissionsFor(me) : null;
    const missing = perms ? REQUIRED.filter((p) => !perms.has(p)) : REQUIRED;
    if (missing.length > 0) {
      throw new PublishError("Bot lacks View Channel / Send Messages / Embed Links in the news channel", true);
    }
    return channel;
  }

  private wrap(err: unknown): PublishError {
    if (err instanceof PublishError) return err;
    if (err instanceof DiscordAPIError) {
      return new PublishError(`Discord API error ${err.code}: ${err.message}`, PERMANENT_CODES.has(Number(err.code)));
    }
    return new PublishError(err instanceof Error ? err.message : "Unknown Discord error", false);
  }

  async send(channelId: string, article: EmbedArticle): Promise<{ messageId: string }> {
    const channel = await this.getSendableChannel(channelId);
    const payload: MessageCreateOptions = {
      embeds: [buildNewsEmbed(article)],
      allowedMentions: SAFE_ALLOWED_MENTIONS,
    };
    try {
      const msg = await channel.send(payload);
      return { messageId: msg.id };
    } catch (err) {
      throw this.wrap(err);
    }
  }

  async findExisting(channelId: string, article: EmbedArticle): Promise<string | null> {
    try {
      const channel = await this.getSendableChannel(channelId);
      if (!channel.permissionsFor(channel.guild.members.me!)?.has(PermissionFlagsBits.ReadMessageHistory)) return null;
      const recent = await channel.messages.fetch({ limit: 50 });
      const mine = recent.find(
        (m) => m.author.id === this.client.user?.id && m.embeds.some((e) => e.url === article.url),
      );
      return mine?.id ?? null;
    } catch (err) {
      logger.warn({ channelId }, "Could not scan channel for existing message");
      return null;
    }
  }

  /** Used by /test: sends a harmless embed and reports precise permission problems. */
  async sendTest(channelId: string): Promise<{ ok: true; messageId: string } | { ok: false; reason: string }> {
    try {
      const channel = await this.getSendableChannel(channelId);
      const msg = await channel.send({ embeds: [buildTestEmbed()], allowedMentions: SAFE_ALLOWED_MENTIONS });
      return { ok: true, messageId: msg.id };
    } catch (err) {
      const e = this.wrap(err);
      return { ok: false, reason: e.message };
    }
  }
}

export const SUPPORTED_CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;
