/**
 * Integration tests against a REAL PostgreSQL database. Skipped unless TEST_DATABASE_URL is set.
 *   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/animepulse_test npm test
 * The database must already have migrations applied. All rows are DELETED between tests - use a throwaway DB.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MessageSender } from "../../src/bot/publisher.js";
import { normalizeArticle } from "../../src/ingestion/normalizer.js";
import { validAi } from "../helpers.js";

const url = process.env["TEST_DATABASE_URL"];

describe.skipIf(!url)("PostgreSQL integration", () => {
  let prisma: typeof import("../../src/database/prisma.js");
  let store: import("../../src/services/article-store.js").PrismaArticleStore;
  let lock: typeof import("../../src/services/lock.js");
  let publish: typeof import("../../src/pipeline/publish-news.js");
  let settings: typeof import("../../src/services/settings.js");

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: url, DISCORD_TOKEN: "x", DISCORD_CLIENT_ID: "123456789012345678", GEMINI_API_KEY: "k",
    });
    prisma = await import("../../src/database/prisma.js");
    store = new (await import("../../src/services/article-store.js")).PrismaArticleStore();
    lock = await import("../../src/services/lock.js");
    publish = await import("../../src/pipeline/publish-news.js");
    settings = await import("../../src/services/settings.js");
  });
  afterAll(async () => prisma.disconnectPrisma());

  let sourceId = "";
  beforeEach(async () => {
    const db = prisma.getPrisma();
    await db.publishedNews.deleteMany();
    await db.newsArticle.deleteMany();
    await db.newsSource.deleteMany();
    await db.processingJob.deleteMany();
    await db.botSettings.deleteMany();
    sourceId = (await db.newsSource.create({ data: { name: "S", url: "https://s.example/feed", enabled: true } })).id;
  });

  const article = (n: number) => normalizeArticle({ url: `https://a.example/${n}`, title: `Title ${n}`, publishedAt: new Date() })!;

  it("rejects duplicate articles via unique URL hash", async () => {
    expect(await store.insertIfNew(sourceId, article(1))).toBe("inserted");
    expect(await store.insertIfNew(sourceId, article(1))).toBe("duplicate");
    expect(await prisma.getPrisma().newsArticle.count()).toBe(1);
  });

  it("claims an article for processing exactly once", async () => {
    await store.insertIfNew(sourceId, article(1));
    const [a, b] = await Promise.all([store.claimForProcessing(5, new Date()), store.claimForProcessing(5, new Date())]);
    expect(a.length + b.length).toBe(1);
  });

  it("database-backed lock: exclusive, releasable, and stealable after expiry", async () => {
    const first = await lock.acquireLock("test-lock", 60_000);
    expect(first.acquired).toBe(true);
    const second = await lock.acquireLock("test-lock", 60_000);
    expect(second.acquired).toBe(false);
    if (first.acquired) await lock.releaseLock(first.handle, { ok: true });
    const third = await lock.acquireLock("test-lock", 1);
    expect(third.acquired).toBe(true);
    await new Promise((r) => setTimeout(r, 20)); // let TTL expire (simulated crashed holder)
    const stolen = await lock.acquireLock("test-lock", 60_000);
    expect(stolen.acquired).toBe(true);
  });

  it("recoverInterruptedJobs frees expired RUNNING jobs", async () => {
    await lock.acquireLock("crashed", 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(await lock.recoverInterruptedJobs()).toBe(1);
    expect((await lock.acquireLock("crashed", 60_000)).acquired).toBe(true);
  });

  async function readyArticle(n: number) {
    await store.insertIfNew(sourceId, article(n));
    const [claimed] = await store.claimForProcessing(1, new Date());
    await store.markReady(claimed!.id, validAi(), "test");
    return claimed!.id;
  }
  const opts = { maxPerCycle: 10, minImportance: "low" as const, maxAgeHours: 48 };

  it("publishes each article once per guild/channel, even across repeated cycles", async () => {
    await settings.setChannel("111111111111111111", "222222222222222222");
    await readyArticle(1);
    const sent: string[] = [];
    const sender: MessageSender = {
      async send(channelId, a) { sent.push(`${channelId}:${a.url}`); return { messageId: `m${sent.length}` }; },
      async findExisting() { return null; },
    };
    expect((await publish.publishReadyArticles(sender, opts)).published).toBe(1);
    expect((await publish.publishReadyArticles(sender, opts)).published).toBe(0);
    expect(sent).toHaveLength(1);

    // The DB itself forbids a second row for the same article/guild/channel.
    const id = (await prisma.getPrisma().newsArticle.findFirstOrThrow()).id;
    await expect(
      prisma.getPrisma().publishedNews.create({ data: { articleId: id, guildId: "111111111111111111", channelId: "222222222222222222" } }),
    ).rejects.toThrow();
  });

  it("does not publish while paused, and publishes after resume", async () => {
    await settings.setChannel("111111111111111111", "222222222222222222");
    await settings.setPaused("111111111111111111", true);
    await readyArticle(1);
    const sender: MessageSender = { send: async () => ({ messageId: "m" }), findExisting: async () => null };
    expect((await publish.publishReadyArticles(sender, opts)).published).toBe(0);
    await settings.setPaused("111111111111111111", false);
    expect((await publish.publishReadyArticles(sender, opts)).published).toBe(1);
  });

  it("retries transient failures and marks permanent ones FAILED", async () => {
    await settings.setChannel("111111111111111111", "222222222222222222");
    await readyArticle(1);
    let n = 0;
    const flaky: MessageSender = {
      async send() { if (n++ === 0) throw new Error("temporary"); return { messageId: "ok" }; },
      async findExisting() { return null; },
    };
    expect((await publish.publishReadyArticles(flaky, opts)).failed).toBe(1);
    expect((await publish.publishReadyArticles(flaky, opts)).published).toBe(1);
  });

  it("recovers an ambiguous SENDING row: published if the message exists, re-queued otherwise", async () => {
    await settings.setChannel("111111111111111111", "222222222222222222");
    const id = await readyArticle(1);
    const db = prisma.getPrisma();
    const row = await db.publishedNews.create({ data: { articleId: id, guildId: "111111111111111111", channelId: "222222222222222222", status: "SENDING", attempts: 1 } });
    await db.$executeRaw`UPDATE "PublishedNews" SET "updatedAt" = NOW() - INTERVAL '10 minutes' WHERE id = ${row.id}`;

    const found: MessageSender = { send: async () => ({ messageId: "x" }), findExisting: async () => "existing-msg" };
    expect(await publish.recoverStaleSending(found)).toBe(1);
    expect(await db.publishedNews.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "PUBLISHED", messageId: "existing-msg" });

    await db.publishedNews.update({ where: { id: row.id }, data: { status: "SENDING" } });
    await db.$executeRaw`UPDATE "PublishedNews" SET "updatedAt" = NOW() - INTERVAL '10 minutes' WHERE id = ${row.id}`;
    const missing: MessageSender = { send: async () => ({ messageId: "x" }), findExisting: async () => null };
    await publish.recoverStaleSending(missing);
    expect((await db.publishedNews.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
  });
});
