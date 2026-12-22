import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectRequest: vi.fn(),
  instanceRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const d = await import("../tools/delete.js");

beforeEach(() => {
  vi.mocked(api.projectRequest).mockReset().mockResolvedValue({});
  vi.mocked(api.instanceRequest).mockReset().mockResolvedValue({});
});

describe("delete_item", () => {
  it.each([
    ["funnel", "f1", "funnels/f1"],
    ["dashboard", "3", "dashboards/3"],
    ["dashboard_widget", "3/9", "dashboards/3/widgets/9"],
    ["segment", "s1", "segments/s1"],
    ["smart_banner", "12", "smart_banners/12"],
    ["in_app_message", "c1", "in_app_campaigns/c1"],
    ["journey", "j1", "journeys/j1"],
  ] as const)("%s maps to DELETE %s", async (type, id, path) => {
    await d.handleDeleteItem("t", { type, id, project_id: "p", confirm: true });
    expect(api.projectRequest).toHaveBeenCalledWith("t", "DELETE", "p", path, { confirm: true });
  });

  it("custom_domain sends the hostname", async () => {
    await d.handleDeleteItem("t", {
      type: "custom_domain",
      id: "links.acme.com",
      project_id: "p",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenCalledWith("t", "DELETE", "p", "custom_domains", {
      confirm: true,
      hostname: "links.acme.com",
    });
  });

  it("custom_domain reports the backend's own message, not always deleted", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({
      message: "Custom domain disabled; cleanup will retry",
    });
    const r = await d.handleDeleteItem("t", {
      type: "custom_domain",
      id: "links.acme.com",
      project_id: "p",
      confirm: true,
    });
    expect(r.content[0]!.text).toContain("Custom domain disabled; cleanup will retry");
    expect(r.content[0]!.text).not.toContain("deleted");
  });

  it("project step 1 shows the preview and code without deleting", async () => {
    vi.mocked(api.instanceRequest).mockRejectedValueOnce(
      new api.ApiError(409, "x", "confirmation_required", undefined, {
        confirm_code: "abc123DEF456",
        expires_in: 600,
        preview: {
          instance_id: "i1",
          name: "Acme",
          members: 3,
          links: { production: 1200, test: 4 },
        },
      }),
    );
    const r = await d.handleDeleteItem("t", {
      type: "project",
      id: "i1",
      instance_id: "i1",
      confirm: true,
    });
    expect(api.instanceRequest).toHaveBeenCalledWith("t", "DELETE", "i1", "", {});
    const text = r.content[0]!.text;
    expect(r.isError).toBeUndefined();
    expect(text).toContain("Nothing was deleted");
    expect(text).toContain("Acme");
    expect(text).toContain("1,200 production, 4 test");
    expect(text).toContain('confirm_code: "abc123DEF456"');
    expect(text).toContain("10 minutes");
  });

  it("project step 1 also accepts the 400 confirmation_required answer", async () => {
    vi.mocked(api.instanceRequest).mockRejectedValueOnce(
      new api.ApiError(400, "x", "confirmation_required", undefined, {
        confirm_code: "code400",
        preview: { name: "Acme" },
      }),
    );
    const r = await d.handleDeleteItem("t", { type: "project", id: "i1", instance_id: "i1" });
    expect(r.content[0]!.text).toContain('confirm_code: "code400"');
  });

  it("keeps a backend warning after a delete", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ _warning: "Over quota" });
    const r = await d.handleDeleteItem("t", {
      type: "funnel",
      id: "f1",
      project_id: "p",
      confirm: true,
    });
    expect(r.content[0]!.text).toContain("Over quota");
  });

  it("project step 2 sends the code; a bad code says to start over", async () => {
    const r = await d.handleDeleteItem("t", {
      type: "project",
      id: "i1",
      instance_id: "i1",
      confirm_code: "abc",
    });
    expect(api.instanceRequest).toHaveBeenCalledWith("t", "DELETE", "i1", "", {
      confirm_code: "abc",
    });
    expect(r.content[0]!.text).toContain("Project i1 deleted");
    vi.mocked(api.instanceRequest).mockRejectedValueOnce(
      new api.ApiError(400, "Invalid or expired code.", "invalid_confirm_code"),
    );
    await expect(
      d.handleDeleteItem("t", {
        type: "project",
        id: "i1",
        instance_id: "i1",
        confirm_code: "old",
      }),
    ).rejects.toThrow("without confirm_code");
  });

  it("project step 1 passes other errors through", async () => {
    vi.mocked(api.instanceRequest).mockRejectedValueOnce(
      new api.ApiError(403, "Admins only", "forbidden"),
    );
    await expect(
      d.handleDeleteItem("t", { type: "project", id: "i1", instance_id: "i1" }),
    ).rejects.toThrow("Admins only");
  });

  it("sdk_platform goes to the instance", async () => {
    await d.handleDeleteItem("t", {
      type: "sdk_platform",
      id: "web",
      instance_id: "i1",
      confirm: true,
    });
    expect(api.instanceRequest).toHaveBeenLastCalledWith(
      "t",
      "DELETE",
      "i1",
      "configurations/web",
      {
        confirm: true,
      },
    );
  });

  it("checks ids and scopes", async () => {
    await expect(
      d.handleDeleteItem("t", { type: "project", id: "i1", confirm: true }),
    ).rejects.toThrow("instance_id");
    await expect(
      d.handleDeleteItem("t", {
        type: "sdk_platform",
        id: "mac",
        instance_id: "i1",
        confirm: true,
      }),
    ).rejects.toThrow("ios, android");
    await expect(
      d.handleDeleteItem("t", { type: "funnel", id: "f1", confirm: true }),
    ).rejects.toThrow("project_id");
    await expect(
      d.handleDeleteItem("t", {
        type: "dashboard_widget",
        id: "3",
        project_id: "p",
        confirm: true,
      }),
    ).rejects.toThrow("dashboardId/widgetId");
    await expect(
      d.handleDeleteItem("t", {
        type: "dashboard_widget",
        id: "3/9/1",
        project_id: "p",
        confirm: true,
      }),
    ).rejects.toThrow("dashboardId/widgetId");
    await expect(
      d.handleDeleteItem("t", { type: "project", id: "i2", instance_id: "i1", confirm: true }),
    ).rejects.toThrow("id must equal instance_id");
    expect(api.projectRequest).not.toHaveBeenCalled();
    expect(api.instanceRequest).not.toHaveBeenCalled();
  });

  it("refuses a call without confirm: true before any HTTP call", async () => {
    const client = await connect((s) => d.registerDeleteTool(s, { write: true }));
    for (const extra of [{}, { confirm: false }, { confirm: "true" }]) {
      const r = await call(client, "delete_item", {
        type: "funnel",
        id: "f1",
        project_id: "p",
        ...extra,
      });
      expect(r.isError).toBe(true);
    }
    expect(api.projectRequest).not.toHaveBeenCalled();
    const ok = await call(client, "delete_item", {
      type: "segment",
      id: "s1",
      project_id: "p",
      confirm: true,
    });
    expect(ok.text).toContain("segment s1 archived");
  });

  it("is not registered for read-only connections", async () => {
    // No tools at all, so the server has no tools/list handler.
    const client = await connect((s) => d.registerDeleteTool(s, { write: false }));
    await expect(client.listTools()).rejects.toThrow("Method not found");
  });
});
