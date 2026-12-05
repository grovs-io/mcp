import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
}));

const api = await import("../api-client.js");

beforeEach(() => {
  vi.mocked(api.projectPost).mockReset();
});

const m = await import("../tools/messaging.js");

const experiment = {
  goal: { event: "checkout", window_hours: 72 },
  control_group: 10,
  groups: [
    {
      id: "a",
      exposed: 1000,
      clicked: 100,
      click_rate: 0.1,
      converted: 50,
      conversion_rate: 0.05,
      confidence: null,
      revenue_cents: 5000,
      revenue_per_person_cents: 5,
    },
    {
      id: "control",
      exposed: 100,
      clicked: null,
      click_rate: null,
      converted: 3,
      conversion_rate: 0.03,
      confidence: null,
      revenue_cents: 0,
      revenue_per_person_cents: 0,
    },
  ],
  lift: 0.6667,
  confidence: 0.97,
  added_conversions: 20,
  more_people_needed: null,
  revenue_lift: null,
  added_revenue_cents: null,
};

describe("lists", () => {
  it("passes paging and status, and shows next_after", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      push_campaigns: [
        {
          id: "c1",
          name: "Promo",
          status: "sent",
          audience: { type: "segment", recipients_count: 10 },
          report: { delivered: 9, opened: 3 },
        },
      ],
      truncated: true,
      next_after: "c1",
    });
    const text = (await m.handleListPush("t", { project_id: "p1", status: "sent", limit: 1 }))
      .content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p1", "push_campaigns/list", {
      status: "sent",
      limit: 1,
    });
    expect(text).toContain("| c1 | Promo | sent |");
    expect(text).toContain('after: "c1"');
  });
});

describe("get_experiment_results", () => {
  it("routes by kind and formats the result", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ experiment });
    const text = (
      await m.handleExperiment("t", { project_id: "p1", kind: "in_app", campaign_id: "x1" })
    ).content[0].text;
    expect(vi.mocked(api.projectPost).mock.calls[0][2]).toBe("in_app_campaigns/x1/experiment");
    expect(text).toContain("Lift: +66.7%");
    expect(text).toContain("Confidence: 97.0%");
    expect(text).toContain("| control | 100 |");
  });

  it("explains a missing experiment", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ experiment: null });
    const text = (
      await m.handleExperiment("t", { project_id: "p1", kind: "push", campaign_id: "c1" })
    ).content[0].text;
    expect(text).toContain("no experiment or control group");
  });

  it("checks the report range before calling", async () => {
    await expect(
      m.handleExperiment("t", {
        project_id: "p1",
        kind: "push",
        campaign_id: "c1",
        from: "2026-01-01",
        to: "2026-12-01",
      }),
    ).rejects.toThrow(/92 days/);
  });
});

describe("in-app report and comments", () => {
  it("formats totals and click rate", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      report: {
        totals: {
          views: 200,
          clicks: 20,
          dismissals: 50,
          unique_viewers: 150,
          unique_clickers: 18,
          click_rate: 0.1,
        },
        trend: [],
        platforms: [{ platform: "ios", views: 120, clicks: 15, dismissals: 30 }],
        buttons: [],
        eligible_devices: 1000,
        answers: null,
      },
    });
    const text = (
      await m.handleInAppReport("t", { project_id: "p1", campaign_id: "x1", by: "day" })
    ).content[0].text;
    expect(text).toContain("Views: 200 (150 people) | Clicks: 20 (18 people) | Click rate: 10.0%");
    expect(text).toContain("| ios | 120 | 15 | 30 |");
  });

  it("joins answer values into the comma string the backend wants", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ comments: [], next_before: null });
    await m.handleInAppComments("t", { project_id: "p1", campaign_id: "x1", values: ["1", "2"] });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toEqual({ values: "1,2" });
  });
});

describe("journey report", () => {
  it("formats funnel counts and steps", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      report: {
        entered: 100,
        held: 5,
        active: 20,
        left: { finished: 60, goal: 10, expired: 5 },
        steps: { s1: { reached: 100, now: 10, branches: {} } },
        goal: null,
        paths: {},
      },
    });
    const text = (await m.handleJourneyReport("t", { project_id: "p1", journey_id: "j1" }))
      .content[0].text;
    expect(text).toContain("Entered: 100 | Active now: 20 | Held back: 5");
    expect(text).toContain("| s1 | 100 | 10 |");
  });
});

describe("registerMessagingTools", () => {
  it("registers the messaging tools", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    m.registerMessagingTools(server);
    const client = new Client({ name: "c", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "list_push_campaigns",
        "get_push_campaign",
        "list_in_app_messages",
        "get_in_app_message",
        "get_in_app_report",
        "list_in_app_comments",
        "list_journeys",
        "get_journey_report",
        "get_experiment_results",
      ].sort(),
    );
  });
});
