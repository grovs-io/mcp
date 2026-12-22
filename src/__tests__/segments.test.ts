import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect as connectTools, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  HEAVY_TIMEOUT_MS: 95_000,
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
}));

vi.mock("../tools/run.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../tools/run.js")>();
  return {
    ...actual,
    runWithAuth: (_extra: unknown, handler: (token: string) => Promise<unknown>) => handler("t"),
  };
});

const api = await import("../api-client.js");
const {
  handleEstimateSegment,
  handleCreateSegment,
  handleSegmentBreakdown,
  handleListSegments,
  handleSegmentFields,
  segmentDefinition,
  registerSegmentTools,
} = await import("../tools/segments.js");

const def = {
  operator: "and",
  groups: [
    {
      operator: "and",
      conditions: [{ type: "event", event_name: "checkout", window: { last_days: 30 } }],
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("segment definition schema", () => {
  it("fills version 1", () => {
    expect(segmentDefinition.parse(def).version).toBe(1);
  });
  it("limits groups to 5", () => {
    expect(
      segmentDefinition.safeParse({ ...def, groups: Array(6).fill(def.groups[0]) }).success,
    ).toBe(false);
  });
});

describe("estimate_segment", () => {
  it("needs a definition or a segment id", async () => {
    await expect(handleEstimateSegment("t", { project_id: "p1" })).rejects.toThrow(
      /definition or segment_id/,
    );
  });
  it("posts with the heavy timeout and formats the size", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      persons: 1200,
      devices: 1500,
      approximate: false,
      incomplete: true,
    });
    const text = (
      await handleEstimateSegment("t", {
        project_id: "p1",
        definition: segmentDefinition.parse(def),
      })
    ).content[0].text;
    expect(vi.mocked(api.projectPost).mock.calls[0][2]).toBe("segments/estimate");
    expect(vi.mocked(api.projectPost).mock.calls[0][4]).toEqual({
      timeoutMs: api.HEAVY_TIMEOUT_MS,
    });
    expect(text).toContain("1,200 people on 1,500 devices");
    expect(text).toContain("incomplete");
  });
});

describe("create_segment", () => {
  it("returns the new id", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      segment: { id: "seg1", name: "Buyers", size: null, archived: false },
    });
    const text = (
      await handleCreateSegment("t", {
        project_id: "p1",
        name: "Buyers",
        definition: segmentDefinition.parse(def),
      })
    ).content[0].text;
    expect(text).toContain("Segment created");
    expect(text).toContain("seg1");
  });
});

describe("get_segment_breakdown", () => {
  it("refuses identity properties before calling", async () => {
    await expect(
      handleSegmentBreakdown("t", { project_id: "p1", segment_id: "seg1", by: "properties.email" }),
    ).rejects.toThrow(/not available/);
    expect(api.projectPost).not.toHaveBeenCalled();
  });
  it("encodes the segment id in the path and prints shares", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      by: "country",
      total_persons: 200,
      result_id: "r1",
      buckets: [
        { value: "RO", label: "RO", persons: 150 },
        { value: "other", label: "Other", persons: 50 },
      ],
    });
    const text = (
      await handleSegmentBreakdown("t", { project_id: "p1", segment_id: "a/b", by: "country" })
    ).content[0].text;
    expect(vi.mocked(api.projectPost).mock.calls[0][2]).toBe("segments/a%2Fb/breakdown");
    expect(text).toContain("| RO | 150 | 75.0% |");
    expect(text).toContain('result_id "r1"');
  });

  it("drops an expired result_id and retries once", async () => {
    vi.mocked(api.projectPost)
      .mockRejectedValueOnce(new api.ApiError(410, "This result has expired", "result_expired"))
      .mockResolvedValueOnce({ by: "country", total_persons: 10, buckets: [] });
    const text = (
      await handleSegmentBreakdown("t", {
        project_id: "p1",
        segment_id: "seg1",
        by: "country",
        result_id: "0123456789abcdef0123456789abcdef",
      })
    ).content[0].text;
    expect(api.projectPost).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.projectPost).mock.calls[1][3]).toEqual({ by: "country" });
    expect(text).toContain("Total: 10 people");
  });

  it("lets other breakdown errors through unchanged", async () => {
    vi.mocked(api.projectPost).mockRejectedValueOnce(new api.ApiError(429, "busy", "segment_busy"));
    await expect(
      handleSegmentBreakdown("t", { project_id: "p1", segment_id: "seg1", by: "country" }),
    ).rejects.toThrow("busy");
  });
});

