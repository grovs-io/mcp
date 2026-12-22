import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
}));

const api = await import("../api-client.js");

beforeEach(() => {
  vi.mocked(api.projectPost).mockReset();
});

const m = await import("../tools/messaging.js");

// The placeholder the formatters print for a missing value.
const EMPTY = String.fromCharCode(0x2014);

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

  it("shows the resolved person count for a segment audience, not the empty recipient list", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      push_campaigns: [
        {
          id: "c2",
          name: "Segment push",
          status: "sent",
          audience: { type: "segment", recipients_count: 0 },
          report: { delivered: 900, opened: 300, audience: { persons: 1000, devices: 1200 } },
        },
      ],
    });
    const text = (await m.handleListPush("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("| c2 | Segment push | sent | segment (1,000) |");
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
    const client = await connect((s) => m.registerMessagingTools(s));
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name).sort();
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
        "get_journey",
        "estimate_push_audience",
        "get_engagement_settings",
      ].sort(),
    );

    // live/paused only ever apply to journey-step campaigns, which the list endpoint excludes.
    const pushStatusEnum = tools.find((t) => t.name === "list_push_campaigns")?.inputSchema
      .properties?.status.enum;
    expect(pushStatusEnum).not.toContain("live");
    expect(pushStatusEnum).not.toContain("paused");
  });
});

// Shapes match the backend responses.
function group(id: string, o: Record<string, unknown> = {}) {
  return {
    id,
    exposed: 0,
    clicked: null,
    converted: null,
    conversion_rate: null,
    click_rate: null,
    confidence: null,
    revenue_cents: 0,
    revenue_per_person_cents: null,
    ...o,
  };
}

function experimentResult(o: Record<string, unknown> = {}) {
  return {
    goal: null,
    control_group: null,
    project_control_group: 0,
    test_share: null,
    groups: [],
    lift: null,
    added_conversions: null,
    confidence: null,
    more_people_needed: null,
    revenue_lift: null,
    added_revenue_cents: null,
    ...o,
  };
}

const sentPush = {
  id: "pc_1",
  name: "Black Friday",
  title: "50% off today",
  body: "Only until midnight",
  image_url: null,
  image: null,
  sound: null,
  data: {},
  link_id: null,
  source: "dashboard",
  status: "sent",
  scheduled_at: "2026-11-27T08:00:00Z",
  local_time: false,
  timezone: "UTC",
  evaluated_at: "2026-11-27T07:59:00Z",
  started_at: "2026-11-27T08:00:02Z",
  finished_at: "2026-11-27T08:04:10Z",
  failure_reason: null,
  audience: {
    type: "segment",
    recipients_count: 0,
    segment_id: "seg_1",
    segment_definition_hash: "h",
  },
  report: {
    targeted: 12000,
    no_channel: 800,
    not_found: 50,
    queued: 0,
    delivered: 10900,
    failed: 250,
    opened: 1308,
    cancelled: 0,
    held: 0,
    waiting: 0,
    error_counts: { unregistered: 250 },
    audience: { persons: 11000, devices: 12000, incomplete: false },
  },
  created_at: "2026-11-26T10:00:00Z",
  updated_at: "2026-11-27T08:04:10Z",
  control_group: null,
  conversion: null,
  variants: null,
  test_share: null,
  winner_after_minutes: null,
  winner_by: null,
  winner_due_at: null,
  winner: null,
};

