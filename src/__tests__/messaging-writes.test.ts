import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const w = await import("../tools/messaging-writes.js");
const heavy = { timeoutMs: api.HEAVY_TIMEOUT_MS };

beforeEach(() => {
  vi.mocked(api.projectRequest).mockReset();
  vi.mocked(api.projectRequest).mockResolvedValue({});
});

const tools = () => connect((s) => w.registerMessagingWriteTools(s, { write: true }));

describe("confirm rule (schema, before any HTTP call)", () => {
  it.each([
    ["push_campaign_action", { campaign_id: "c", action: "send" }],
    ["push_campaign_action", { campaign_id: "c", action: "send_winner", variant: "b" }],
    ["in_app_message_action", { campaign_id: "c", action: "launch" }],
    ["in_app_message_action", { campaign_id: "c", action: "resume" }],
    ["in_app_message_action", { campaign_id: "c", action: "update_audience" }],
    ["journey_action", { journey_id: "j", action: "launch" }],
    ["journey_action", { journey_id: "j", action: "resume" }],
    ["push_campaign_action", { campaign_id: "c", action: "cancel" }],
    ["in_app_message_action", { campaign_id: "c", action: "end" }],
    ["journey_action", { journey_id: "j", action: "end" }],
    ["update_engagement_settings", { enabled: false }],
  ])("%s %o is refused without confirm", async (name, args) => {
    const r = await call(await tools(), name, { project_id: "p", ...args });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("needs confirm: true");
    expect(api.projectRequest).not.toHaveBeenCalled();
  });

  it("refuses confirm: false or a string", async () => {
    const client = await tools();
    for (const confirm of [false, "true"]) {
      const r = await call(client, "push_campaign_action", {
        project_id: "p",
        campaign_id: "c",
        action: "send",
        confirm,
      });
      expect(r.isError).toBe(true);
    }
    expect(api.projectRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["in_app_message_action", { campaign_id: "c", action: "pause" }, "in_app_campaigns/c/pause"],
    [
      "in_app_message_action",
      { campaign_id: "c", action: "duplicate" },
      "in_app_campaigns/c/duplicate",
    ],
    ["journey_action", { journey_id: "j", action: "pause" }, "journeys/j/pause"],
    ["journey_action", { journey_id: "j", action: "duplicate" }, "journeys/j/duplicate"],
  ])("%s %o runs without confirm", async (name, args, path) => {
    const r = await call(await tools(), name, { project_id: "p", ...args });
    expect(r.isError).toBe(false);
    expect(api.projectRequest).toHaveBeenCalledWith("t", "POST", "p", path, {}, heavy);
  });

  it.each([
    ["push_campaign_action", { campaign_id: "c", action: "cancel" }, "push_campaigns/c/cancel"],
    ["in_app_message_action", { campaign_id: "c", action: "end" }, "in_app_campaigns/c/end"],
    ["journey_action", { journey_id: "j", action: "end" }, "journeys/j/end"],
  ])("%s %o sends confirm", async (name, args, path) => {
    const r = await call(await tools(), name, { project_id: "p", ...args, confirm: true });
    expect(r.isError).toBe(false);
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      path,
      { confirm: true },
      heavy,
    );
  });

  it("handlers refuse a missing confirm when called directly", async () => {
    await expect(
      w.handlePushAction("t", { project_id: "p", campaign_id: "c", action: "cancel" }),
    ).rejects.toThrow(/confirm/);
    await expect(
      w.handleUpdateEngagement("t", { project_id: "p", enabled: false }),
    ).rejects.toThrow(/confirm/);
    expect(api.projectRequest).not.toHaveBeenCalled();
  });

  it("forwards confirm when editing a live message or journey, or disabling messaging", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ in_app_campaign: { id: "c" } });
    await call(await tools(), "save_in_app_message", {
      project_id: "p",
      campaign_id: "c",
      priority: 2,
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "in_app_campaigns/c",
      { priority: 2, confirm: true },
      heavy,
    );
    vi.mocked(api.projectRequest).mockResolvedValue({ journey: { id: "j" } });
    await call(await tools(), "save_journey", {
      project_id: "p",
      journey_id: "j",
      name: "N",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "journeys/j",
      { name: "N", confirm: true },
      heavy,
    );
    vi.mocked(api.projectRequest).mockResolvedValue({ in_app_settings: {} });
    await call(await tools(), "update_engagement_settings", {
      project_id: "p",
      enabled: false,
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith("t", "PATCH", "p", "in_app_settings", {
      enabled: false,
      confirm: true,
    });
  });

  it("refuses dot IDs in the schema", async () => {
    const r = await call(await tools(), "journey_action", {
      project_id: "p",
      journey_id: "..",
      action: "pause",
    });
    expect(r.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
  });
});

describe("actions hit the right route with confirm", () => {
  it("push send now and scheduled", async () => {
    await w.handlePushAction("t", {
      project_id: "p",
      campaign_id: "c",
      action: "send",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "POST",
      "p",
      "push_campaigns/c/send",
      { confirm: true, scheduled_at: undefined, local_time: undefined, timezone: undefined },
      heavy,
    );
    await w.handlePushAction("t", {
      project_id: "p",
      campaign_id: "c",
      action: "send",
      scheduled_at: "2026-12-24T09:00:00Z",
      local_time: true,
      confirm: true,
    });
    expect(vi.mocked(api.projectRequest).mock.calls[1][4]).toMatchObject({
      scheduled_at: "2026-12-24T09:00:00Z",
      local_time: true,
    });
  });

  it("push send_winner needs a variant", async () => {
    await expect(
      w.handlePushAction("t", {
        project_id: "p",
        campaign_id: "c",
        action: "send_winner",
        confirm: true,
      }),
    ).rejects.toThrow("variant");
    await w.handlePushAction("t", {
      project_id: "p",
      campaign_id: "c",
      action: "send_winner",
      variant: "b",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "push_campaigns/c/send_winner",
      { confirm: true, variant: "b" },
      heavy,
    );
  });

  it.each(["launch", "resume", "update_audience"] as const)(
    "in-app %s sends confirm",
    async (action) => {
      await w.handleInAppAction("t", { project_id: "p", campaign_id: "c", action, confirm: true });
      expect(api.projectRequest).toHaveBeenCalledWith(
        "t",
        "POST",
        "p",
        `in_app_campaigns/c/${action}`,
        { confirm: true },
        heavy,
      );
    },
  );

  it("in-app update_audience keeps a backend warning", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ _warning: "Over quota" });
    const r = await w.handleInAppAction("t", {
      project_id: "p",
      campaign_id: "c",
      action: "update_audience",
      confirm: true,
    });
    expect(r.content[0].text).toContain("Over quota");
  });

  it("in-app duplicate passes a variant", async () => {
    await w.handleInAppAction("t", {
      project_id: "p",
      campaign_id: "c",
      action: "duplicate",
      variant: "b",
    });
    expect(vi.mocked(api.projectRequest).mock.calls[0][4]).toEqual({ variant: "b" });
  });

  it.each(["launch", "resume"] as const)("journey %s sends confirm", async (action) => {
    await w.handleJourneyAction("t", { project_id: "p", journey_id: "j", action, confirm: true });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      `journeys/j/${action}`,
      { confirm: true },
      heavy,
    );
  });

  it("shows the backend 409 message", async () => {
    vi.mocked(api.projectRequest).mockRejectedValueOnce(
      new api.ApiError(409, "Campaign has already been sent"),
    );
    const r = await call(await tools(), "push_campaign_action", {
      project_id: "p",
      campaign_id: "c",
      action: "send",
      confirm: true,
    });
    expect(r).toEqual({ isError: true, text: "Campaign has already been sent" });
  });
});

