import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { checkDatabase } from "../../database/prisma.js";
import { getSchedulerStatus } from "../../scheduler/hourly.js";
import { getSettings } from "../../services/settings.js";
import { BRAND } from "../embeds.js";
import type { Command } from "./types.js";

const ts = (d: Date | null | undefined) => (d ? `<t:${Math.floor(d.getTime() / 1000)}:R>` : "—");

export const status: Command = {
  data: new SlashCommandBuilder().setName("status").setDescription("Show bot connection and scheduler status").toJSON(),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sched = getSchedulerStatus();
    const dbOk = await checkDatabase();
    const settings = interaction.guildId ? await getSettings(interaction.guildId) : null;
    const uptimeMin = Math.floor(process.uptime() / 60);
    const last = sched.lastOutcome;
    const lastText = !last ? "No cycle yet" : last.ran ? "✅ Succeeded" : `⚠️ ${last.reason}`;

    const embed = new EmbedBuilder()
      .setColor(BRAND.indigo)
      .setTitle("AnimePulse status")
      .addFields(
        { name: "Discord", value: `🟢 Connected • ${interaction.client.ws.ping} ms`, inline: true },
        { name: "Database", value: dbOk ? "🟢 OK" : "🔴 Unreachable", inline: true },
        { name: "Uptime", value: `${uptimeMin} min`, inline: true },
        { name: "Scheduler", value: sched.running ? `🟢 Running (\`${sched.expression}\` ${sched.timezone})` : "🔴 Stopped", inline: false },
        { name: "Next run", value: ts(sched.nextRun), inline: true },
        { name: "Last run", value: `${ts(sched.lastRunAt)} • ${lastText}`, inline: true },
        { name: "Publishing here", value: settings?.channelId ? (settings.paused ? `⏸️ Paused (<#${settings.channelId}>)` : `▶️ Active in <#${settings.channelId}>`) : "❌ No channel set (use `/setchannel`)" },
      );
    await interaction.editReply({ embeds: [embed] });
  },
};
