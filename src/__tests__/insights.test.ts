import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ApiError,
  queryMetric,
  getSegmentBreakdown,
  listMessaging,
  createDashboard,
} from "../api-client.js";
import {
  formatMetricQuery,
  formatEvents,
  formatEventFields,
  formatKeyMetrics,
  formatPushReport,
  formatInAppReport,
  partialPrevious,
  identityProperty,
  safeProperties,
  formatDashboards,
  formatSegments,
} from "../tools/insight-formatters.js";
import { formatStatus } from "../tools/formatters.js";
import { formatFieldValues, formatJourneyReport } from "../tools/insight-formatters.js";
import { createServer } from "../server.js";
import { handleMessagingReport } from "../tools/insights.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "x",
    headers: new Headers(headers),
    json: () => Promise.resolve(data),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  process.env.GROVS_API_URL = "https://api.test.com";
});

afterEach(() => {
  delete process.env.GROVS_API_URL;
});

describe("project routes", () => {
  it("POSTs the query as JSON to the project-scoped route", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ rows: [] }));
    await queryMetric("tok", "p_1", { metric: "installs", group_by: "country", compare: true });
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.test.com/api/v1/mcp/projects/p_1/analytics/query");
    expect(opts.method).toBe("POST");
    expect(JSON.parse(opts.body)).toEqual({
      metric: "installs",
      group_by: "country",
      compare: true,
    });
  });

  it("encodes ids and maps messaging types to their routes", async () => {
    mockFetch.mockResolvedValue(jsonResponse({}));
    await getSegmentBreakdown("tok", "p 1", "s/1", "country");
    await listMessaging("tok", "p1", "in_app", { after: "x" });
    expect(mockFetch.mock.calls[0][0]).toBe(
      "https://api.test.com/api/v1/mcp/projects/p%201/segments/s%2F1/breakdown",
    );
    expect(mockFetch.mock.calls[1][0]).toBe(
      "https://api.test.com/api/v1/mcp/projects/p1/in_app_campaigns/list",
    );
  });

  it("sends dashboard widgets with filters outside the query", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ dashboard: {} }));
    await createDashboard("tok", "p1", "Onboarding", [
      {
        title: "T",
        viz: "bar",
        size: "md",
        query: { metric: "installs", group_by: "country" },
        filters: [{ field: "platform", operator: "is", value: "ios" }],
      },
    ]);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.widgets[0].query).toEqual({ metric: "installs", group_by: "country" });
    expect(body.widgets[0].filters).toEqual([{ field: "platform", operator: "is", value: "ios" }]);
  });
});

describe("structured errors", () => {
  it("keeps error_code and retry timing for rate limits", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { error: "Rate limit exceeded", error_code: "rate_limited", retry_after: 17 },
        429,
        { "Retry-After": "17" },
      ),
    );
    const err = (await queryMetric("tok", "p1", { metric: "installs" }).catch(
      (e) => e,
    )) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.errorCode).toBe("rate_limited");
    expect(err.retryAfter).toBe(17);
    expect(err.message).toContain("Wait 17s");
  });

  it("reads Retry-After from the header when the body lacks it", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "x", error_code: "rate_limited" }, 429, { "Retry-After": "9" }),
    );
    const err = (await queryMetric("tok", "p1", { metric: "installs" }).catch(
      (e) => e,
    )) as ApiError;
    expect(err.retryAfter).toBe(9);
  });

  it("explains refused identity fields and unavailable analytics", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { error: "email is not available through MCP", error_code: "field_not_allowed" },
        400,
      ),
    );
    const a = (await queryMetric("tok", "p1", { metric: "installs" }).catch((e) => e)) as ApiError;
    expect(a.message).toContain("Identifiers and identity-like properties");
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "down", error_code: "clickhouse_unavailable" }, 503),
    );
    const b = (await queryMetric("tok", "p1", { metric: "installs" }).catch((e) => e)) as ApiError;
    expect(b.message).toContain("temporarily unavailable");
  });
});