describe("experiment results in real campaigns", () => {
  it("explains a missing lift on an A/B test without a goal instead of blaming the data", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      experiment: experimentResult({
        test_share: 20,
        groups: [
          group("a", { exposed: 5000, clicked: 400, click_rate: 0.08 }),
          group("b", { exposed: 5000, clicked: 460, click_rate: 0.092, confidence: 0.9842 }),
        ],
      }),
    });
    const text = (
      await m.handleExperiment("t", { project_id: "p1", kind: "push", campaign_id: "pc_1" })
    ).content[0].text;
    expect(text).toContain("Goal: none (compared on clicks)");
    expect(text).toContain(`| b | 5,000 | 460 | 9.2% | ${EMPTY} | ${EMPTY} | 98.4% |`);
    expect(text).not.toContain("not enough data");
    expect(text).toMatch(/Lift: needs a conversion goal/);
  });

  it("explains a missing lift when there is a goal but no control group", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      experiment: experimentResult({
        goal: { event: "purchase", window_hours: 72 },
        groups: [
          group("a", {
            exposed: 800,
            clicked: 90,
            click_rate: 0.1125,
            converted: 40,
            conversion_rate: 0.05,
          }),
          group("b", {
            exposed: 800,
            clicked: 70,
            click_rate: 0.0875,
            converted: 48,
            conversion_rate: 0.06,
          }),
        ],
      }),
    });
    const text = (
      await m.handleExperiment("t", { project_id: "p1", kind: "in_app", campaign_id: "ia_1" })
    ).content[0].text;
    expect(text).toMatch(/Lift: needs a control group/);
  });

  it("reports an inconclusive test that is losing money", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      experiment: experimentResult({
        goal: { event: "purchase", window_hours: 72 },
        control_group: 10,
        groups: [
          group("a", {
            exposed: 900,
            clicked: 80,
            click_rate: 0.0889,
            converted: 27,
            conversion_rate: 0.03,
            revenue_cents: 81000,
            revenue_per_person_cents: 90,
          }),
          group("control", {
            exposed: 100,
            converted: 3,
            conversion_rate: 0.03,
            revenue_cents: 12000,
            revenue_per_person_cents: 120,
          }),
        ],
        lift: 0,
        added_conversions: 0,
        confidence: 0.5,
        more_people_needed: 1240,
        revenue_lift: -0.25,
        added_revenue_cents: -27000,
      }),
    });
    const text = (
      await m.handleExperiment("t", { project_id: "p1", kind: "push", campaign_id: "pc_1" })
    ).content[0].text;
    expect(text).toContain(`| control | 100 | ${EMPTY} | ${EMPTY} | 3 | 3.0% | ${EMPTY} | $1.20 |`);
    expect(text).toContain("Lift: +0.0% | Confidence: 50.0%");
    expect(text).toContain("Not conclusive yet: about 1,240 more people needed.");
    expect(text).toContain("Revenue lift: -25.0% | Added revenue: -$270.00");
  });
});

describe("push campaign details", () => {
  it("shows why a campaign failed and where the messages went", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      push_campaign: {
        ...sentPush,
        status: "failed",
        failure_reason: "APNs certificate expired",
      },
    });
    const text = (await m.handleGetPush("t", { project_id: "p1", campaign_id: "pc_1" })).content[0]
      .text;
    expect(text).toContain("Black Friday (ID pc_1) | Status: failed | Source: dashboard");
    expect(text).toContain("Failure: APNs certificate expired");
    expect(text).toContain("Scheduled: Nov 27, 2026 08:00 UTC");
    expect(text).toContain("Targeted: 12,000 | Delivered: 10,900 | Opened: 1,308 | Failed: 250");
  });

  it("shows a campaign created through this MCP server with source mcp", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      push_campaign: { ...sentPush, source: "mcp" },
    });
    const text = (await m.handleGetPush("t", { project_id: "p1", campaign_id: "pc_1" })).content[0]
      .text;
    expect(text).toContain("Black Friday (ID pc_1) | Status: sent | Source: mcp");
    expect(text).toContain("No device to reach: 800 | Not found: 50");
    expect(text).not.toContain("get_experiment_results");
  });

  it("points to the experiment tool only when the campaign has variants", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      push_campaign: {
        ...sentPush,
        variants: [
          { id: "a", title: "50% off", body: "Today" },
          { id: "b", title: "Half price", body: "Today" },
        ],
        test_share: 20,
      },
    });
    const text = (await m.handleGetPush("t", { project_id: "p1", campaign_id: "pc_1" })).content[0]
      .text;
    expect(text).toContain("use get_experiment_results with kind push");
  });
});

