import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("../api-client.js", () => ({
  HEAVY_TIMEOUT_MS: 95_000,
  projectPost: vi.fn(),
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
  vi.mocked(api.projectPost).mockReset();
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
  async function connect() {
    const server = new McpServer({ name: "test", version: "0" });
    registerSegmentTools(server);
    const client = new Client({ name: "c", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }

  it("registers the five tools", async () => {
    const names = (await (await connect()).listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "create_segment",
      "estimate_segment",
      "get_segment_breakdown",
      "get_segment_fields",
      "list_segments",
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
