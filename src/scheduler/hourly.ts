import cron, { type ScheduledTask } from "node-cron";
import type { Client } from "discord.js";
import { getEnv } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { runCycle, type CycleOutcome } from "../pipeline/cycle.js";

/**
 * Converts an interval in minutes to a cron expression.
 *  - divisors of 60 (5,10,15,20,30,60)  -> every N minutes ("0 * * * *" for 60)
 *  - multiples of 60 up to 1440         -> every H hours at minute 0
 * Anything else is rejected so the schedule is always predictable.
 */
export function buildCronExpression(intervalMinutes: number): string {
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
    throw new Error(`Invalid interval: ${intervalMinutes} minutes`);
  }
  if (intervalMinutes === 60) return "0 * * * *";
  if (intervalMinutes < 60) {
    if (60 % intervalMinutes !== 0) throw new Error(`FETCH_INTERVAL_MINUTES must divide 60 evenly (got ${intervalMinutes})`);
    return `*/${intervalMinutes} * * * *`;
  }
  if (intervalMinutes % 60 !== 0) throw new Error(`FETCH_INTERVAL_MINUTES above 60 must be a multiple of 60 (got ${intervalMinutes})`);
  const hours = intervalMinutes / 60;
  return hours === 24 ? "0 0 * * *" : `0 */${hours} * * *`;
}

interface SchedulerState {
  running: boolean;
  inFlight: Promise<CycleOutcome> | null;
  lastRunAt: Date | null;
  lastOutcome: CycleOutcome | null;
  expression: string | null;
  timezone: string | null;
}

const state: SchedulerState = { running: false, inFlight: null, lastRunAt: null, lastOutcome: null, expression: null, timezone: null };
let task: ScheduledTask | undefined;
let retryTimer: NodeJS.Timeout | undefined;

export function getSchedulerStatus() {
  return {
    running: state.running,
    cycleInFlight: state.inFlight !== null,
    lastRunAt: state.lastRunAt,
    lastOutcome: state.lastOutcome,
    expression: state.expression,
    timezone: state.timezone,
    nextRun: task?.getNextRun() ?? null,
  };
}

/** Runs a cycle unless one is already running in this process (DB lock covers other processes). */
export async function triggerCycle(client: Client, reason: string): Promise<CycleOutcome | null> {
  if (state.inFlight) {
    logger.info({ reason }, "Cycle already running in this process; skipping");
    return null;
  }
  logger.info({ reason }, "Triggering cycle");
  const p = runCycle(client);
  state.inFlight = p;
  try {
    const outcome = await p;
    state.lastRunAt = new Date();
    state.lastOutcome = outcome;
    // Another instance (or a crashed predecessor) holds the lock: try again once it expires.
    if (!outcome.ran && outcome.reason === "lock-held" && reason === "startup" && outcome.heldUntil) {
      const wait = Math.max(5_000, outcome.heldUntil.getTime() - Date.now() + 2_000);
      retryTimer = setTimeout(() => void triggerCycle(client, "startup-retry"), wait);
      retryTimer.unref();
    }
    return outcome;
  } finally {
    state.inFlight = null;
  }
}

export function startScheduler(client: Client): void {
  const { FETCH_INTERVAL_MINUTES, TIMEZONE } = getEnv();
  const expression = buildCronExpression(FETCH_INTERVAL_MINUTES);
  if (!cron.validate(expression)) throw new Error(`Invalid cron expression: ${expression}`);

  task = cron.schedule(expression, () => void triggerCycle(client, "schedule"), { timezone: TIMEZONE, noOverlap: true });
  state.running = true;
  state.expression = expression;
  state.timezone = TIMEZONE;
  logger.info({ expression, timezone: TIMEZONE }, "Scheduler started");
}

/** Stops scheduling and waits (bounded) for an in-flight cycle to finish. */
export async function stopScheduler(waitMs = 30_000): Promise<void> {
  if (retryTimer) clearTimeout(retryTimer);
  await task?.stop();
  state.running = false;
  if (state.inFlight) {
    logger.info("Waiting for in-flight cycle to finish...");
    await Promise.race([state.inFlight.catch(() => undefined), new Promise((r) => setTimeout(r, waitMs))]);
  }
}