describe("goal schema", () => {
  it.each([
    [{ window_hours: 24 }],
    [{ event: "a", screen: "b", window_hours: 24 }],
    [{ event: "", window_hours: 24 }],
  ])("refuses %o", async (conversion) => {
    const r = await call(await tools(), "save_push_campaign", {
      project_id: "p",
      campaign_id: "c",
      conversion,
    });
    expect(r.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
  });
});

describe("saves", () => {
  it("push create wraps segment_id as a segment audience", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({
      push_campaign: { id: "c", name: "Promo", status: "draft" },
    });
    const text = (
      await w.handleSavePush("t", {
        project_id: "p",
        name: "Promo",
        title: "Hi",
        body: "Sale",
        segment_id: "s1",
      })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "push_campaigns",
      { name: "Promo", title: "Hi", body: "Sale", audience: { type: "segment", segment_id: "s1" } },
      heavy,
    );
    expect(text).toContain("estimate_push_audience");
  });

  it("push edit PATCHes only passed fields; create needs the basics", async () => {
    await w.handleSavePush("t", { project_id: "p", campaign_id: "c", title: "New" });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "push_campaigns/c",
      { title: "New" },
      heavy,
    );
    await expect(w.handleSavePush("t", { project_id: "p", name: "x" })).rejects.toThrow(
      "segment_id",
    );
  });

  it("in-app create and edit", async () => {
    await w.handleSaveInApp("t", { project_id: "p", name: "Welcome", template: "alert" });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "in_app_campaigns",
      { name: "Welcome", template: "alert" },
      heavy,
    );
    await w.handleSaveInApp("t", {
      project_id: "p",
      campaign_id: "c",
      priority: 3,
      lock_version: 2,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "in_app_campaigns/c",
      { priority: 3, lock_version: 2 },
      heavy,
    );
  });

  it("journey create and edit", async () => {
    const steps = { s1: { id: "s1", type: "wait", minutes: 60, next: null } };
    await w.handleSaveJourney("t", {
      project_id: "p",
      name: "Onboarding",
      first_step: "s1",
      steps,
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "journeys",
      { name: "Onboarding", first_step: "s1", steps },
      heavy,
    );
    await w.handleSaveJourney("t", { project_id: "p", journey_id: "j", name: "B" });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "journeys/j",
      { name: "B" },
      heavy,
    );
  });

  it("engagement settings PATCH", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({
      in_app_settings: {
        enabled: true,
        session_cap: 2,
        day_cap: 10,
        control_group: 0,
        push_daily_cap: null,
      },
    });
    const text = (await w.handleUpdateEngagement("t", { project_id: "p", session_cap: 2 }))
      .content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "PATCH", "p", "in_app_settings", {
      session_cap: 2,
    });
    expect(text).toContain("2 per session");
    await expect(w.handleUpdateEngagement("t", { project_id: "p" })).rejects.toThrow("Nothing");
  });
});

