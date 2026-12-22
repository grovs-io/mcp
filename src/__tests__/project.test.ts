import { describe, it, expect, vi, beforeEach } from "vitest";
import { connect, call } from "./connect.js";

vi.mock("../api-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api-client.js")>()),
  projectPost: vi.fn(),
  projectRequest: vi.fn(),
  instanceRequest: vi.fn(),
}));

const api = await import("../api-client.js");
const p = await import("../tools/project.js");

beforeEach(() => vi.resetAllMocks());

// Shapes from test/contracts/mcp_settings_contracts.rb.
const customDomain = {
  hostname: "links.acme.com",
  status: "pending",
  purpose: "primary",
  cname_target: "links.app.com",
  setup_records: [
    { kind: "certificate", type: null, name: null, value: null, note: "Issue a certificate" },
    { kind: "dns", type: "CNAME", name: "links.acme.com", value: "links.app.com", note: "" },
  ],
};

describe("get_project_settings", () => {
  it("reads every section, apps only with instance_id", async () => {
    vi.mocked(api.projectPost).mockImplementation(async (_t, _p, sub) => {
      switch (sub) {
        case "redirect_config":
          return {
            redirect_config: {
              default_fallback: "https://acme.com",
              ios: { phone: { enabled: true, appstore: true }, tablet: null },
              android: { phone: null, tablet: null },
              desktop: {
                all: { enabled: true, appstore: false, fallback_url: "https://acme.com/d" },
              },
            },
          };
        case "domain":
          return {
            domain: { domain: "acme.sqd.link", generic_title: null, google_tracking_id: "G-1" },
          };
        case "domain/defaults":
          return { generic_title: "Acme", generic_subtitle: "Sub", generic_image_url: "https://i" };
        case "custom_domains/list":
          return { custom_domains: [customDomain] };
        case "sdk_status":
          return { ios_seen_at: "2026-12-20T00:00:00Z", has_events: true };
      }
      return {};
    });
    vi.mocked(api.instanceRequest).mockResolvedValueOnce({
      configurations: [
        { platform: "ios", enabled: true, configuration: { bundle_id: "com.acme" } },
      ],
    });
    const text = (await p.handleProjectSettings("t", { project_id: "p", instance_id: "i" }))
      .content[0].text;
    expect(text).toContain("Default fallback: https://acme.com");
    expect(text).toContain("- iOS phone: on, without the app → app store");
    expect(text).toContain("- Desktop all: on, without the app → https://acme.com/d");
    expect(text).toContain("Preview title: Acme");
    expect(text).toContain("Google tracking ID: G-1");
    expect(text).toContain("DNS: CNAME links.acme.com → links.app.com");
    expect(text).toContain("Last seen: iOS Dec 20, 2026");
    expect(text).toContain('- ios: on {"bundle_id":"com.acme"}');
    expect(vi.mocked(api.projectPost).mock.calls.find((c) => c[2] === "sdk_status")?.[4]).toEqual({
      timeoutMs: api.HEAVY_TIMEOUT_MS,
    });
    expect(api.instanceRequest).toHaveBeenCalledWith("t", "POST", "i", "configurations");
  });

  it("skips apps without instance_id and only reads asked sections", async () => {
    vi.mocked(api.projectPost).mockResolvedValue({ redirect_config: null });
    const text = (await p.handleProjectSettings("t", { project_id: "p", sections: ["redirects"] }))
      .content[0].text;
    expect(api.projectPost).toHaveBeenCalledTimes(1);
    expect(text).toContain("Not set up yet");
    await expect(
      p.handleProjectSettings("t", { project_id: "p", sections: ["apps"] }),
    ).rejects.toThrow("instance_id");
  });

  it("keeps other sections when one section's backend call fails", async () => {
    vi.mocked(api.projectPost).mockImplementation(async (_t, _p, sub) => {
      if (sub === "redirect_config") return { redirect_config: null };
      if (sub === "sdk_status") throw new Error("boom");
      return {};
    });
    const text = (
      await p.handleProjectSettings("t", {
        project_id: "p",
        sections: ["redirects", "sdk_status"],
      })
    ).content[0].text;
    expect(text).toContain("Not set up yet");
    expect(text).toContain("## SDK status");
    expect(text).toContain("Not available: boom");
  });

  it("keeps going when custom domains are off", async () => {
    vi.mocked(api.projectPost).mockRejectedValueOnce(
      new api.ApiError(404, "Custom domains are not enabled"),
    );
    const text = (
      await p.handleProjectSettings("t", { project_id: "p", sections: ["custom_domains"] })
    ).content[0].text;
    expect(text).toContain("Not available: Custom domains are not enabled");
  });
});