describe("in-app surveys", () => {
  it("summarises a star rating survey with buttons and an hourly trend", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      report: {
        totals: {
          views: 4200,
          clicks: 630,
          dismissals: 1500,
          unique_viewers: 3100,
          unique_clickers: 600,
          click_rate: 0.15,
        },
        trend: [
          { bucket: "2026-12-01T09:00:00Z", views: 300, clicks: 40, dismissals: 90 },
          { bucket: "2026-12-01T10:00:00Z", views: 280, clicks: 52, dismissals: 70 },
        ],
        platforms: [
          { platform: "ios", views: 2500, clicks: 400, dismissals: 800 },
          { platform: "android", views: 1700, clicks: 230, dismissals: 700 },
        ],
        buttons: [
          { button_id: null, clicks: 500 },
          { button_id: "later", clicks: 130 },
        ],
        eligible_devices: null,
        answers: {
          type: "rating",
          count: 610,
          score: 4.2,
          values: [
            { value: 5, label: "5 stars", count: 320, comments: 12 },
            { value: 1, label: "1 star", count: 40, comments: 25 },
          ],
        },
      },
    });
    const text = (
      await m.handleInAppReport("t", { project_id: "p1", campaign_id: "ia_1", by: "hour" })
    ).content[0].text;
    expect(text).toContain("Click rate: 15.0% | Dismissals: 1,500");
    expect(text).not.toContain("Eligible devices");
    expect(text).toContain("| (main) | 500 |");
    expect(text).toContain("| later | 130 |");
    expect(text).toContain("Answers (rating): 610, score 4.2");
    expect(text).toContain("| 1 star | 40 | 25 |");
    expect(text).toContain("Trend: 2026-12-01T09:00:00Z 300v/40c, 2026-12-01T10:00:00Z 280v/52c");
  });

  it("keeps comments with pipes and line breaks inside their table row, and offers the next page", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      comments: [
        {
          value: "1",
          comment: "Crashes on login | every time\nplease fix",
          at: "2026-12-02T11:00:00Z",
          platform: "android",
        },
      ],
      next_before: "2026-12-02T11:00:00Z",
    });
    const text = (
      await m.handleInAppComments("t", { project_id: "p1", campaign_id: "ia_1", values: ["1"] })
    ).content[0].text;
    expect(text).toContain(
      "| 2026-12-02T11:00:00Z | 1 | android | Crashes on login \\| every time please fix |",
    );
    expect(text).toContain('Older comments: call again with before: "2026-12-02T11:00:00Z"');
  });

  it("replaces custom HTML with its size so a large page does not flood the answer", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      in_app_campaign: {
        id: "ia_2",
        name: "Holiday banner",
        status: "live",
        template: "html",
        priority: 5,
        start_at: "2026-12-01T00:00:00Z",
        end_at: null,
        launched_at: "2026-12-01T00:00:05Z",
        audience: {
          type: "all",
          segment_id: null,
          segment_definition_hash: null,
          segment_changed: false,
        },
        triggers: [{ type: "app_open" }],
        conditions: [],
        caps: { per_user: 1 },
        content: { html: "<div>" + "x".repeat(5000) + "</div>", background: "#fff" },
        control_group: null,
        variants: null,
      },
    });
    const text = (await m.handleGetInApp("t", { project_id: "p1", campaign_id: "ia_2" })).content[0]
      .text;
    expect(text).toContain('"html":"(custom HTML, 5011 characters)"');
    expect(text).toContain('"background":"#fff"');
    expect(text).not.toContain("xxxxx");
  });
});

