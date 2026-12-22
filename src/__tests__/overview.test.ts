import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const o = await import("../tools/overview.js");
const ins = await import("../tools/insights.js");
const heavy = { timeoutMs: api.HEAVY_TIMEOUT_MS };

beforeEach(() => vi.resetAllMocks());

describe("overview reads", () => {
  it("version distribution uses versions/distribution and a platform column each", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      entries: [
        {
          version: "2.3.0",
          release_date: "2026-11-02",
          platforms: { ios: 120, android: 80 },
          total: 200,
        },
      ],
    });
    const text = (await o.handleVersions("t", { project_id: "p", limit: 5 })).content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/versions/distribution",
      { limit: 5 },
      heavy,
    );
    expect(text).toContain("| Version | Released | ios | android | Total |");
    expect(text).toContain("| 2.3.0 | 2026-11-02 | 120 | 80 | 200 |");
  });

  it("user trends sums the period and compares", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      points: [
        {
          date: "2026-12-01",
          new_users: 10,
          previous_new_users: 8,
          revenue_usd_cents: 1299,
          previous_revenue_usd_cents: 0,
        },
        {
          date: "2026-12-02",
          new_users: 5,
          previous_new_users: 2,
          revenue_usd_cents: 0,
          previous_revenue_usd_cents: 0,
        },
      ],
    });
    const text = (await o.handleUserTrends("t", { project_id: "p", granularity: "day" })).content[0]
      .text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/user-trends",
      { granularity: "day" },
      heavy,
    );
    expect(text).toContain("New users: 15 (previous 10, +50.0%)");
    expect(text).toContain("Revenue: $12.99");
  });

  it("sources shows shares", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      sources: [{ name: "Organic", value: 120 }],
      total: 300,
    });
    const text = (await o.handleSources("t", { project_id: "p" })).content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "analytics/sources", {}, heavy);
    expect(text).toContain("| Organic | 120 | 40.0% |");
  });

  it("event volume passes filters and totals buckets", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      buckets: [
        { bucket: "2026-12-01", count: 340 },
        { bucket: "2026-12-02", count: 60 },
      ],
    });
    const filters = [{ field: "country", operator: "is" as const, value: "RO" }];
    const text = (await o.handleVolume("t", { project_id: "p", filters, bucket: "day" })).content[0]
      .text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/events/volume",
      { filters, bucket: "day" },
      heavy,
    );
    expect(text).toContain("Total: 400");
  });

  it("revenue is in cents and pages", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      data: [
        {
          product_id: "pro_monthly",
          units_sold: 40,
          first_time_purchases: 30,
          repeat_purchases: 10,
          cancellations: 2,
          total_revenue_usd_cents: 39960,
          unique_purchasers: 28,
          arppu_usd_cents: 1427.1,
        },
      ],
      page: 1,
      total_pages: 2,
    });
    const text = (await o.handleRevenue("t", { project_id: "p", sort_by: "units_sold" })).content[0]
      .text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "purchases/revenue",
      { sort_by: "units_sold" },
      heavy,
    );
    expect(text).toContain("| pro_monthly | $399.60 | 40 | 30 | 10 | 2 | 28 | $14.27 |");
    expect(text).toContain("Page 1 of 2");
  });

  it("campaign analytics shows per-campaign rows from search only", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      data: [
        {
          id: 5,
          name: "Summer",
          total_views: 10,
          total_opens: 4,
          total_installs: 2,
          total_reinstalls: 0,
          total_revenue: 0,
        },
      ],
    });
    const text = (await o.handleCampaignAnalytics("t", { project_id: "p", platform: "ios" }))
      .content[0].text;
    expect(api.projectPost).toHaveBeenCalledTimes(1);
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "campaigns/search",
      expect.objectContaining({
        platform: "ios",
        archived: false,
        sort_by: "installs",
        per_page: 10,
      }),
      heavy,
    );
    expect(text).not.toContain("All campaigns");
    expect(text).toContain("| 5 | Summer | 10 | 4 | 2 | 0 | $0.00 |");
  });

  it("campaign analytics says when nothing matched", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ data: [] });
    const text = (await o.handleCampaignAnalytics("t", { project_id: "p" })).content[0].text;
    expect(text).toContain("No campaign activity");
  });
});

describe("update_campaign", () => {
  it("PATCHes the name", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ campaign: { id: 5, name: "Autumn" } });
    const text = (
      await o.handleUpdateCampaign("t", { project_id: "p", campaign_id: 5, name: "Autumn" })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "PATCH", "p", "campaigns/5", {
      name: "Autumn",
    });
    expect(text).toContain("Autumn (ID 5)");
  });
});

describe("get_key_metrics series", () => {
  it("adds a series when asked", async () => {
    vi.mocked(api.projectPost)
      .mockResolvedValueOnce({ metrics: { views: 1 } })
      .mockResolvedValueOnce({ metric: "revenue", points: [{ date: "2026-12-01", value: 1299 }] });
    const text = (
      await ins.handleKeyMetrics("t", { project_id: "p", series: "revenue", granularity: "week" })
    ).content[0].text;
    expect(api.projectPost).toHaveBeenNthCalledWith(
      1,
      "t",
      "p",
      "analytics/key-metrics",
      {},
      heavy,
    );
    expect(api.projectPost).toHaveBeenNthCalledWith(
      2,
      "t",
      "p",
      "analytics/key-metrics/series",
      { metric: "revenue", granularity: "week" },
      heavy,
    );
    expect(text).toContain("revenue over time: 2026-12-01 $12.99");
  });

  it("makes one call without series", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ metrics: { views: 1 } });
    await ins.handleKeyMetrics("t", { project_id: "p" });
    expect(api.projectPost).toHaveBeenCalledTimes(1);
    expect(ins.formatSeries({ metric: "revenue", points: [], unsupported: true })).toContain(
      "not available",
    );
  });
});