describe("instance reads", () => {
  it("lists members with name, email and role", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValueOnce({
      members: [{ name: "Ana", email: "ana@acme.com", role: "admin" }],
    });
    const text = (await p.handleMembers("t", { instance_id: "i" })).content[0].text;
    expect(api.instanceRequest).toHaveBeenCalledWith("t", "POST", "i", "members");
    expect(text).toContain("| Ana | ana@acme.com | admin |");
  });

  it("flags a pending member in the list", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValueOnce({
      members: [{ name: null, email: "bo@acme.com", role: "member", pending: true }],
    });
    const text = (await p.handleMembers("t", { instance_id: "i" })).content[0].text;
    expect(text).toContain("| — | bo@acme.com | member (pending) |");
  });

  it("shows setup progress filtered by category", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValueOnce({
      steps: [{ category: "ios_setup", step_identifier: "add_sdk", completed_at: null }],
    });
    const text = (await p.handleSetupProgress("t", { instance_id: "i", category: "ios_setup" }))
      .content[0].text;
    expect(api.instanceRequest).toHaveBeenCalledWith("t", "POST", "i", "setup_progress", {
      category: "ios_setup",
    });
    expect(text).toContain("| ios_setup | add_sdk | no |");
  });

  it("lists event destinations without config", async () => {
    vi.mocked(api.projectPost).mockResolvedValueOnce({
      event_destinations: [
        {
          name: "crm",
          kind: "webhook",
          status: "paused",
          paused_reason: "failing",
          event_types: ["install"],
        },
      ],
    });
    const text = (await p.handleDestinations("t", { project_id: "p" })).content[0].text;
    expect(text).toContain("| crm | webhook | paused (failing) | install |");
  });
});

