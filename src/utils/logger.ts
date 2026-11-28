import "dotenv/config";
import pino from "pino";

/**
 * Pino logger. Secrets are redacted defensively; env values are never logged.
 * Reads LOG_LEVEL/NODE_ENV directly so the logger works before full env validation.
 */
const nodeEnv = process.env["NODE_ENV"];
const pretty = nodeEnv !== "production" && nodeEnv !== "test";

export const logger = pino({
  level: process.env["LOG_LEVEL"] || "info",
  base: { app: "animepulse" },
  redact: {
    paths: ["token", "apiKey", "*.token", "*.apiKey", "*.password", "DISCORD_TOKEN", "GEMINI_API_KEY", "OPENAI_API_KEY", "DATABASE_URL"],
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  ...(pretty ? { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard" } } } : {}),
});

export type Logger = typeof logger;

/** Strips anything that looks like a credential from an error message before it is logged or shown. */
export function safeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/postgres(ql)?:\/\/[^\s'"]+/gi, "postgresql://[REDACTED]")
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, "sk-[REDACTED]")
    .replace(/[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,}/g, "[REDACTED_DISCORD_TOKEN]")
    .slice(0, 1000);
}
