import { getPrisma } from "../database/prisma.js";
import { CANDIDATE_SOURCES } from "../config/sources.js";
import { normalizeUrl } from "../utils/url.js";
import { logger } from "../utils/logger.js";
import { verifyFeed } from "./rss.adapter.js";

export interface SourceResult {
  ok: boolean;
  message: string;
}

/** Soft-disable a source automatically after this many consecutive failed fetches. */
export const AUTO_DISABLE_AFTER_FAILURES = 20;

export async function listSources() {
  return getPrisma().newsSource.findMany({ orderBy: { name: "asc" } });
}

/** Adds a source. The feed is fetched and parsed first; it is enabled only if verification passes. */
export async function addSource(name: string, url: string, siteUrl?: string): Promise<SourceResult> {
  const cleanUrl = normalizeUrl(url) ? url.trim() : null;
  if (!cleanUrl) return { ok: false, message: "That is not a valid http(s) URL." };
  const db = getPrisma();
  if (await db.newsSource.findFirst({ where: { OR: [{ url: cleanUrl }, { name }] } })) {
    return { ok: false, message: "A source with that name or URL already exists." };
  }
  const check = await verifyFeed(cleanUrl);
  await db.newsSource.create({
    data: {
      name, url: cleanUrl, siteUrl: siteUrl ?? null, type: "RSS",
      enabled: check.ok, verifiedAt: check.ok ? new Date() : null,
      lastError: check.ok ? null : check.error,
    },
  });
  return check.ok
    ? { ok: true, message: `Added **${name}** (verified, ${check.itemCount} items) and enabled it.` }
    : { ok: true, message: `Added **${name}** but it is **disabled**: verification failed (${check.error}).` };
}

export async function updateSourceUrl(name: string, url: string): Promise<SourceResult> {
  if (!normalizeUrl(url)) return { ok: false, message: "That is not a valid http(s) URL." };
  const db = getPrisma();
  const source = await db.newsSource.findUnique({ where: { name } });
  if (!source) return { ok: false, message: `No source named **${name}**.` };
  const check = await verifyFeed(url.trim());
  await db.newsSource.update({
    where: { id: source.id },
    data: {
      url: url.trim(), enabled: check.ok, verifiedAt: check.ok ? new Date() : null,
      lastError: check.ok ? null : check.error, consecutiveFailures: 0,
    },
  });
  return check.ok
    ? { ok: true, message: `Updated **${name}** and verified the new feed (${check.itemCount} items).` }
    : { ok: true, message: `Updated **${name}** but it is **disabled**: verification failed (${check.error}).` };
}

/** Enabling re-verifies the feed so a broken endpoint is never switched on. */
export async function setSourceEnabled(name: string, enabled: boolean): Promise<SourceResult> {
  const db = getPrisma();
  const source = await db.newsSource.findUnique({ where: { name } });
  if (!source) return { ok: false, message: `No source named **${name}**.` };
  if (!enabled) {
    await db.newsSource.update({ where: { id: source.id }, data: { enabled: false } });
    return { ok: true, message: `Disabled **${name}**.` };
  }
  const check = await verifyFeed(source.url);
  if (!check.ok) {
    await db.newsSource.update({ where: { id: source.id }, data: { enabled: false, lastError: check.error } });
    return { ok: false, message: `Could not enable **${name}**: ${check.error}` };
  }
  await db.newsSource.update({
    where: { id: source.id },
    data: { enabled: true, verifiedAt: new Date(), lastError: null, consecutiveFailures: 0 },
  });
  return { ok: true, message: `Enabled **${name}** (verified, ${check.itemCount} items).` };
}

export async function removeSource(name: string): Promise<SourceResult> {
  const db = getPrisma();
  const res = await db.newsSource.deleteMany({ where: { name } });
  return res.count ? { ok: true, message: `Removed **${name}** and its stored articles.` } : { ok: false, message: `No source named **${name}**.` };
}

export async function recordFetchSuccess(id: string): Promise<void> {
  const now = new Date();
  await getPrisma().newsSource.update({
    where: { id },
    data: { lastFetchedAt: now, lastSuccessAt: now, lastError: null, consecutiveFailures: 0 },
  });
}

export async function recordFetchFailure(id: string, error: string): Promise<void> {
  const db = getPrisma();
  const updated = await db.newsSource.update({
    where: { id },
    data: { lastFetchedAt: new Date(), lastError: error.slice(0, 500), consecutiveFailures: { increment: 1 } },
  });
  if (updated.enabled && updated.consecutiveFailures >= AUTO_DISABLE_AFTER_FAILURES) {
    await db.newsSource.update({ where: { id }, data: { enabled: false } });
    logger.warn({ source: updated.name }, "Source auto-disabled after repeated failures");
  }
}

/**
 * Seeds candidate sources. Existing rows are left untouched. New rows are enabled only when
 * the live feed verifies. Used by scripts/seed-sources.ts and on first startup.
 */
export async function seedCandidateSources(): Promise<Array<{ name: string; enabled: boolean; detail: string }>> {
  const db = getPrisma();
  const out: Array<{ name: string; enabled: boolean; detail: string }> = [];
  for (const c of CANDIDATE_SOURCES) {
    const existing = await db.newsSource.findFirst({ where: { OR: [{ url: c.url }, { name: c.name }] } });
    if (existing) {
      out.push({ name: c.name, enabled: existing.enabled, detail: "already present (unchanged)" });
      continue;
    }
    const check = await verifyFeed(c.url);
    await db.newsSource.create({
      data: {
        name: c.name, url: c.url, siteUrl: c.siteUrl, type: "RSS", enabled: check.ok,
        verifiedAt: check.ok ? new Date() : null, lastError: check.ok ? null : check.error,
      },
    });
    out.push({ name: c.name, enabled: check.ok, detail: check.ok ? `verified (${check.itemCount} items)` : `DISABLED: ${check.error}` });
  }
  return out;
}
