import { REST, Routes } from "discord.js";
import { getRegistrationEnv } from "../src/config/env.js";
import { commands } from "../src/bot/commands/index.js";

/**
 * Registers slash commands via the Discord REST API.
 * - With DISCORD_GUILD_ID set: guild commands (instant, recommended for development).
 * - Without it: global commands (can take up to an hour to propagate).
 */
async function main(): Promise<void> {
  const env = getRegistrationEnv();
  const rest = new REST({ version: "10" }).setToken(env.DISCORD_TOKEN);
  const body = commands.map((c) => c.data);
  const route = env.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID)
    : Routes.applicationCommands(env.DISCORD_CLIENT_ID);
  await rest.put(route, { body });
  console.log(`Registered ${body.length} slash commands (${env.DISCORD_GUILD_ID ? "guild" : "global"} scope): ${body.map((b) => "/" + b.name).join(", ")}`);
}

main().catch((err: unknown) => {
  console.error("Command registration failed:", err instanceof Error ? err.message.replace(/[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,}/g, "[REDACTED]") : "unknown error");
  process.exit(1);
});