describe("formatMetricQuery", () => {
  const data = {
    total: { value: 120, previous: 100 },
    rows: [
      { key: "RO", label: "RO", value: 80, previous: 50 },
      { key: "DE", label: "DE", value: 40, previous: 50 },
    ],
    other: null,
    previous_range: { start: "2026-08-24", end: "2026-09-21" },
  };

  it("shows totals and per-group change when the windows match", () => {
    const out = formatMetricQuery(data, {
      metric: "installs",
      group_by: "country",
      start_date: "2026-09-22",
      end_date: "2026-10-20",
    });
    expect(out).toContain("Total: 120 (previous 100, +20.0%)");
    expect(out).toContain("| RO | 80 | 50 | +60.0% |");
  });

  it("drops the % change when retention shortened the previous window", () => {
    const clipped = { ...data, previous_range: { start: "2026-09-15", end: "2026-09-21" } };
    const out = formatMetricQuery(clipped, {
      metric: "installs",
      group_by: "country",
      start_date: "2026-09-22",
      end_date: "2026-10-20",
    });
    expect(out).toContain("only partly retained");
    expect(out).not.toContain("+20.0%");
    expect(out).not.toContain("change |");
  });

  it("detects a partial window", () => {
    expect(
      partialPrevious(
        { start: "2026-09-15", end: "2026-09-21" },
        { metric: "m", end_date: "2026-10-20" },
      ),
    ).not.toBeNull();
    expect(
      partialPrevious(
        { start: "2026-08-24", end: "2026-09-21" },
        { metric: "m", end_date: "2026-10-20" },
      ),
    ).toBeNull();
  });

  it("renders a series as a date table", () => {
    const series = {
      total: { value: 3 },
      rows: [
        {
          key: "all",
          label: "All",
          value: 3,
          points: [
            { date: "2026-10-01", value: 1 },
            { date: "2026-10-02", value: 2 },
          ],
        },
      ],
    };
    const out = formatMetricQuery(series, { metric: "opens" });
    expect(out).toContain("| 2026-10-02 | 2 |");
  });
});

describe("identity stripping", () => {
  it("event rows keep content but never identifiers or identity-looking properties", () => {
    const out = formatEvents({
      data: [
        {
          event_name: "checkout",
          platform: "ios",
          country: "RO",
          created_at: "2026-10-01T10:00:00Z",
          visitor_id: 42,
          device_id: 7,
          sdk_identifier: "ana@x.io",
          session_id: "s1",
          visitor_uuid: "u-1",
          properties: { plan: "pro", email: "ana@x.io", customer_id: "c9", Phone: "1" },
        },
      ],
    });
    expect(out).toContain("event_name=checkout");
    expect(out).toContain('"plan":"pro"');
    for (const leaked of ["ana@x.io", "c9", "visitor_id", "device_id", "u-1", "s1", "Phone"])
      expect(out).not.toContain(leaked);
  });

  it("field listings keep link/campaign ids but drop identity fields and user attributes", () => {
    const out = formatEventFields({
      fields: [
        { name: "link_id", type: "attribute" },
        { name: "visitor_id", type: "attribute" },
        { name: "plan", type: "property" },
        { name: "email", type: "property" },
        { name: "user.tier", type: "user_attribute" },
        { name: "purchase.product_id", type: "purchase" },
      ],
    });
    expect(out).toContain("link_id");
    expect(out).toContain("plan");
    expect(out).toContain("purchase.product_id");
    expect(out).not.toContain("visitor_id");
    expect(out).not.toContain("email");
    expect(out).not.toContain("user.tier");
  });
});

describe("reports", () => {
  it("labels push counters as lifetime and the experiment with its period", () => {
    const out = formatPushReport({
      campaign: {
        name: "Launch",
        status: "sent",
        report: { targeted: 100, delivered: 80, opened: 20 },
      },
      experiment: {
        groups: [{ id: "a", exposed: 50, converted: 5, conversion_rate: 0.1, revenue_cents: 0 }],
      },
      period: "2026-10-01 → 2026-10-07",
    });
    expect(out).toContain("Lifetime totals");
    expect(out).toContain("25.0% of delivered");
    expect(out).toContain("Experiment (2026-10-01 → 2026-10-07)");
  });

  it("omits the experiment section when there is none", () => {
    const out = formatInAppReport({
      campaign: { name: "W" },
      report: { totals: { views: 3 } },
      experiment: null,
      period: "p",
    });
    expect(out).not.toContain("Experiment");
  });

  it("key metrics show money in dollars and point comparisons to query_metric", () => {
    const out = formatKeyMetrics({
      metrics: { installs: 12, revenue: 12345, returning_rate: 0.25 },
      unsupported_metrics: [],
    });
    expect(out).toContain("revenue: $123.45");
    expect(out).toContain("returning_rate: 25%");
    expect(out).toContain("compare: true");
  });
});

