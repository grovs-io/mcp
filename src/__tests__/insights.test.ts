import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../api-client.js", () => ({
  HEAVY_TIMEOUT_MS: 95_000,
  projectPost: vi.fn(),
}));

import * as api from "../api-client.js";

beforeEach(() => {
  vi.mocked(api.projectPost).mockReset();
});

const { handleQueryMetric, handleKeyMetrics, handleRetention } =
  await import("../tools/insights.js");

describe("query_metric", () => {
  it("posts the query without project_id, using the heavy timeout", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metric: "installs",
      group_by: null,
      rows: [{ key: "all", label: "All", value: 10, previous: null, points: null }],
      other: null,
      total: { value: 10, previous: null },
    });
    await handleQueryMetric("t", {
      project_id: "p1",
      metric: "installs",
      start_date: "2026-11-01",
    });
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p1",
      "analytics/query",
      { metric: "installs", start_date: "2026-11-01" },
      { timeoutMs: api.HEAVY_TIMEOUT_MS },
    );
  });

  it("refuses identity group_by before calling the API", async () => {
    await expect(
      handleQueryMetric("t", { project_id: "p1", metric: "views", group_by: "properties.email" }),
    ).rejects.toThrow(/not available through MCP/);
    expect(api.projectPost).not.toHaveBeenCalled();
  });

  it("formats grouped rows with comparison", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metric: "installs",
      group_by: "country",
      rows: [{ key: "RO", label: "RO", value: 120, previous: 100, points: null }],
      other: { key: "__other__", label: "Other", value: 5, previous: 5, points: null },
      total: { value: 125, previous: 105 },
      previous_range: { start: "2026-10-02", end: "2026-10-31" },
    });
    const res = await handleQueryMetric("t", {
      project_id: "p1",
      metric: "installs",
      group_by: "country",
      compare: true,
    });
    const text = res.content[0].text;
    expect(text).toContain("Total: 125 | Previous: 105 (+19.0%)");
    expect(text).toContain("| RO | 120 | 100 | +20.0% |");
    expect(text).toContain("| Other | 5 | 5 | +0.0% |");
    expect(text).toContain("Previous period: 2026-10-02 to 2026-10-31");
  });

  it("prints time series points", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metric: "opens",
      group_by: null,
      rows: [
        {
          key: "all",
          label: "All",
          value: 3,
          previous: null,
          points: [
            { date: "2026-11-01", value: 1 },
            { date: "2026-11-02", value: 2 },
          ],
        },
      ],
      other: null,
      total: { value: 3, previous: null },
    });
    const text = (
      await handleQueryMetric("t", { project_id: "p1", metric: "opens", granularity: "day" })
    ).content[0].text;
    expect(text).toContain("All: 2026-11-01 1, 2026-11-02 2");
  });
});

describe("get_key_metrics", () => {
  it("formats money and notes unsupported metrics", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metrics: {
        views: 10,
        installs: 2,
        new_users: 1,
        returning_users: 1,
        returning_rate: 0.5,
        total_users: 2,
        revenue: 0,
        arpu: 0,
        arppu: 0,
      },
      unsupported_metrics: ["revenue", "arpu"],
    });
    const text = (
      await handleKeyMetrics("t", {
        project_id: "p1",
        filters: [{ field: "country", operator: "is", value: "RO" }],
      })
    ).content[0].text;
    expect(text).toContain("Views: 10");
    expect(text).toContain("Not available with these filters: revenue, arpu");
    expect(text).not.toContain("Revenue:");
  });
});

describe("get_key_metrics revenue", () => {
  it("says when no revenue was recorded", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metrics: { views: 1, revenue: 0, units_sold: 0, arpu: 0, arppu: 0 },
      unsupported_metrics: [],
    });
    const text = (await handleKeyMetrics("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Revenue: none recorded in this period");
  });
});

describe("get_retention", () => {
  it("prints rates as percentages and null as not enough data", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      day_1: 42.5,
      day_7: 20,
      day_30: null,
      day_1_users: 100,
      day_7_users: 80,
      day_30_users: 0,
      sparkline: [],
      median_churn_day: 7,
    });
    const text = (await handleRetention("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Day 1: 42.5% (of 100 users)");
    expect(text).toContain("Day 30: not enough data");
    expect(text).toContain("Median churn day: 7");
  });
});
