import { describe, expect, it } from "vitest";
import { normalizeUrl, sha256, titleHash, isHttpsUrl } from "../src/utils/url.js";

describe("normalizeUrl", () => {
  it("lowercases host, strips www, forces https and drops fragment", () => {
    expect(normalizeUrl("HTTP://WWW.Example.com/News/Item#top")).toBe("https://example.com/News/Item");
  });
  it("removes tracking params but keeps meaningful ones, sorted", () => {
    expect(normalizeUrl("https://a.com/p?b=2&utm_source=x&fbclid=1&a=1")).toBe("https://a.com/p?a=1&b=2");
  });
  it("removes trailing slashes and duplicate slashes", () => {
    expect(normalizeUrl("https://a.com//news///x/")).toBe("https://a.com/news/x");
    expect(normalizeUrl("https://a.com/")).toBe("https://a.com/");
  });
  it("drops default ports and credentials", () => {
    expect(normalizeUrl("https://user:pw@a.com:443/x")).toBe("https://a.com/x");
  });
  it("maps equivalent URLs to the same string", () => {
    const a = normalizeUrl("http://www.site.com/a/?utm_medium=rss");
    const b = normalizeUrl("https://site.com/a");
    expect(a).toBe(b);
  });
  it("rejects invalid and non-http URLs", () => {
    expect(normalizeUrl("not a url")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("ftp://a.com/x")).toBeNull();
  });
});

describe("hashing", () => {
  it("sha256 matches the known test vector", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("titleHash ignores case, punctuation and spacing", () => {
    expect(titleHash("Frieren: Season 2 — Announced!")).toBe(titleHash("frieren season 2 announced"));
    expect(titleHash("A")).not.toBe(titleHash("B"));
  });
  it("isHttpsUrl only accepts https", () => {
    expect(isHttpsUrl("https://a.com/i.png")).toBe(true);
    expect(isHttpsUrl("http://a.com/i.png")).toBe(false);
    expect(isHttpsUrl(undefined)).toBe(false);
  });
});
