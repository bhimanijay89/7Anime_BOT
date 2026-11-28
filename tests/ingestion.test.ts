import { describe, expect, it } from "vitest";
import { parseFeedXml } from "../src/ingestion/rss.adapter.js";
import { normalizeArticle } from "../src/ingestion/normalizer.js";
import { ingestItems } from "../src/ingestion/fetcher.js";
import { FakeArticleStore } from "./helpers.js";

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Test</title>
<item>
  <title>New Anime &amp; Movie Announced</title>
  <link>https://www.example.com/news/1?utm_source=rss</link>
  <guid>g-1</guid>
  <pubDate>Mon, 10 Nov 2025 10:00:00 GMT</pubDate>
  <description>&lt;p&gt;A &lt;b&gt;big&lt;/b&gt; announcement.&lt;/p&gt;</description>
  <media:content url="https://img.example.com/a.jpg" medium="image"/>
</item>
<item>
  <title>Same story again</title>
  <link>http://example.com/news/1/</link>
  <description>dup of first by URL</description>
</item>
<item><title>No link here</title></item>
<item>
  <title>Image in HTML</title>
  <link>https://example.com/news/3</link>
  <content:encoded><![CDATA[<img src="https://img.example.com/b.png"/><p>text</p>]]></content:encoded>
</item>
</channel></rss>`;

describe("RSS parsing", () => {
  it("parses items, skips ones without links, extracts images", async () => {
    const items = await parseFeedXml(RSS);
    expect(items).toHaveLength(3);
    expect(items[0]?.title).toBe("New Anime & Movie Announced");
    expect(items[0]?.imageUrl).toBe("https://img.example.com/a.jpg");
    expect(items[2]?.imageUrl).toBe("https://img.example.com/b.png");
    expect(items[0]?.publishedAt?.toISOString()).toBe("2025-11-10T10:00:00.000Z");
  });
  it("rejects malformed XML", async () => {
    await expect(parseFeedXml("<rss><channel><item>")).rejects.toThrow();
  });
});

describe("normalizeArticle", () => {
  it("cleans html, normalizes URL and computes hashes", async () => {
    const [raw] = await parseFeedXml(RSS);
    const n = normalizeArticle(raw!)!;
    expect(n.normalizedUrl).toBe("https://example.com/news/1");
    expect(n.description).toBe("A big announcement.");
    expect(n.urlHash).toHaveLength(64);
  });
  it("returns null for unusable items", () => {
    expect(normalizeArticle({ url: "nope", title: "x" })).toBeNull();
    expect(normalizeArticle({ url: "https://a.com/x", title: "   " })).toBeNull();
  });
  it("ignores non-https images and far-future dates", () => {
    const n = normalizeArticle({ url: "https://a.com/x", title: "T", imageUrl: "http://a.com/i.png", publishedAt: new Date(Date.now() + 10 * 864e5) })!;
    expect(n.imageUrl).toBeNull();
    expect(n.publishedAt).toBeNull();
  });
});

describe("duplicate detection", () => {
  it("stores each article once even when URLs differ only cosmetically", async () => {
    const store = new FakeArticleStore();
    const items = await parseFeedXml(RSS);
    const first = await ingestItems(store, "s1", items);
    expect(first).toMatchObject({ discovered: 2, duplicates: 1 }); // item 2 is a URL-duplicate of item 1
    const second = await ingestItems(store, "s1", items);
    expect(second).toMatchObject({ discovered: 0, duplicates: 3 });
    expect(store.rows.size).toBe(2);
  });
});
