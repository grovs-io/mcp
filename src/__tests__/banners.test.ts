import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const b = await import("../tools/banners.js");
const heavy = { timeoutMs: api.HEAVY_TIMEOUT_MS };

beforeEach(() => vi.resetAllMocks());

const banner = {
  id: 12,
  name: "Main",
  status: "live",
  priority: 0,
  platforms: ["ios", "android"],
  url_include: ["/shop"],
  url_exclude: [],
  position: "top",
  title: "Get the app",
  subtitle: null,
  button_text: "Open",
  stats: { views: 100, clicks: 10, dismisses: 5, ctr: 0.1, opens: 4, installs: 2 },
};

describe("smart banners", () => {
  it("lists banners with web status (heavy)", async () => {
    vi.mocked(api.projectPost)
      .mockResolvedValueOnce({ smart_banners: [banner] })
      .mockResolvedValueOnce({
        web_configured: true,
        domains: ["acme.com"],
        sdk_last_seen_at: null,
      });
    const text = (await b.handleListBanners("t", { project_id: "p" })).content[0].text;
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "smart_banners/list", {}, heavy);
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "smart_banners/status", {}, heavy);
    expect(text).toContain("Web configured: Yes | Domains: acme.com");
    expect(text).toContain("## Main (ID 12) | live | priority 0");
    expect(text).toContain("Clicks 10 (CTR 10.0%)");
  });

  it("shows the banner list even when the status call fails", async () => {
    vi.mocked(api.projectPost)
      .mockResolvedValueOnce({ smart_banners: [banner] })
      .mockRejectedValueOnce(new Error("boom"));
    const text = (await b.handleListBanners("t", { project_id: "p" })).content[0].text;
    expect(text).toContain("Web status not available: boom");
    expect(text).toContain("## Main (ID 12) | live | priority 0");
  });

  it("shows one banner by id", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({ smart_banner: banner });
    await b.handleListBanners("t", { project_id: "p", banner_id: 12 });
    expect(api.projectPost).toHaveBeenCalledTimes(1);
    expect(api.projectPost).toHaveBeenCalledWith("t", "p", "smart_banners/12", {}, heavy);
  });

  it("creates and updates under the smart_banner key", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ smart_banner: banner });
    await b.handleSaveBanner("t", { project_id: "p", name: "Main", title: "Get the app" });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "smart_banners",
      { smart_banner: { name: "Main", title: "Get the app" } },
      heavy,
    );
    await b.handleSaveBanner("t", { project_id: "p", banner_id: 12, status: "paused" });
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "smart_banners/12",
      { smart_banner: { status: "paused" } },
      heavy,
    );
    await expect(b.handleSaveBanner("t", { project_id: "p", name: "x" })).rejects.toThrow("title");
  });

  it("sends icon_url inside smart_banner and refuses http", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ smart_banner: banner });
    const client = await connect((s) => b.registerBannerTools(s, { write: true }));
    const bad = await call(client, "save_smart_banner", {
      project_id: "p",
      banner_id: 12,
      icon_url: "http://x.co/i.png",
    });
    expect(bad.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
    await call(client, "save_smart_banner", {
      project_id: "p",
      banner_id: 12,
      icon_url: "https://x.co/i.png",
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "smart_banners/12",
      { smart_banner: { icon_url: "https://x.co/i.png" } },
      heavy,
    );
  });

  it("needs confirm to set a banner live and sends it at the top level", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ smart_banner: banner });
    await expect(
      b.handleSaveBanner("t", { project_id: "p", banner_id: 12, status: "live" }),
    ).rejects.toThrow("confirm");
    const client = await connect((s) => b.registerBannerTools(s, { write: true }));
    const refused = await call(client, "save_smart_banner", {
      project_id: "p",
      banner_id: 12,
      status: "live",
    });
    expect(refused.isError).toBe(true);
    expect(api.projectRequest).not.toHaveBeenCalled();
    await call(client, "save_smart_banner", {
      project_id: "p",
      banner_id: 12,
      status: "live",
      confirm: true,
    });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "PATCH",
      "p",
      "smart_banners/12",
      { smart_banner: { status: "live" }, confirm: true },
      heavy,
    );
  });

  it("propagates confirmation_required when editing an already-live banner (not just setting live)", async () => {
    vi.mocked(api.projectRequest).mockRejectedValueOnce(
      new api.ApiError(400, "approve", "confirmation_required"),
    );
    await expect(
      b.handleSaveBanner("t", { project_id: "p", banner_id: 12, subtitle: "New copy" }),
    ).rejects.toThrow("approve");
  });

  it("duplicates and reorders", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ smart_banner: { ...banner, id: 13 } });
    await b.handleBannerAction("t", { project_id: "p", action: "duplicate", banner_id: 12 });
    expect(api.projectRequest).toHaveBeenCalledWith(
      "t",
      "POST",
      "p",
      "smart_banners/12/duplicate",
      {},
      heavy,
    );
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ smart_banners: [banner] });
    const text = (
      await b.handleBannerAction("t", { project_id: "p", action: "reorder", order: [12, 13] })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenLastCalledWith(
      "t",
      "PATCH",
      "p",
      "smart_banners/reorder",
      { ids: [12, 13] },
      heavy,
    );
    expect(text).toContain("| 0 | 12 | Main | live |");
    await expect(b.handleBannerAction("t", { project_id: "p", action: "reorder" })).rejects.toThrow(
      "order",
    );
    await expect(
      b.handleBannerAction("t", { project_id: "p", action: "duplicate" }),
    ).rejects.toThrow("banner_id");
  });
});