describe("settings writes", () => {
  it("maps social fields to the domain keys and tracking id to its route", async () => {
    vi.mocked(api.projectRequest).mockResolvedValue({ domain: { generic_title: "T" } });
    await p.handleUpdateProjectSettings("t", {
      project_id: "p",
      social_title: "T",
      social_image_url: null,
      google_tracking_id: "G-2",
    });
    expect(api.projectRequest).toHaveBeenNthCalledWith(1, "t", "PUT", "p", "domain", {
      generic_title: "T",
      generic_image_url: null,
    });
    expect(api.projectRequest).toHaveBeenNthCalledWith(
      2,
      "t",
      "PUT",
      "p",
      "domain/google_tracking_id",
      {
        google_tracking_id: "G-2",
      },
    );
    await expect(p.handleUpdateProjectSettings("t", { project_id: "p" })).rejects.toThrow(
      "Nothing",
    );
  });

  it("adds a custom domain and says a person must add the DNS records", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({ custom_domain: customDomain });
    const text = (
      await p.handleAddCustomDomain("t", { project_id: "p", hostname: "links.acme.com" })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "POST", "p", "custom_domains", {
      hostname: "links.acme.com",
      purpose: "primary",
    });
    expect(text).toContain("DNS: CNAME links.acme.com → links.app.com");
    expect(text).toContain("A person must add these DNS records");
    expect(text).toContain("verify_custom_domain");
  });

  it("on Cloudflare shows the CNAME and TXT records and says it activates on its own", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({
      custom_domain: {
        hostname: "links.acme.com",
        status: "pending",
        purpose: "primary",
        cname_target: "fallback.grovs.io",
        ssl_validation_txt_records: [{ name: "_acme-challenge.links.acme.com", value: "tok" }],
        ownership_verification_txt_name: "_cf-custom-hostname.links.acme.com",
        ownership_verification_txt_value: "ov",
      },
    });
    const text = (
      await p.handleAddCustomDomain("t", { project_id: "p", hostname: "links.acme.com" })
    ).content[0].text;
    expect(text).toContain("DNS: CNAME links.acme.com → fallback.grovs.io");
    expect(text).toContain("DNS: TXT _acme-challenge.links.acme.com → tok");
    expect(text).toContain("DNS: TXT _cf-custom-hostname.links.acme.com → ov");
    expect(text).toContain("activates on its own");
    expect(text).not.toContain("verify_custom_domain");
  });

  it("keeps backend warnings on update_project and set_setup_step", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValue({ _warning: "Over quota" });
    expect(
      (await p.handleUpdateProject("t", { instance_id: "i", name: "A" })).content[0].text,
    ).toContain("Over quota");
    expect(
      (
        await p.handleSetSetupStep("t", {
          instance_id: "i",
          category: "ios_setup",
          step: "add_sdk",
          done: true,
        })
      ).content[0].text,
    ).toContain("Over quota");
  });

  it("verifies a custom domain", async () => {
    vi.mocked(api.projectRequest).mockResolvedValueOnce({
      custom_domain: { ...customDomain, status: "active", setup_records: [] },
    });
    const text = (
      await p.handleVerifyCustomDomain("t", { project_id: "p", hostname: "links.acme.com" })
    ).content[0].text;
    expect(api.projectRequest).toHaveBeenCalledWith("t", "POST", "p", "custom_domains/verify", {
      hostname: "links.acme.com",
    });
    expect(text).toContain("links.acme.com (primary): active");
    expect(text).not.toContain("Not verified");
  });

  it("renames and toggles revenue on the instance", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValue({});
    const text = (
      await p.handleUpdateProject("t", {
        instance_id: "i",
        name: "Acme",
        revenue_collection: false,
      })
    ).content[0].text;
    expect(api.instanceRequest).toHaveBeenNthCalledWith(1, "t", "PUT", "i", "", { name: "Acme" });
    expect(api.instanceRequest).toHaveBeenNthCalledWith(2, "t", "PUT", "i", "revenue_collection", {
      revenue_collection_enabled: false,
    });
    expect(text).toContain("Acme-test");
  });

  it("says what was saved when the second change fails", async () => {
    vi.mocked(api.instanceRequest)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("boom"));
    await expect(
      p.handleUpdateProject("t", { instance_id: "i", name: "Acme", revenue_collection: true }),
    ).rejects.toThrow("The name was saved, but the second change failed: boom");
    vi.mocked(api.projectRequest)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("bad id"));
    await expect(
      p.handleUpdateProjectSettings("t", {
        project_id: "p",
        social_title: "T",
        google_tracking_id: "G-1",
      }),
    ).rejects.toThrow("The social preview was saved, but the second change failed: bad id");
  });

  it("completes and undoes a setup step", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValue({});
    const args = { instance_id: "i", category: "ios_setup", step: "add_sdk" };
    await p.handleSetSetupStep("t", { ...args, done: true });
    await p.handleSetSetupStep("t", { ...args, done: false });
    const body = { category: "ios_setup", step_identifier: "add_sdk" };
    expect(api.instanceRequest).toHaveBeenNthCalledWith(
      1,
      "t",
      "POST",
      "i",
      "setup_progress/complete",
      body,
    );
    expect(api.instanceRequest).toHaveBeenNthCalledWith(
      2,
      "t",
      "DELETE",
      "i",
      "setup_progress",
      body,
    );
  });
});

