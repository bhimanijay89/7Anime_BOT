import { describe, expect, it } from "vitest";
import { processPendingArticles, type ProcessOptions } from "../src/pipeline/process-news.js";
import { isEligibleForPublish, isStale } from "../src/pipeline/eligibility.js";
import { normalizeArticle } from "../src/ingestion/normalizer.js";
import type { Summarizer } from "../src/ai/summarizer.js";
import { FakeArticleStore, validAi } from "./helpers.js";

const NOW = new Date("2025-11-10T12:00:00Z");
const opts: ProcessOptions = {
  batchSize: 10, maxRetries: 3, maxAgeHours: 48, minConfidence: 0.6, minImportance: "low", now: () => NOW,
};

async function seed(store: FakeArticleStore, n: number, publishedAt = new Date("2025-11-10T10:00:00Z")) {
  for (let i = 0; i < n; i++) {
    const a = normalizeArticle({ url: `https://a.com/${i}-${publishedAt.getTime()}`, title: `Title ${i}`, publishedAt })!;
    await store.insertIfNew("s1", a);
  }
}
const summarizer = (fn: () => ReturnType<Summarizer["analyze"]>): Summarizer => ({ model: "test-model", analyze: fn });
const statuses = (s: FakeArticleStore) => [...s.rows.values()].map((r) => r.status);

describe("processPendingArticles (database processing logic)", () => {
  it("marks accepted articles READY and non-anime REJECTED", async () => {
    const store = new FakeArticleStore();
    await seed(store, 2);
    let call = 0;
    const res = await processPendingArticles(store, summarizer(async () => (call++ === 0 ? validAi() : validAi({ isAnimeRelated: false, rejectionReason: "Not anime" }))), opts);
    expect(res).toMatchObject({ claimed: 2, accepted: 1, rejected: 1 });
    expect(statuses(store).sort()).toEqual(["READY", "REJECTED"]);
  });

  it("skips stale articles without calling the AI", async () => {
    const store = new FakeArticleStore();
    await seed(store, 1, new Date("2025-11-01T00:00:00Z"));
    let calls = 0;
    const res = await processPendingArticles(store, summarizer(async () => { calls++; return validAi(); }), opts);
    expect(calls).toBe(0);
    expect(res.rejected).toBe(1);
  });

  it("retries with exponential backoff, then fails permanently", async () => {
    const store = new FakeArticleStore();
    await seed(store, 1);
    const failing = summarizer(async () => { throw new Error("429 rate limited"); });
    let now = NOW;
    const o = { ...opts, now: () => now };

    await processPendingArticles(store, failing, o);
    const row = [...store.rows.values()][0]!;
    expect(row).toMatchObject({ status: "DISCOVERED", retryCount: 1 });
    const firstDelay = row.nextAttemptAt.getTime() - NOW.getTime();

    // Not yet due: nothing is claimed.
    expect((await processPendingArticles(store, failing, o)).claimed).toBe(0);

    now = new Date(row.nextAttemptAt.getTime() + 1);
    await processPendingArticles(store, failing, o);
    expect(row.retryCount).toBe(2);
    expect(row.nextAttemptAt.getTime() - now.getTime()).toBe(firstDelay * 2);

    now = new Date(row.nextAttemptAt.getTime() + 1);
    const last = await processPendingArticles(store, failing, o);
    expect(last.failed).toBe(1);
    expect(row.status).toBe("FAILED");
  });

  it("does not reprocess finished articles and recovers stuck ones", async () => {
    const store = new FakeArticleStore();
    await seed(store, 1);
    await processPendingArticles(store, summarizer(async () => validAi()), opts);
    expect((await processPendingArticles(store, summarizer(async () => validAi()), opts)).claimed).toBe(0);

    const store2 = new FakeArticleStore();
    await seed(store2, 1);
    await store2.claimForProcessing(5, NOW); // simulate crash mid-processing
    expect(await store2.recoverStuck()).toBe(1);
    expect(statuses(store2)).toEqual(["DISCOVERED"]);
  });
});

describe("publishing eligibility", () => {
  const ready = { status: "READY", importance: "high", headline: "H", summaryEn: "E", summaryHinglish: "Hi", publishedAt: new Date("2025-11-10T10:00:00Z") };
  const base = { paused: false, hasChannel: true, minImportance: "low" as const, maxAgeHours: 48, now: NOW };
  it("allows a fresh READY article", () => expect(isEligibleForPublish(ready, base)).toBe(true));
  it("blocks when paused, no channel, wrong status or missing text", () => {
    expect(isEligibleForPublish(ready, { ...base, paused: true })).toBe(false);
    expect(isEligibleForPublish(ready, { ...base, hasChannel: false })).toBe(false);
    expect(isEligibleForPublish({ ...ready, status: "REJECTED" }, base)).toBe(false);
    expect(isEligibleForPublish({ ...ready, summaryHinglish: null }, base)).toBe(false);
  });
  it("blocks low importance and stale articles", () => {
    expect(isEligibleForPublish({ ...ready, importance: "low" }, { ...base, minImportance: "medium" })).toBe(false);
    expect(isEligibleForPublish({ ...ready, publishedAt: new Date("2025-11-01T00:00:00Z") }, base)).toBe(false);
    expect(isStale(null, 48, NOW)).toBe(false);
  });
});
