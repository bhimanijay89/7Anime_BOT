import type { Server } from "node:http";
import { getEnv } from "./config/env.js";
import { logger, safeErrorMessage } from "./utils/logger.js";
import { createClient } from "./bot/client.js";
import { disconnectPrisma, checkDatabase } from "./database/prisma.js";
import { seedCandidateSources, listSources } from "./ingestion/source-manager.js";
import { startScheduler, stopScheduler, triggerCycle } from "./scheduler/hourly.js";
import { recoverInterruptedJobs } from "./services/lock.js";
import { PrismaArticleStore } from "./services/article-store.js";
import { ensureDefaultSettings } from "./services/settings.js";
import { startHealthServer } from "./services/health.js";

async function main(): Promise<void> {
  const env = getEnv(); // throws a clear error listing every missing/invalid variable
  logger.info({ env: env.NODE_ENV, timezone: env.TIMEZONE, model: env.GEMINI_MODEL }, "AnimePulse starting");

  if (!(await checkDatabase())) {
    throw new Error("Cannot connect to PostgreSQL. Check DATABASE_URL and that migrations are applied (npm run db:migrate:deploy).");
  }

  // Recovery after restart: expired job locks, stuck AI claims.
  const interrupted = await recoverInterruptedJobs();
  const stuck = await new PrismaArticleStore().recoverStuck(new Date(Date.now() - 10 * 60_000));
  if (interrupted || stuck) logger.warn({ interrupted, stuck }, "Recovered unfinished work from a previous run");

  await ensureDefaultSettings();
  if ((await listSources()).length === 0) {
    logger.info("No sources configured; seeding verified candidates");
    for (const r of await seedCandidateSources()) logger.info(r, "Source seeded");
  }

  const client = createClient();
  await client.login(env.DISCORD_TOKEN);
  logger.info("Discord login successful");
  if (!client.isReady()) await new Promise<void>((resolve) => client.once("clientReady", () => resolve()));

  const health: Server = startHealthServer(client, env.HEALTH_PORT);
  startScheduler(client);
  void triggerCycle(client, "startup"); // initial scan after successful startup

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down gracefully");
    try {
      await stopScheduler();
      health.close();
      await client.destroy();
      await disconnectPrisma();
      logger.info("Shutdown complete");
      process.exit(0);
    } catch (err) {
      logger.error({ err: safeErrorMessage(err) }, "Error during shutdown");
      process.exit(1);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => logger.error({ err: safeErrorMessage(reason) }, "Unhandled promise rejection"));
}

main().catch((err) => {
  // Config errors are multi-line and safe (values are never included).
  logger.fatal(safeErrorMessage(err));
  process.exit(1);
});