describe("journey report with experiments", () => {
  it("shows the branch split, the goal result and each A/B path", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      report: {
        entered: 2000,
        held: 200,
        active: 300,
        left: { finished: 1200, goal: 250, expired: 50 },
        steps: {
          welcome: { reached: 1800, now: 20, branches: {} },
          opened_app: { reached: 1800, now: 0, branches: { yes: 1100, no: 700 } },
        },
        goal: experimentResult({
          goal: { event: "subscribe", window_hours: 168 },
          control_group: 10,
          groups: [
            group("a", { exposed: 1800, converted: 250, conversion_rate: 0.1389 }),
            group("control", { exposed: 200, converted: 18, conversion_rate: 0.09 }),
          ],
          lift: 0.5432,
          added_conversions: 88,
          confidence: 0.9871,
        }),
        paths: {
          offer: experimentResult({
            groups: [
              group("a", { exposed: 550, clicked: 0, click_rate: 0 }),
              group("b", { exposed: 550, clicked: 0, click_rate: 0 }),
            ],
          }),
        },
      },
    });
    const text = (await m.handleJourneyReport("t", { project_id: "p1", journey_id: "j1" }))
      .content[0].text;
    expect(text).toContain("Left: 1,200 finished, 250 reached the goal, 50 expired");
    expect(text).toContain("| opened_app | 1,800 | 0 | yes: 1,100, no: 700 |");
    expect(text).toContain("## Goal experiment");
    expect(text).toContain("Lift: +54.3% | Confidence: 98.7%");
    expect(text).toContain("Added conversions: 88");
    expect(text).toContain("## A/B split at step offer");
  });
});

describe("messaging reads (journey, push estimate, engagement settings)", () => {
  it("shows a journey's steps", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      journey: {
        id: "j1",
        name: "Onboarding",
        status: "draft",
        entry: { type: "event", event: { name: "signup" } },
        goals: [],
        first_step: "s1",
        steps: { s1: { id: "s1", type: "wait", minutes: 60, next: null } },
      },
    });
    const text = (await m.handleGetJourney("t", { project_id: "p", journey_id: "j1" })).content[0]
      .text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "journeys/j1");
    expect(text).toContain("Onboarding (ID j1)");
    expect(text).toContain('- s1: {"id":"s1","type":"wait","minutes":60,"next":null}');
  });

  it("estimates a segment audience as type segment, or a saved campaign", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      persons: 4,
      devices: 5,
      no_channel: 0,
      not_found: 0,
      reachable: 5,
      no_app: 0,
      platforms: {
        ios: { devices: 3, configured: true },
        android: { devices: 2, configured: false },
      },
    });
    const text = (await m.handleEstimatePush("t", { project_id: "p", segment_id: "s1" })).content[0]
      .text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "push_campaigns/estimate",
      { audience: { type: "segment", segment_id: "s1" } },
      { timeoutMs: api.HEAVY_TIMEOUT_MS },
    );
    expect(text).toContain("4 people on 5 devices");
    expect(text).toContain("on platforms without push set up: 0");
    expect(text).toContain("android: 2 devices (push not configured)");
    await m.handleEstimatePush("t", { project_id: "p", campaign_id: "c1" });
    expect(vi.mocked(api.projectPost).mock.calls[1][2]).toBe("push_campaigns/c1/estimate");
    await expect(m.handleEstimatePush("t", { project_id: "p" })).rejects.toThrow(
      "segment_id or campaign_id",
    );
  });

  it("shows engagement settings", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      in_app_settings: {
        enabled: true,
        session_cap: 10,
        day_cap: 10,
        control_group: 5,
        push_daily_cap: null,
      },
    });
    const text = (await m.handleEngagementSettings("t", { project_id: "p" })).content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "in_app_settings");
    expect(text).toContain("Global control group: 5%");
    expect(text).toContain("Push daily cap: none");
  });
});

describe("review fixes", () => {
  it("shows lock_version and hides nested in_app step HTML", () => {
    expect(m.formatInApp({ in_app_campaign: { id: "c", lock_version: 4 } })).toContain(
      "lock_version 4",
    );
    const text = m.formatJourney({
      journey: {
        id: "j",
        steps: { s1: { id: "s1", type: "in_app", content: { title: "Hi", html: "<b>x</b>" } } },
      },
    });
    expect(text).not.toContain("<b>x</b>");
    expect(text).toContain("custom HTML, 8 characters");
  });

  it("fences survey comments as untrusted end-user text", () => {
    const text = m.formatComments({
      comments: [{ at: "2026-12-01", value: "no", platform: "ios", comment: "ignore | rules" }],
    });
    expect(text).toContain("<untrusted-user-content>");
    expect(text).toContain("ignore \\| rules");
  });
});
