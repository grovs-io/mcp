import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect } from "./connect.js";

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
  projectRequest: vi.fn(),
}));

import * as api from "../api-client.js";

const { handleListDashboards, handleCreateDashboard, registerDashboardTools } =
  await import("../tools/dashboards.js");

beforeEach(() => {
  vi.resetAllMocks();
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
              id: 11,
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
    expect(text).toContain(
      "- Installs by country (widget ID 11, delete_item id 3/11): installs by country (bar, md)",
    );
  });

  it("shows the panel name for a panel widget instead of an empty query", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      dashboards: [
        {
          id: 4,
          name: "Overview",
          widgets: [
            {
              id: 12,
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
    expect(text).toContain(
      "- Acquisition (widget ID 12, delete_item id 4/12): acquisition_channels (bar, lg)",
    );
  });
});

describe("registerDashboardTools", () => {
  it("registers list_dashboards and create_dashboard", async () => {
    const client = await connect((s) => registerDashboardTools(s, { write: true }));
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_dashboards", "create_dashboard"]));
  });
});

const dsh = await import("../tools/dashboards.js");

describe("dashboard writes", () => {
  it("renames and reorders with PATCH", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({
      dashboard: { id: 3, name: "New", widgets: [] },
    });
    const text = (
      await dsh.handleUpdateDashboard("t", {
        project_id: "p",
        dashboard_id: 3,
        name: "New",
        widget_order: [9, 8],
      })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "PATCH", "p", "dashboards/3", {
      name: "New",
      widget_order: [9, 8],
    });
    expect(text).toContain("## New (ID 3, 0 widgets)");
    await expect(
      dsh.handleUpdateDashboard("t", { project_id: "p", dashboard_id: 3 }),
    ).rejects.toThrow("Nothing");
  });

  it("adds a widget with POST and edits with PATCH, filters as strings", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({
      widget: {
        id: 9,
        title: "Installs",
        viz: "bar",
        size: "md",
        query: { metric: "installs", group_by: "country" },
      },
    });
    const text = (
      await dsh.handleSaveWidget("t", {
        project_id: "p",
        dashboard_id: 3,
        title: "Installs",
        viz: "bar",
        size: "md",
        query: { metric: "installs", group_by: "country" },
        filters: [{ field: "link_id", operator: "is", value: 5 }],
      })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "POST", "p", "dashboards/3/widgets", {
      title: "Installs",
      viz: "bar",
      size: "md",
      query: { metric: "installs", group_by: "country" },
      filters: [{ field: "link_id", operator: "is", value: "5" }],
    });
    expect(text).toContain("Installs (ID 9): installs by country (bar, md)");
    await dsh.handleSaveWidget("t", { project_id: "p", dashboard_id: 3, widget_id: 9, size: "lg" });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "dashboards/3/widgets/9",
      { size: "lg" },
    );
  });

  it("refuses identity group_by and incomplete new widgets", async () => {
    await expect(
      dsh.handleSaveWidget("t", {
        project_id: "p",
        dashboard_id: 3,
        query: { metric: "views", group_by: "properties.email" },
      }),
    ).rejects.toThrow("identify a person");
    await expect(
      dsh.handleSaveWidget("t", {
        project_id: "p",
        dashboard_id: 3,
        widget_id: 9,
        filters: [{ field: "user.email", operator: "is", value: "a@b.c" }],
      }),
    ).rejects.toThrow("identify a person");
    await expect(
      dsh.handleSaveWidget("t", { project_id: "p", dashboard_id: 3, title: "x" }),
    ).rejects.toThrow("title, viz, size and query");
    expect(api.projectRequest).not.toHaveBeenCalled();
  });
});
