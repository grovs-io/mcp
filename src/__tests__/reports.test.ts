import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const r = await import("../tools/reports.js");
const heavy = { timeoutMs: api.HEAVY_TIMEOUT_MS };

beforeEach(() => vi.resetAllMocks());

// Shapes from the backend contracts (ee/test/contracts/north_star*, funnel*, screens_paths_report).
const funnel = {
  id: "aB3x",
  name: "Checkout",
  steps: [
    { system: "install" },
    { screen: "Cart", filters: [{ field: "properties.plan", op: "is", value: "[hidden]" }] },
  ],
  exclusions: [{ goal: { event: "cancel" }, after_step: 1 }],
  hold_property: null,
  count_mode: "people",
  window_hours: 168,
};

describe("north star", () => {
  it("shows the saved goal or how to set one", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      north_star: { event: "checkout", window_hours: 168 },
    });
    expect((await r.handleGetNorthStar("t", { project_id: "p" })).content[0].text).toContain(
      "event checkout within 7 days",
    );
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "north_star");
    expect(r.formatNorthStar({ north_star: null })).toContain("set_north_star");
  });

  it("lists candidates with the heavy timeout", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      candidates: [
        { kind: "event", name: "checkout", people: 120 },
        { kind: "purchase", name: null, people: 14 },
      ],
    });
    const text = (await r.handleCandidates("t", { project_id: "p", start_date: "2026-12-01" }))
      .content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "north_star/candidates",
      { start_date: "2026-12-01", end_date: undefined },
      heavy,
    );
    expect(text).toContain("| purchase | (any purchase) | 14 |");
  });

  it("reports the headline, delta and breakdown shares as percents", () => {
    const text = r.formatNorthStarReport({
      north_star: {
        people: 42,
        previous_people: 30,
        rate: 0.12,
        previous_rate: null,
        series: [{ date: "2026-12-01", people: 5, rate: 0.1 }],
        breakdown: [{ key: "ios", label: "iOS", people: 30, share: 0.71 }],
      },
    });
    expect(text).toContain("People who reached it: 42 (previous 30, +40.0%)");
    expect(text).toContain("Rate: 12.0%");
    expect(text).toContain("| iOS | 30 | 71.0% |");
    expect(r.formatNorthStarReport({ north_star: null })).toContain("No north star set");
  });

  it("sends a what-if goal and breakdown", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ north_star: null });
    await r.handleNorthStarReport("t", {
      project_id: "p",
      breakdown: "platform",
      goal: { purchase: true, window_hours: 48 },
    });
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/north-star",
      {
        start_date: undefined,
        end_date: undefined,
        breakdown: "platform",
        goal: { purchase: true, window_hours: 48 },
      },
      heavy,
    );
  });

  it("sets and clears with PUT north_star", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ north_star: null });
    await r.handleSetNorthStar("t", { project_id: "p", goal: null });
    expect(api.projectRequest).toHaveBeenCalledWith("t", "PUT", "p", "north_star", {
      north_star: null,
    });
  });

  it("rejects a goal with two kinds or a bad window before any call", async () => {
    const client = await connect((s) => r.registerReportTools(s, { write: true }));
    const two = await call(client, "set_north_star", {
      project_id: "p",
      goal: { event: "a", screen: "b", window_hours: 24 },
    });
    expect(two.isError).toBe(true);
    expect(two.text).toContain("exactly one");
    const win = await call(client, "set_north_star", {
      project_id: "p",
      goal: { event: "a", window_hours: 30 },
    });
    expect(win.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
  });
});

