import { randomUUID } from "node:crypto";
import { Prisma, getPrisma } from "../database/prisma.js";
import { logger } from "../utils/logger.js";

/** Unique id of this process; identifies the lock owner across instances. */
export const INSTANCE_ID = `${process.pid}-${randomUUID().slice(0, 8)}`;

export interface LockHandle {
  jobId: string;
}
export type LockResult = { acquired: true; handle: LockHandle } | { acquired: false; heldUntil: Date | null };

/**
 * Database-backed distributed lock using ProcessingJob.lockKey (UNIQUE).
 * - Holder row has lockKey set; releasing sets lockKey = NULL (Postgres allows many NULLs).
 * - A lock whose lockedUntil has passed is considered abandoned (crashed holder) and can be stolen
 *   with a compare-and-set UPDATE, so only one contender wins.
 * Holders must call renewLock periodically (heartbeat).
 */
export async function acquireLock(key: string, ttlMs: number, type: "FETCH_CYCLE" = "FETCH_CYCLE"): Promise<LockResult> {
  const db = getPrisma();
  const now = new Date();
  const until = new Date(now.getTime() + ttlMs);
  try {
    const job = await db.processingJob.create({
      data: { type, status: "RUNNING", lockKey: key, lockedBy: INSTANCE_ID, lockedUntil: until, startedAt: now, attempts: 1 },
    });
    return { acquired: true, handle: { jobId: job.id } };
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }

  // Lock row exists: steal only if expired.
  const stolen = await db.processingJob.updateMany({
    where: { lockKey: key, lockedUntil: { lt: now } },
    data: { status: "RUNNING", lockedBy: INSTANCE_ID, lockedUntil: until, startedAt: now, finishedAt: null, attempts: { increment: 1 } },
  });
  if (stolen.count === 1) {
    const row = await db.processingJob.findUnique({ where: { lockKey: key } });
    if (row && row.lockedBy === INSTANCE_ID) {
      logger.warn({ key }, "Took over an expired lock (previous holder likely crashed)");
      return { acquired: true, handle: { jobId: row.id } };
    }
  }
  const held = await db.processingJob.findUnique({ where: { lockKey: key } });
  return { acquired: false, heldUntil: held?.lockedUntil ?? null };
}

export async function renewLock(handle: LockHandle, ttlMs: number): Promise<boolean> {
  const res = await getPrisma().processingJob.updateMany({
    where: { id: handle.jobId, lockedBy: INSTANCE_ID, status: "RUNNING" },
    data: { lockedUntil: new Date(Date.now() + ttlMs) },
  });
  return res.count === 1;
}

export async function releaseLock(handle: LockHandle, outcome: { ok: boolean; result?: Prisma.InputJsonValue; error?: string }): Promise<void> {
  await getPrisma().processingJob.updateMany({
    where: { id: handle.jobId, lockedBy: INSTANCE_ID },
    data: {
      status: outcome.ok ? "COMPLETED" : "FAILED",
      lockKey: null,
      lockedUntil: null,
      finishedAt: new Date(),
      ...(outcome.result !== undefined ? { result: outcome.result } : {}),
      lastError: outcome.error ? outcome.error.slice(0, 1000) : null,
    },
  });
}

/** Startup recovery: jobs marked RUNNING whose lock expired belong to a crashed process. */
export async function recoverInterruptedJobs(): Promise<number> {
  const res = await getPrisma().processingJob.updateMany({
    where: { status: "RUNNING", lockedUntil: { lt: new Date() } },
    data: { status: "FAILED", lockKey: null, lockedUntil: null, finishedAt: new Date(), lastError: "Interrupted (process restarted)" },
  });
  return res.count;
}
