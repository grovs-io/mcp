import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../api-client.js", () => ({
  HEAVY_TIMEOUT_MS: 95_000,
  projectPost: vi.fn(),
}));

import * as api from "../api-client.js";

beforeEach(() => {
  vi.mocked(api.projectPost).mockReset();
});

const { handleSearchEvents, handleEventFields, handleEventFieldValues } =
  await import("../tools/events.js");

describe("search_events", () => {
  it("sends include_count as the string the backend expects", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ data: [], next_cursor: null, total_count: 0 });
    await handleSearchEvents("t", { project_id: "p1", include_count: true });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toEqual({ include_count: "true" });
  });

  it("does not print identifying columns", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      data: [
        {
          created_at: "2026-11-30T10:00:00Z",
          event_type: "install",
          event_name: null,
          screen_name: null,
          platform: "ios",
          country: "RO",
          app_version: "1.2",
          link_id: 5,
          visitor_id: 999,
          device_id: "dev-secret",
          session_id: "sess",
          sdk_identifier: "user@x.io",
        },
      ],
      next_cursor: "abc",
      total_count: 1,
    });
    const text = (await handleSearchEvents("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("install");
    expect(text).not.toContain("dev-secret");
    expect(text).not.toContain("user@x.io");
    expect(text).toContain('cursor: "abc"');
  });

  it("shows the screen for screen views and a dash when no link", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      data: [
        {
          created_at: "2026-12-05T15:00:00Z",
          event_type: "screen_view",
          event_name: "screen_view",
          screen_name: "Hub",
          link_id: 0,
        },
      ],
      next_cursor: null,
    });
    const text = (await handleSearchEvents("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("| screen_view | Hub |");
    expect(text).toMatch(/\| \u2014 \|$/m);
  });

  it("quotes a numeric cursor so the follow-up call matches the string-only input schema", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      data: [{ created_at: "2026-12-05T15:00:00Z", event_type: "install" }],
      next_cursor: 123,
    });
    const text = (await handleSearchEvents("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain('cursor: "123"');
  });
});

describe("list_event_fields", () => {
  it("groups fields by type", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      fields: [
        { name: "country", type: "attribute" },
        { name: "plan", type: "property" },
      ],
    });
    const text = (await handleEventFields("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Built-in: country");
    expect(text).toContain("Event properties: plan");
  });

  it("leaves out fields that identify people", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      fields: [
        { name: "country", type: "attribute" },
        { name: "sdk_identifier", type: "attribute" },
        { name: "visitor_id", type: "attribute" },
        { name: "session_id", type: "attribute" },
        { name: "plan", type: "property" },
        { name: "email", type: "property" },
      ],
    });
    const text = (await handleEventFields("t", { project_id: "p1" })).content[0].text;
    expect(text).toContain("Built-in: country\n");
    expect(text).toContain("Event properties: plan");
    expect(text).not.toMatch(/sdk_identifier|visitor_id|session_id|email/);
  });
});

describe("list_event_field_values", () => {
  it("refuses identity fields before calling", async () => {
    await expect(
      handleEventFieldValues("t", { project_id: "p1", field: "visitor_id" }),
    ).rejects.toThrow(/not available/);
    expect(api.projectPost).not.toHaveBeenCalled();
  });

  it("prints link values as name and id", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({
      values: [{ id: 5, name: "Promo" }],
      next_cursor: null,
    });
    const text = (await handleEventFieldValues("t", { project_id: "p1", field: "link_id" }))
      .content[0].text;
    expect(text).toContain("Promo (5)");
  });

  it("sends a numeric cursor for link values", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ values: [], next_cursor: null });
    await handleEventFieldValues("t", { project_id: "p1", field: "link_id", cursor: "40" });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toMatchObject({ cursor: 40 });
  });

  it("keeps the cursor a string for other fields", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ values: [], next_cursor: null });
    await handleEventFieldValues("t", { project_id: "p1", field: "country", cursor: "40" });
    expect(vi.mocked(api.projectPost).mock.calls[0][3]).toMatchObject({ cursor: "40" });
  });
});