describe("list_segments", () => {
  it("shows a truncation note", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ segments: [], truncated: true });
    expect((await handleListSegments("t", { project_id: "p1" })).content[0].text).toContain(
      "only the 200 most recent",
    );
  });
});

describe("registered segment tools", () => {
  const connect = () => connectTools((s) => registerSegmentTools(s, { write: true }));

  it("refuses archived: true without confirm in the schema", async () => {
    const r = await call(await connect(), "update_segment", {
      project_id: "p1",
      segment_id: "s1",
      archived: true,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("needs confirm: true");
    expect(api.projectRequest).not.toHaveBeenCalled();
  });

  it("registers the seven tools", async () => {
    const names = (await (await connect()).listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "create_segment",
      "estimate_segment",
      "get_segment",
      "get_segment_breakdown",
      "get_segment_fields",
      "list_segments",
      "update_segment",
    ]);
  });

  it("sends version 1 to the API when the definition has none (estimate)", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ persons: 1, devices: 1 });
    await (
      await connect()
    ).callTool({ name: "estimate_segment", arguments: { project_id: "p1", definition: def } });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toMatchObject({
      definition: { version: 1 },
    });
  });

  it("sends version 1 to the API when the definition has none (create)", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ segment: { id: "s", name: "B" } });
    await (
      await connect()
    ).callTool({
      name: "create_segment",
      arguments: { project_id: "p1", name: "B", definition: def },
    });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toMatchObject({
      definition: { version: 1 },
    });
  });
});

