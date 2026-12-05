import { describe, it, expect } from "vitest";
import { z } from "zod/v4";
import { metric, filters, platform, assertReportRange } from "../tools/schemas.js";

describe("schemas", () => {
  it("accepts backend metrics only", () => {
    expect(metric.safeParse("installs").success).toBe(true);
    expect(metric.safeParse("revenue").success).toBe(false);
  });
  it("rejects desktop as a platform", () => {
    expect(platform.safeParse("desktop").success).toBe(false);
    expect(platform.safeParse("web").success).toBe(true);
  });
  it("limits filters to 25", () => {
    const one = { field: "country", operator: "is", value: "RO" };
    expect(z.object({ f: filters }).safeParse({ f: Array(26).fill(one) }).success).toBe(false);
  });
  it("rejects a report range over 92 days", () => {
    expect(() => assertReportRange("2026-01-01", "2026-06-01")).toThrow(/92 days/);
    expect(() => assertReportRange("2026-01-01", "2026-03-01")).not.toThrow();
    expect(() => assertReportRange(undefined, "2026-03-01")).not.toThrow();
  });
});
