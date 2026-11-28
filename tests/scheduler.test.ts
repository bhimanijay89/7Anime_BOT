import cron from "node-cron";
import { describe, expect, it } from "vitest";
import { buildCronExpression } from "../src/scheduler/hourly.js";
import { computeBackoffMs, addJitter } from "../src/utils/retry.js";

describe("scheduler configuration", () => {
  it("60 minutes => top of every hour", () => expect(buildCronExpression(60)).toBe("0 * * * *"));
  it("supports divisors of 60 and multi-hour intervals", () => {
    expect(buildCronExpression(15)).toBe("*/15 * * * *");
    expect(buildCronExpression(120)).toBe("0 */2 * * *");
    expect(buildCronExpression(1440)).toBe("0 0 * * *");
  });
  it("rejects intervals that would drift", () => {
    expect(() => buildCronExpression(45)).toThrow();
    expect(() => buildCronExpression(90)).toThrow();
    expect(() => buildCronExpression(0)).toThrow();
  });
  it("produces expressions node-cron accepts", () => {
    for (const m of [5, 10, 30, 60, 180]) expect(cron.validate(buildCronExpression(m))).toBe(true);
  });
});

describe("retry backoff", () => {
  it("doubles each attempt and caps", () => {
    expect([1, 2, 3].map((n) => computeBackoffMs(n, 1000))).toEqual([1000, 2000, 4000]);
    expect(computeBackoffMs(30, 1000, 5000)).toBe(5000);
  });
  it("jitter stays within bounds", () => {
    expect(addJitter(1000, 0.2, () => 0)).toBe(800);
    expect(addJitter(1000, 0.2, () => 1)).toBe(1200);
  });
});
