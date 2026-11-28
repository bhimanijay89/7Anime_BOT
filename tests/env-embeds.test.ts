
import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env.js";
import { buildNewsEmbed } from "../src/bot/embeds.js";
import { safeErrorMessage } from "../src/utils/logger.js";

const good = {
  DISCORD_TOKEN: "x",
  DISCORD_CLIENT_ID: "123456789012345678",
  GEMINI_API_KEY: "test-gemini-key",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
};

describe("environment validation", () => {
  it("accepts a minimal valid environment and applies defaults", () => {
    const env = parseEnv(good);
    expect(env.FETCH_INTERVAL_MINUTES).toBe(60);
    expect(env.TIMEZONE).toBe("Asia/Kolkata");
    expect(env.GEMINI_MODEL).toBe("gemini-2.5-flash");
  });

  it("treats empty .env values as missing and lists every problem without echoing secrets", () => {
    let msg = "";
    try {
      parseEnv({
        DISCORD_TOKEN: "",
        DATABASE_URL: "mysql://secret-pass@host",
      });
    } catch (e) {
      msg = (e as Error).message;
    }

    expect(msg).toMatch(/DISCORD_TOKEN is required/);
    expect(msg).toMatch(/GEMINI_API_KEY/);
    expect(msg).toMatch(/DATABASE_URL must start with postgresql/);
    expect(msg).not.toMatch(/secret-pass/);
  });

  it("empty optional IDs are allowed; malformed IDs are rejected", () => {
    expect(
      parseEnv({
        ...good,
        DISCORD_GUILD_ID: "",
        DISCORD_NEWS_CHANNEL_ID: "",
      }).DISCORD_GUILD_ID,
    ).toBeUndefined();

    expect(() =>
      parseEnv({ ...good, DISCORD_GUILD_ID: "abc" }),
    ).toThrow(/snowflake/);
  });
});

describe("error redaction", () => {
  it("removes DB URLs and API keys from messages", () => {
    const out = safeErrorMessage(
      new Error("failed postgresql://user:pw@db:5432/x with sk-abcdefghijklmnop"),
    );

    expect(out).not.toContain("pw@");
    expect(out).not.toContain("sk-abcdefghijklmnop");
  });
});

describe("Discord embed", () => {
  const article = {
    url: "https://example.com/a",
    headline: "Headline",
    title: "Title",
    summaryEn: "English text",
    summaryHinglish: "Hinglish text",
    category: "Anime Sequel",
    importance: "high",
    imageUrl: "https://img.example.com/a.png",
    publishedAt: new Date("2025-11-10T10:00:00Z"),
    sourceName: "Src",
  };

  it("contains both languages in ONE embed with link, category, importance, source, image, timestamp", () => {
    const e = buildNewsEmbed(article).toJSON();
    const text = JSON.stringify(e.fields);

    expect(e.title).toBe("Headline");
    expect(e.url).toBe(article.url);
    expect(text).toContain("English text");
    expect(text).toContain("Hinglish text");
    expect(text).toContain("Anime Sequel");
    expect(text).toContain("High");
    expect(text).toContain("Src");
    expect(e.image?.url).toBe(article.imageUrl);
    expect(e.timestamp).toBe("2025-11-10T10:00:00.000Z");
  });

  it("respects Discord limits and ignores non-https images", () => {
    const e = buildNewsEmbed({
      ...article,
      headline: "x".repeat(500),
      summaryEn: "y".repeat(3000),
      imageUrl: "http://a.com/i.png",
    }).toJSON();

    expect(e.title!.length).toBeLessThanOrEqual(256);
    expect(e.fields!.every((f) => f.value.length <= 1024)).toBe(true);
    expect(e.image).toBeUndefined();
  });
});