describe("registration", () => {
  it("registers the 15 new tools next to the original 16", () => {
    const server = createServer();
    const names = Object.keys(
      (server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools,
    );
    expect(names).toHaveLength(31);
    for (const n of [
      "query_metric",
      "get_key_metrics",
      "get_retention",
      "list_event_fields",
      "get_field_values",
      "search_events",
      "list_dashboards",
      "create_dashboard",
      "list_segments",
      "get_segment_fields",
      "estimate_segment",
      "create_segment",
      "get_segment_breakdown",
      "list_messaging_campaigns",
      "get_messaging_report",
    ]) {
      expect(names).toContain(n);
    }
  });
});

describe("handleMessagingReport", () => {
  const urls = () =>
    mockFetch.mock.calls.map((c) =>
      String(c[0]).replace("https://api.test.com/api/v1/mcp/projects/p1/", ""),
    );

  it("fetches comments only for an in-app message that asks a question", async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ in_app_campaign: { name: "W", content: {} } }))
      .mockResolvedValueOnce(jsonResponse({ experiment: null }))
      .mockResolvedValueOnce(jsonResponse({ report: { totals: {} } }));
    await handleMessagingReport("tok", "p1", "in_app", "c1", {});
    expect(urls()).toEqual([
      "in_app_campaigns/c1",
      "in_app_campaigns/c1/experiment",
      "in_app_campaigns/c1/report",
    ]);

    mockFetch.mockReset();
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse({ in_app_campaign: { name: "S", content: { question: { type: "stars" } } } }),
      )
      .mockResolvedValueOnce(jsonResponse({ experiment: null }))
      .mockResolvedValueOnce(jsonResponse({ report: { totals: {} } }))
      .mockResolvedValueOnce(jsonResponse({ comments: [{ value: "1", comment: "slow app" }] }));
    const out = await handleMessagingReport("tok", "p1", "in_app", "c2", { from: "2026-10-01" });
    expect(urls()).toContain("in_app_campaigns/c2/comments");
    expect(out.content[0].text).toContain("slow app");
    expect(out.content[0].text).toContain("2026-10-01 → today");
  });

  it("a push report is the campaign plus its experiment, and a journey report is one call", async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ push_campaign: { name: "P", report: {} } }))
      .mockResolvedValueOnce(jsonResponse({ experiment: null }));
    await handleMessagingReport("tok", "p1", "push", "c1", {});
    expect(urls()).toEqual(["push_campaigns/c1", "push_campaigns/c1/experiment"]);

    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(jsonResponse({ report: { entered: 3, left: {}, steps: {} } }));
    await handleMessagingReport("tok", "p1", "journey", "j1", {});
    expect(urls()).toEqual(["journeys/j1/report"]);
  });
});

