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

describe("get_key_metrics series failure", () => {
  it("shows the key metrics plus a note when the series call fails", async () => {
    vi.mocked(api.projectPost)
      .mockResolvedValueOnce({
        metrics: { views: 10, installs: 2, new_users: 1, returning_users: 1, total_users: 2 },
        unsupported_metrics: [],
      })
      .mockRejectedValueOnce(new Error("boom"));
    const text = (await handleKeyMetrics("t", { project_id: "p1", series: "installs" })).content[0]
      .text;
    expect(text).toContain("Views: 10");
    expect(text).toContain("Series not available: boom");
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

describe("key metrics for real revenue periods", () => {
  const base = {
    views: 5400,
    link_views: 3100,
    opens: 900,
    installs: 301,
    link_driven_installs: 120,
    organic_installs: 181,
    reinstalls: 165,
    app_opens: 724,
    referred_users: 3,
    new_users: 250,
    returning_users: 50,
    returning_rate: 0.1667,
    total_users: 300,
  };

  it("shows sales, ARPU and ARPPU in dollars", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metrics: {
        ...base,
        revenue: 45990,
        units_sold: 46,
        first_time_purchases: 30,
        cancellations: 2,
        arpu: 153.3,
        arppu: 1533.0,
      },
      unsupported_metrics: [],
    });
    const text = (await handleKeyMetrics("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Installs: 301 (from links: 120, organic: 181) | Reinstalls: 165");
    expect(text).toContain("Users: 300 (new 250, returning 50, 16.7% returning)");
    expect(text).toContain(
      "Revenue: $459.90 | Units sold: 46 | First-time purchases: 30 | Cancellations: 2",
    );
    expect(text).toContain("ARPU: $1.53 | ARPPU: $15.33");
  });

  it("shows negative net revenue when refunds outweigh sales instead of saying none", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metrics: {
        ...base,
        revenue: -4500,
        units_sold: 0,
        first_time_purchases: 0,
        cancellations: 0,
        arpu: -15.0,
        arppu: 0,
      },
      unsupported_metrics: [],
    });
    const text = (await handleKeyMetrics("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Revenue: -$45.00");
    expect(text).not.toContain("none recorded");
  });
});

describe("query_metric for everyday questions", () => {
  it("compares daily installs per platform with the month before, including a new platform", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metric: "installs",
      group_by: "platform",
      rows: [
        {
          key: "ios",
          label: "ios",
          value: 180,
          previous: 150,
          points: [
            { date: "2026-11-01", value: 6 },
            { date: "2026-11-02", value: 7 },
          ],
        },
        {
          key: "web",
          label: "web",
          value: 12,
          previous: 0,
          points: [{ date: "2026-11-02", value: 12 }],
        },
      ],
      other: null,
      total: { value: 192, previous: 150 },
      previous_range: { start: "2026-10-02", end: "2026-10-31" },
    });
    const text = (
      await handleQueryMetric("t", {
        project_id: "p1",
        metric: "installs",
        group_by: "platform",
        granularity: "day",
        compare: true,
        start_date: "2026-11-01",
        end_date: "2026-11-30",
      })
    ).content[0].text;
    expect(text).toContain("# installs by platform (2026-11-01 to 2026-11-30)");
    expect(text).toContain("Total: 192 | Previous: 150 (+28.0%)");
    expect(text).toContain("| ios | 180 | 150 | +20.0% |");
    expect(text).toContain("| web | 12 | 0 | new |");
    expect(text).toContain("- ios: 2026-11-01 6, 2026-11-02 7");
    expect(text).toContain("- web: 2026-11-02 12");
  });

  it("says so when a filter matches nothing", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      metric: "custom_events",
      group_by: "app_version",
      rows: [],
      other: null,
      total: { value: 0, previous: null },
    });
    const text = (
      await handleQueryMetric("t", {
        project_id: "p1",
        metric: "custom_events",
        group_by: "app_version",
        filters: [{ field: "event_name", operator: "is", value: "connect_failed" }],
      })
    ).content[0].text;
    expect(text).toContain("Total: 0");
    expect(text).toContain("No data for this period.");
  });
});

describe("retention for a young app", () => {
  it("shows not enough data for later days and only the last two weeks of the daily trend", async () => {
    const sparkline = Array.from({ length: 20 }, (_, i) => ({
      date: `2026-11-${String(i + 10).padStart(2, "0")}`,
      rate: i === 19 ? null : 30 + i,
    }));
    vi.mocked(api.projectPost).mockResolvedValue({
      day_1: 31.2,
      day_7: null,
      day_30: null,
      day_1_users: 250,
      day_7_users: 0,
      day_30_users: 0,
      sparkline,
      median_churn_day: null,
    });
    const text = (await handleRetention("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Day 1: 31.2% (of 250 users)");
    expect(text).toContain("Day 7: not enough data");
    expect(text).not.toContain("Median churn day");
    const trend = text.split("Day-1 retention by first-seen day: ")[1];
    expect(trend.split(", ")).toHaveLength(14);
    expect(trend).toMatch(/^2026-11-15 35%/);
    expect(trend).toMatch(/2026-11-28 48%$/);
  });
});