describe("test sends and images", () => {
  it.each([
    ["push_campaign_action", "push_campaigns/c/test"],
    ["in_app_message_action", "in_app_campaigns/c/test"],
  ])("%s test needs confirm and identifier, then reports devices", async (name, path) => {
    const client = await tools();
    let r = await call(client, name, {
      project_id: "p",
      campaign_id: "c",
      action: "test",
      identifier: "me",
    });
    expect(r.text).toContain("needs confirm: true");
    r = await call(client, name, {
      project_id: "p",
      campaign_id: "c",
      action: "test",
      confirm: true,
    });
    expect(r.text).toContain("needs identifier");
    expect(api.projectRequest).not.toHaveBeenCalled();
    vi.mocked(api.projectRequest).mockResolvedValue({ devices: 2 });
    r = await call(client, name, {
      project_id: "p",
      campaign_id: "c",
      action: "test",
      identifier: "me",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      path,
      { confirm: true, identifier: "me" },
      heavy,
    );
    expect(r.text).toContain("Sent to 2 device(s)");
    expect(r.text).toContain("not counted");
  });

  it("push image_url must be https; null also deletes the attached image", async () => {
    const client = await tools();
    const bad = await call(client, "save_push_campaign", {
      project_id: "p",
      campaign_id: "c",
      image_url: "http://x.co/a.png",
    });
    expect(bad.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
    vi.mocked(api.projectRequest).mockResolvedValue({ push_campaign: { id: "c" } });
    await call(client, "save_push_campaign", {
      project_id: "p",
      campaign_id: "c",
      image_url: null,
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "push_campaigns/c",
      { image_url: null },
      heavy,
    );
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "DELETE",
      "p",
      "push_campaigns/c/image",
      {},
      heavy,
    );
  });

  it('push image_url: "" removes the image like null', async () => {
    const client = await tools();
    vi.mocked(api.projectRequest).mockResolvedValue({ push_campaign: { id: "c" } });
    await call(client, "save_push_campaign", {
      project_id: "p",
      campaign_id: "c",
      image_url: "",
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "push_campaigns/c",
      { image_url: null },
      heavy,
    );
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "DELETE",
      "p",
      "push_campaigns/c/image",
      {},
      heavy,
    );
  });

  it("set_in_app_image routes slots and media", async () => {
    const client = await tools();
    vi.mocked(api.projectRequest).mockResolvedValue({ in_app_campaign: { id: "c" } });
    await call(client, "set_in_app_image", {
      project_id: "p",
      campaign_id: "c",
      target: "portrait",
      image_url: "https://x.co/a.png",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "POST",
      "p",
      "in_app_campaigns/c/images/portrait",
      { image_url: "https://x.co/a.png", confirm: true },
      heavy,
    );
    await call(client, "set_in_app_image", {
      project_id: "p",
      campaign_id: "c",
      target: "landscape",
      image_url: null,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "DELETE",
      "p",
      "in_app_campaigns/c/images/landscape",
      {},
      heavy,
    );
    vi.mocked(api.projectRequest).mockResolvedValue({
      media: { id: 1, url: "https://cdn/x.png", type: "image/png", bytes: 15360 },
      lock_version: 4,
    });
    const r = await call(client, "set_in_app_image", {
      project_id: "p",
      campaign_id: "c",
      target: "media",
      image_url: "https://x.co/a.png",
      lock_version: 3,
    });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "POST",
      "p",
      "in_app_campaigns/c/media",
      { image_url: "https://x.co/a.png", lock_version: 3 },
      heavy,
    );
    expect(r.text).toContain("https://cdn/x.png");
    expect(r.text).toContain("image/png");
    expect(r.text).toContain("15 KB");
    expect(r.text).toContain("lock_version: 4");
    const none = await call(client, "set_in_app_image", {
      project_id: "p",
      campaign_id: "c",
      target: "media",
      image_url: null,
    });
    expect(none.text).toContain("needs image_url");
  });
});