// Shapes match the backend responses.
describe("segment building blocks", () => {
  const catalogue = {
    version: 1,
    limits: {
      groups: 5,
      conditions_per_group: 10,
      filters: 5,
      values: 100,
      value_bytes: 256,
      identifier_list: 100000,
    },
    conditions: [
      { type: "event", event_types: ["app_open", "custom"], max_window_days: 90, negatable: true },
      {
        type: "profile",
        ops: ["is", "is_set"],
        property_prefix: "properties.",
        property_keys: ["plan", "email", "customerEmail", "is_premium", "first_name"],
      },
      { type: "identifier", ops: ["is", "in_list"], valueless_ops: ["in_list"] },
      {
        type: "purchase",
        enabled: false,
        purchase_types: ["subscription"],
        max_window_days: 365,
        negatable: true,
      },
    ],
  };

  it("hides the identifier condition and profile keys that identify people", async () => {
    vi.mocked(api.projectPost).mockResolvedValue(catalogue);
    const text = (await handleSegmentFields("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain(
      "Limits: 5 groups, 10 conditions per group, 5 filters, 100 values per condition",
    );
    expect(text).toContain('"property_keys":["plan","is_premium"]');
    expect(text).not.toMatch(/email|customerEmail|first_name/);
    expect(text).not.toContain("- identifier:");
    expect(text).toContain(
      "- purchase: not available (revenue collection is off for this project)",
    );
  });
});

describe("saved segments and their breakdowns", () => {
  it("lists a fresh segment that has no size yet next to a measured one", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      segments: [
        {
          id: "seg_new",
          name: "Trial users",
          description: null,
          definition: def,
          definition_hash: "h1",
          archived: false,
          has_identifier_list: false,
          identifier_list: null,
          size: null,
          created_at: "2026-12-06T10:00:00Z",
          updated_at: "2026-12-06T10:00:00Z",
        },
        {
          id: "seg_old",
          name: "Buyers",
          description: "Bought in the last 30 days",
          definition: def,
          definition_hash: "h2",
          archived: false,
          has_identifier_list: false,
          identifier_list: null,
          size: { date: "2026-12-06", persons: 15230, devices: 18044 },
          created_at: "2026-10-01T10:00:00Z",
          updated_at: "2026-11-20T10:00:00Z",
        },
      ],
      truncated: false,
    });
    const text = (await handleListSegments("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("| seg_new | Trial users | not measured yet | No |");
    expect(text).toContain("| seg_old | Buyers | 15,230 people (Dec 6, 2026) | No |");
    expect(text).not.toContain("200 most recent");
  });

  it("shows campaign names, not ids, when splitting by campaign", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      by: "campaign",
      total_persons: 400,
      result_id: "0123456789abcdef0123456789abcdef",
      buckets: [
        { value: "17", label: "Black Friday", persons: 300 },
        { value: "", label: "(none)", persons: 100 },
      ],
    });
    const text = (
      await handleSegmentBreakdown("t", { project_id: "p1", segment_id: "seg_old", by: "campaign" })
    ).content[0].text;
    expect(text).toContain("Total: 400 people");
    expect(text).toContain("| Black Friday | 300 | 75.0% |");
    expect(text).toContain("| (none) | 100 | 25.0% |");
  });

  it("does not divide by zero for an empty segment", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      by: "country",
      total_persons: 0,
      result_id: "0123456789abcdef0123456789abcdef",
      buckets: [],
    });
    const text = (
      await handleSegmentBreakdown("t", { project_id: "p1", segment_id: "seg_new", by: "country" })
    ).content[0].text;
    expect(text).toContain("Total: 0 people");
    expect(text).not.toMatch(/NaN|Infinity/);
  });

  it("passes result_id on so a second split reuses the first result", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      by: "platform",
      total_persons: 1,
      result_id: "r",
      buckets: [],
    });
    await handleSegmentBreakdown("t", {
      project_id: "p1",
      segment_id: "seg_old",
      by: "platform",
      result_id: "0123456789abcdef0123456789abcdef",
    });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toEqual({
      by: "platform",
      result_id: "0123456789abcdef0123456789abcdef",
    });
  });
});

const seg = await import("../tools/segments.js");

describe("get_segment and update_segment", () => {
  const segment = {
    id: "s1",
    name: "Buyers",
    description: null,
    archived: false,
    size: { date: "2026-12-20", persons: 40, devices: 50 },
    definition: {
      operator: "and",
      groups: [
        {
          operator: "and",
          conditions: [{ type: "profile", field: "properties.tier", op: "is", value: "[hidden]" }],
        },
      ],
    },
  };

  it("shows the segment with its size history", async () => {
    vi.mocked(api.projectPost)
      .mockResolvedValueOnce({ segment })
      .mockResolvedValueOnce({
        size_history: [{ date: "2026-12-20", persons: 40, incomplete: false }],
      });
    const text = (await seg.handleGetSegment("t", { project_id: "p", segment_id: "s1" })).content[0]
      .text;
    expect(vi.mocked(api.projectPost).mock.calls.map((c) => c[2])).toEqual([
      "segments/s1",
      "segments/s1/size_history",
    ]);
    expect(text).toContain("Buyers (ID s1)");
    expect(text).toContain("Size: 40 people");
    expect(text).toContain("Size history: 2026-12-20 40");
    expect(text).toContain("[hidden]");
  });

  it("PATCHes changes and needs confirm to archive", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ segment });
    await seg.handleUpdateSegment("t", { project_id: "p", segment_id: "s1", name: "B" });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "segments/s1",
      { name: "B" },
      {
        timeoutMs: 95_000,
      },
    );
    await expect(
      seg.handleUpdateSegment("t", { project_id: "p", segment_id: "s1", archived: true }),
    ).rejects.toThrow("confirm");
    await seg.handleUpdateSegment("t", {
      project_id: "p",
      segment_id: "s1",
      archived: true,
      confirm: true,
    });
    expect(vi.mocked(api.projectRequest).mock.calls[1][4]).toEqual({
      archived: true,
      confirm: true,
    });
  });
});
