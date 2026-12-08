import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("../api-client.js", () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
      this.name = "ApiError";
    }
  },
  HEAVY_TIMEOUT_MS: 60000,
  projectPost: vi.fn(),
}));

import * as api from "../api-client.js";

const { handleListDashboards, handleCreateDashboard, registerDashboardTools } =
  await import("../tools/dashboards.js");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("create_dashboard", () => {
  it("sends only name and widgets, with filter values as strings", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      dashboard: { id: 1, name: "Growth", widgets: [] },
    });
    await handleCreateDashboard("t", {
      project_id: "p1",
      name: "Growth",
      widgets: [
        {
          title: "Installs",
          viz: "line",
          query: { metric: "installs", granularity: "day" },
          filters: [{ field: "link_id", operator: "is", value: [5, 6] }],
        },
      ],
    });
    expect(api.projectPost).toHaveBeenCalledWith("t", "p1", "dashboards", {
      name: "Growth",
      widgets: [
        {
          title: "Installs",
          viz: "line",
          query: { metric: "installs", granularity: "day" },
          filters: [{ field: "link_id", operator: "is", value: ["5", "6"] }],
        },
      ],
    });
  });

  it("refuses an identity group_by with the widget number", async () => {
    await expect(
      handleCreateDashboard("t", {
        project_id: "p1",
        name: "x",
        widgets: [
          { title: "a", query: { metric: "views" } },
          { title: "b", query: { metric: "views", group_by: "properties.email" } },
        ],
      }),
    ).rejects.toThrow(/widget 2: properties.email/);
    expect(api.projectPost).not.toHaveBeenCalled();
  });
});

describe("list_dashboards", () => {
  it("lists dashboards and their widgets", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      dashboards: [
        {
          id: 3,
          name: "Growth",
          widgets: [
            {
              title: "Installs by country",
              viz: "bar",
              size: "md",
              query: { metric: "installs", group_by: "country" },
            },
          ],
        },
      ],
    });
    const text = (await handleListDashboards("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("## Growth (ID 3, 1 widget)");
    expect(text).toContain("- Installs by country: installs by country (bar, md)");
  });

  it("shows the panel name for a panel widget instead of an empty query", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      dashboards: [
        {
          id: 4,
          name: "Overview",
          widgets: [
            {
              title: "Acquisition",
              kind: "panel",
              panel: "acquisition_channels",
              viz: "bar",
              size: "lg",
              query: {},
            },
          ],
        },
      ],
    });
    const text = (await handleListDashboards("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("- Acquisition: acquisition_channels (bar, lg)");
  });
});

describe("registerDashboardTools", () => {
  it("registers list_dashboards and create_dashboard", async () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerDashboardTools(server);
    const client = new Client({ name: "c", version: "0.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_dashboards", "create_dashboard"]));
  });
});
