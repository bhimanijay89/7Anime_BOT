import { createServer, type Server } from "node:http";
import type { Client } from "discord.js";
import { checkDatabase } from "../database/prisma.js";
import { logger } from "../utils/logger.js";

/** Minimal HTTP health endpoint (GET /health) used by Docker HEALTHCHECK / uptime monitors. */
export function startHealthServer(client: Client, port: number): Server {
  const server = createServer((req, res) => {
    void (async () => {
      if (req.url !== "/health" && req.url !== "/") {
        res.writeHead(404).end();
        return;
      }
      const discord = client.isReady();
      const database = await checkDatabase();
      const ok = discord && database;
      res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: ok ? "ok" : "degraded", discord, database, uptimeSeconds: Math.round(process.uptime()) }));
    })();
  });
  server.listen(port, () => logger.info({ port }, "Health endpoint listening"));
  return server;
}
