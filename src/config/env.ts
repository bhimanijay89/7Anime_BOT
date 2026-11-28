import "dotenv/config";
import { z } from "zod";

/** Treat empty strings (e.g. `KEY=` in .env) as "not set". */
const emptyToUndefined = (v: unknown): unknown => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().trim().optional());
const required = (name: string) =>
  z.preprocess(emptyToUndefined, z.string({ error: `${name} is required` }).trim().min(1, `${name} is required`));
const snowflake = (name: string) =>
  z.string().regex(/^\d{15,25}$/, `${name} must be a Discord snowflake ID (digits only)`);

const importanceEnum = z.enum(["low", "medium", "high"]);

export const envSchema = z.object({
  DISCORD_TOKEN: required("DISCORD_TOKEN"),
  DISCORD_CLIENT_ID: required("DISCORD_CLIENT_ID").pipe(snowflake("DISCORD_CLIENT_ID")),
  DISCORD_GUILD_ID: z.preprocess(emptyToUndefined, snowflake("DISCORD_GUILD_ID").optional()),
  DISCORD_NEWS_CHANNEL_ID: z.preprocess(emptyToUndefined, snowflake("DISCORD_NEWS_CHANNEL_ID").optional()),

  GEMINI_API_KEY: required("GEMINI_API_KEY"),
  GEMINI_MODEL: z.preprocess(emptyToUndefined, z.string().default("gemini-2.5-flash")),

  DATABASE_URL: required("DATABASE_URL").pipe(
    z.string().regex(/^postgres(ql)?:\/\//, "DATABASE_URL must start with postgresql://"),
  ),

  NODE_ENV: z.preprocess(emptyToUndefined, z.enum(["development", "production", "test"]).default("development")),
  FETCH_INTERVAL_MINUTES: z.preprocess(emptyToUndefined, z.coerce.number().int().min(5).max(1440).default(60)),
  TIMEZONE: z.preprocess(emptyToUndefined, z.string().default("Asia/Kolkata")),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ),

  // Optional tuning knobs (safe defaults).
  HEALTH_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3000)),
  MAX_ARTICLE_AGE_HOURS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(24 * 30).default(48)),
  MAX_AI_PER_CYCLE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(200).default(25)),
  MAX_PUBLISH_PER_CYCLE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(50).default(10)),
  MIN_IMPORTANCE: z.preprocess(emptyToUndefined, importanceEnum.default("low")),
  MIN_AI_CONFIDENCE: z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(1).default(0.6)),
  MAX_ARTICLE_RETRIES: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(10).default(5)),
  USER_AGENT: optionalString,
});

export type Env = z.infer<typeof envSchema>;

/** Formats Zod issues into a readable, secret-free message (never echoes values). */
export function formatEnvError(error: z.ZodError): string {
  const lines = error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
  return [
    "Invalid or missing environment configuration:",
    ...lines,
    "",
    "Copy .env.example to .env and fill in the missing values (see README).",
  ].join("\n");
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) throw new Error(formatEnvError(result.error));
  return result.data;
}

let cached: Env | undefined;
/** Lazily validated environment. Throws a clear error when required values are missing. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Subset needed to register slash commands (no AI/DB required). */
export function getRegistrationEnv() {
  const schema = envSchema.pick({ DISCORD_TOKEN: true, DISCORD_CLIENT_ID: true, DISCORD_GUILD_ID: true });
  const r = schema.safeParse(process.env);
  if (!r.success) throw new Error(formatEnvError(r.error));
  return r.data;
}