describe("identity matching, redaction and response checks", () => {
  it("matches identity names in any casing but leaves business ids alone", () => {
    for (const k of [
      "email",
      "userId",
      "customerEmail",
      "phoneNumber",
      "fullName",
      "user.email",
      "idfa",
    ]) {
      expect(identityProperty(k)).toBe(true);
    }
    for (const k of [
      "product_id",
      "order_id",
      "plan_id",
      "product_name",
      "plan",
      "transaction_id",
    ]) {
      expect(identityProperty(k)).toBe(false);
    }
  });

  it("strips identity keys inside nested properties", () => {
    expect(safeProperties({ plan: "pro", user: { email: "a@b.c", tier: 2 } })).toEqual({
      plan: "pro",
      user: { tier: 2 },
    });
  });

  it("hides identity values in saved dashboard filters", () => {
    const out = formatDashboards({
      dashboards: [
        {
          id: 1,
          name: "D",
          widgets: [
            {
              title: "W",
              query: { metric: "installs" },
              filters: [
                { field: "sdk_identifier", operator: "is", value: "person@example.test" },
                { field: "properties.customerEmail", operator: "is", value: "x@y.z" },
                { field: "country", operator: "is", value: "RO" },
              ],
            },
          ],
        },
      ],
    });
    expect(out).not.toContain("person@example.test");
    expect(out).not.toContain("x@y.z");
    expect(out).toContain("country is RO");
  });

  it("shows the feature flags from get_status", () => {
    const out = formatStatus({
      user: { name: "A", email: "a@b.c" },
      instances: [
        {
          id: "i1",
          production: { name: "App", id: "p1" },
          test: { id: "t1" },
          features: {
            analytics: true,
            segments: false,
            push_campaigns: true,
            in_app: true,
            journeys: true,
          },
        },
      ],
    });
    expect(out).toContain("App (i1): analytics, push_campaigns, in_app, journeys");
    expect(out).not.toMatch(/i1\): .*segments/);
  });

  it("says when confidence is not available instead of 0%", () => {
    const out = formatPushReport({
      campaign: { report: {} },
      experiment: { lift: 0.2, confidence: null, groups: [] },
      period: "p",
    });
    expect(out).toContain("not enough data yet");
    expect(out).not.toContain("confidence 0%");
  });

  it("warns about a changed response shape instead of reporting nothing", () => {
    expect(formatSegments({ items: [] })).toContain(
      'Unexpected API response: "segments" is missing',
    );
    expect(formatMetricQuery({ total: {}, rows: "x" }, { metric: "m" })).toContain(
      '"rows" is string, expected array',
    );
  });

  it("builds series dates from the first row that has points", () => {
    const out = formatMetricQuery(
      {
        total: { value: 1 },
        rows: [
          { key: "a", label: "A", value: 0, points: [] },
          { key: "b", label: "B", value: 1, points: [{ date: "2026-10-01", value: 1 }] },
        ],
      },
      { metric: "opens", group_by: "platform" },
    );
    expect(out).toContain("| 2026-10-01 |");
  });

  it("ignores an HTTP-date Retry-After header", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "x", error_code: "rate_limited" }, 429, {
        "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT",
      }),
    );
    const err = (await queryMetric("tok", "p1", { metric: "installs" }).catch(
      (e) => e,
    )) as ApiError;
    expect(err.retryAfter).toBeUndefined();
    expect(err.message).toContain("Wait 60s");
  });

  it("labels a report without a start date with the 92-day cap", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ report: { entered: 0, left: {}, steps: {} } }));
    const out = await handleMessagingReport("tok", "p1", "journey", "j1", {});
    expect(out.content[0].text).toContain("at most the last 92 days");
  });
});

describe("field values, journey splits and property filters", () => {
  it("names links and campaigns in field values", () => {
    expect(
      formatFieldValues({ values: [{ id: 7, name: "Summer campaign" }] }, "campaign_id"),
    ).toContain("Summer campaign (7)");
  });

  it("shows journey split experiments", () => {
    const out = formatJourneyReport({
      report: {
        entered: 1,
        left: {},
        steps: {},
        goal: null,
        paths: { s2: { groups: [{ id: "a", exposed: 4, revenue_cents: 0 }] } },
      },
      period: "p",
    });
    expect(out).toContain("Experiment (split s2, p)");
    expect(out).toContain("| a | 4 |");
  });

  it("sends filter fields as bare property keys", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ total: {}, rows: [] }));
    const server = createServer();
    const tool = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { handler: (args: unknown, extra: unknown) => Promise<unknown> }
        >;
      }
    )._registeredTools.query_metric;
    await tool.handler(
      {
        project_id: "p1",
        metric: "installs",
        filters: [{ field: "properties.plan", operator: "is", value: "pro" }],
      },
      { authInfo: { token: "t" } },
    );
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).filters).toEqual([
      { field: "plan", operator: "is", value: "pro" },
    ]);
  });
});

describe("experiment confidence and nested names", () => {
  it("shows per-variant confidence when there is no holdout lift", () => {
    const out = formatPushReport({
      campaign: { report: {} },
      experiment: {
        lift: null,
        confidence: null,
        groups: [
          {
            id: "a",
            exposed: 100,
            converted: 10,
            conversion_rate: 0.1,
            confidence: null,
            revenue_cents: 0,
          },
          {
            id: "b",
            exposed: 100,
            converted: 20,
            conversion_rate: 0.2,
            confidence: 0.97,
            revenue_cents: 0,
          },
        ],
      },
      period: "p",
    });
    expect(out).toContain("| b | 100 |");
    expect(out).toMatch(/\| b .*\| 97% \|/);
  });

  it("shows top-level confidence even when lift is unavailable", () => {
    const out = formatPushReport({
      campaign: { report: {} },
      experiment: { lift: null, confidence: 0.9, groups: [] },
      period: "p",
    });
    expect(out).toContain("confidence 90%");
  });

  it("keeps a nested name but drops a top-level one", () => {
    expect(safeProperties({ name: "Ana", product: { name: "Shoe", email: "x" } })).toEqual({
      product: { name: "Shoe" },
    });
  });
});