describe("funnels", () => {
  it("lists all, or one by id", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ funnels: [funnel] });
    const text = (await r.handleListFunnels("t", { project_id: "p" })).content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "funnels/list");
    expect(text).toContain("## Checkout (ID aB3x)");
    expect(text).toContain("1. install");
    expect(text).toContain("[hidden]");
    expect(text).toContain("Excludes event cancel after step 1");
    vi.mocked(api.projectPost).mockResolvedValueOnce({ funnel });
    await r.handleListFunnels("t", { project_id: "p", funnel_id: "aB3x" });
    expect(api.projectPost).toHaveBeenLastCalledWith("t", "p", "funnels/aB3x");
  });

  it("reports the default funnel, with conversion and drop-off", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      report: {
        count_mode: "people",
        groups: [
          {
            key: "__all__",
            label: "All",
            steps: [
              {
                label: "install",
                count: 100,
                rate_from_start: 1,
                rate_from_prev: null,
                median_seconds_from_prev: null,
              },
              {
                label: "checkout",
                count: 20,
                rate_from_start: 0.2,
                rate_from_prev: 0.2,
                median_seconds_from_prev: 3600.5,
              },
            ],
          },
        ],
      },
    });
    const text = (await r.handleFunnelReport("t", { project_id: "p", breakdown: "country" }))
      .content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "funnels/default/report",
      { start_date: undefined, end_date: undefined, breakdown: "country" },
      heavy,
    );
    expect(text).toContain("| 1. install | 100 | 100.0% | — | — | — |");
    expect(text).toContain("| 2. checkout | 20 | 20.0% | 20.0% | 80 | 60m |");
  });

  it("creates with POST and updates with PATCH", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ funnel });
    const steps = [{ system: "install" as const }, { event: "checkout" }];
    const created = await r.handleSaveFunnel("t", { project_id: "p", name: "Checkout", steps });
    expect(api.projectRequest).toHaveBeenCalledWith("t", "POST", "p", "funnels", {
      name: "Checkout",
      steps,
    });
    expect(created.content[0].text).toContain("# Funnel created");
    await r.handleSaveFunnel("t", { project_id: "p", funnel_id: "aB3x", window_hours: 24 });
    expect(api.projectRequest).toHaveBeenLastCalledWith("t", "PATCH", "p", "funnels/aB3x", {
      window_hours: 24,
    });
  });

  it("refuses identity fields in steps, exclusions, hold_property and goals", async () => {
    const bad = { field: "properties.email", op: "is" as const, value: "x" };
    const ok = { system: "install" as const };
    for (const args of [
      { steps: [ok, { event: "buy", filters: [bad] }] },
      { exclusions: [{ goal: { event: "x", filters: [bad] }, after_step: 1 }] },
      { hold_property: "properties.user_id" },
    ])
      await expect(
        r.handleSaveFunnel("t", { project_id: "p", funnel_id: "f", ...args }),
      ).rejects.toThrow("identify a person");
    const goal = { event: "buy", filters: [bad], window_hours: 24 };
    await expect(r.handleSetNorthStar("t", { project_id: "p", goal })).rejects.toThrow(
      "identify a person",
    );
    await expect(r.handleNorthStarReport("t", { project_id: "p", goal })).rejects.toThrow(
      "identify a person",
    );
    expect(api.projectRequest).not.toHaveBeenCalled();
    expect(api.projectPost).not.toHaveBeenCalled();
  });

  it("needs name and steps to create", async () => {
    await expect(r.handleSaveFunnel("t", { project_id: "p", name: "x" })).rejects.toThrow(
      "name and steps",
    );
  });
});

describe("screens and paths", () => {
  it("sorts screens by views", () => {
    const text = r.formatScreens({
      report: {
        totals: { views: 5000, screens_per_session: 4.2 },
        screens: [
          {
            name: "Cart",
            views: 10,
            people: 5,
            avg_seconds: 30,
            exit_rate: 0.5,
            north_star_rate: null,
          },
          {
            name: "Home",
            views: 1200,
            people: 300,
            avg_seconds: 12.5,
            exit_rate: 0.15,
            north_star_rate: 0.08,
          },
        ],
      },
    });
    expect(text.indexOf("Home")).toBeLessThan(text.indexOf("Cart"));
    expect(text).toContain("| Home | 1,200 | 300 | 13s | 15.0% | 8.0% |");
  });

  it("names the synthetic path markers and handles too few sessions", () => {
    const text = r.formatPaths({
      report: {
        total_sessions: 800,
        paths: [{ screens: ["Home", "Cart", "\u0000left"], sessions: 120 }],
      },
    });
    expect(text).toContain("| Home > Cart > (left the app) | 120 | 15.0% |");
    expect(r.formatPaths({ report: { total_sessions: 12, paths: [], too_few: true } })).toContain(
      "Too few sessions",
    );
    expect(
      r.formatPaths({ report: { total_sessions: 800, paths: [], median_seconds: null } }),
    ).not.toContain("Median time");
  });

  it("needs an anchor for mode after", async () => {
    await expect(r.handlePaths("t", { project_id: "p", mode: "after" })).rejects.toThrow("anchor");
    vi.mocked(api.projectPost).mockResolvedValueOnce({ report: { total_sessions: 0, paths: [] } });
    await r.handlePaths("t", { project_id: "p", mode: "before", platform: "ios" });
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/paths",
      {
        mode: "before",
        anchor: undefined,
        platform: "ios",
        start_date: undefined,
        end_date: undefined,
      },
      heavy,
    );
  });

  it("calls analytics/screens", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ report: { totals: {}, screens: [] } });
    await r.handleScreens("t", { project_id: "p", platform: "web" });
    expect(api.projectPost).toHaveBeenCalledWith(
      "t",
      "p",
      "analytics/screens",
      { start_date: undefined, end_date: undefined, platform: "web" },
      heavy,
    );
  });
});