describe("team writes", () => {
  const tools = () => connect((s) => p.registerProjectTools(s, { write: true }));

  it.each([
    ["invite_member", { email: "a@b.co", role: "member" }],
    ["update_member_role", { email: "a@b.co", role: "admin" }],
    ["remove_member", { email: "a@b.co" }],
  ])("%s is refused without confirm before any call", async (name, args) => {
    const r = await call(await tools(), name, { instance_id: "i", ...args });
    expect(r.isError).toBe(true);
    expect(api.instanceRequest).not.toHaveBeenCalled();
  });

  it("remove_member's description only mentions the email, not a role", async () => {
    const client = await tools();
    const { tools: list } = await client.listTools();
    const t = list.find((x) => x.name === "remove_member")!;
    expect(t.description).not.toMatch(/role/i);
  });

  it("refuses a bad email or role", async () => {
    const client = await tools();
    for (const args of [
      { email: "nope", role: "member" },
      { email: "a@b.co", role: "owner" },
    ]) {
      const r = await call(client, "invite_member", { instance_id: "i", ...args, confirm: true });
      expect(r.isError).toBe(true);
    }
    expect(api.instanceRequest).not.toHaveBeenCalled();
  });

  it("invites, changes role and removes with confirm", async () => {
    const member = { member: { name: null, email: "a@b.co", role: "admin" }, email_sent: true };
    vi.mocked(api.instanceRequest).mockResolvedValue(member);
    const client = await tools();
    let r = await call(client, "invite_member", {
      instance_id: "i",
      email: "a@b.co",
      role: "admin",
      confirm: true,
    });
    expect(api.instanceRequest).toHaveBeenLastCalledWith("t", "POST", "i", "members/invite", {
      email: "a@b.co",
      role: "admin",
      confirm: true,
    });
    expect(r.text).toContain("a@b.co: admin");
    expect(r.text).toContain("Grovs emailed them the invite.");
    r = await call(client, "update_member_role", {
      instance_id: "i",
      email: "a@b.co",
      role: "admin",
      confirm: true,
    });
    expect(api.instanceRequest).toHaveBeenLastCalledWith("t", "PATCH", "i", "members", {
      email: "a@b.co",
      role: "admin",
      confirm: true,
    });
    expect(r.text).toContain("Role updated");
    vi.mocked(api.instanceRequest).mockResolvedValue({ message: "User deleted" });
    r = await call(client, "remove_member", { instance_id: "i", email: "a@b.co", confirm: true });
    expect(api.instanceRequest).toHaveBeenLastCalledWith("t", "DELETE", "i", "members", {
      email: "a@b.co",
      confirm: true,
    });
    expect(r.text).toContain("Member removed");
  });

  it("re-inviting a pending member still succeeds, warning last, no stale role sentence", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValue({
      member: { name: null, email: "a@b.co", role: "member", pending: true },
      email_sent: true,
      _warning: "Your Grovs usage has exceeded the free tier limit.",
    });
    const r = await call(await tools(), "invite_member", {
      instance_id: "i",
      email: "a@b.co",
      role: "member",
      confirm: true,
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("a@b.co: member (pending)");
    expect(r.text).toContain("Grovs emailed them the invite.");
    expect(r.text).not.toContain("the role was updated to what you asked for");
    expect(r.text).not.toContain("Re-inviting someone still pending");
    expect(r.text.indexOf("exceeded the free tier")).toBeGreaterThan(
      r.text.indexOf("Grovs emailed them the invite."),
    );
  });

  it("invite_member says no email was sent when email_sent is false", async () => {
    vi.mocked(api.instanceRequest).mockResolvedValue({
      member: { name: null, email: "a@b.co", role: "member", pending: true },
      email_sent: false,
    });
    const r = await call(await tools(), "invite_member", {
      instance_id: "i",
      email: "a@b.co",
      role: "member",
      confirm: true,
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(
      "No email was sent (email isn't set up on this server, or delivery failed).",
    );
  });

  it("surfaces invite_email_unavailable as a clear refusal", async () => {
    vi.mocked(api.instanceRequest).mockRejectedValue(
      new api.ApiError(
        422,
        "Email isn't set up on this server; invite from the dashboard to get a link",
        "invite_email_unavailable",
      ),
    );
    const r = await call(await tools(), "invite_member", {
      instance_id: "i",
      email: "a@b.co",
      role: "member",
      confirm: true,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("invite from the dashboard to get a link");
  });

  it("handlers refuse a missing confirm when called directly", async () => {
    await expect(p.handleRemoveMember("t", { instance_id: "i", email: "a@b.co" })).rejects.toThrow(
      /confirm/,
    );
    expect(api.instanceRequest).not.toHaveBeenCalled();
  });
});
