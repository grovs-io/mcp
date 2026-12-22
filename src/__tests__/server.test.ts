import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, extractToken, formatError } from "../server.js";
import type { ToolExtra } from "../server.js";

describe("extractToken", () => {
  it("returns token when present", () => {
    const extra = {
      authInfo: { token: "abc123", clientId: "c", scopes: [] },
    } as unknown as ToolExtra;

    expect(extractToken(extra)).toBe("abc123");
  });

  it("throws when authInfo is missing", () => {
    const extra = {} as unknown as ToolExtra;

    expect(() => extractToken(extra)).toThrow("Not authenticated");
  });

  it("throws when token is empty string", () => {
    const extra = {
      authInfo: { token: "", clientId: "c", scopes: [] },
    } as unknown as ToolExtra;

    expect(() => extractToken(extra)).toThrow("Not authenticated");
  });
});

describe("formatError", () => {
  it("extracts message from Error instances", () => {
    expect(formatError(new Error("something broke"))).toBe("something broke");
  });

  it("handles string errors", () => {
    expect(formatError("raw string error")).toBe("raw string error");
  });

  it("handles number errors", () => {
    expect(formatError(42)).toBe("42");
  });

  it("handles null", () => {
    expect(formatError(null)).toBe("null");
  });

  it("handles undefined", () => {
    expect(formatError(undefined)).toBe("undefined");
  });

  it("handles object errors", () => {
    expect(formatError({ code: "ENOENT" })).toBe('{"code":"ENOENT"}');
  });
});

async function toolNames(opts?: { write: boolean }): Promise<string[]> {
  const server = createServer(opts);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

const READ_TOOLS = [
  "get_status",
  "get_usage",
  "get_link",
  "search_links",
  "get_analytics_overview",
  "get_link_analytics",
  "get_top_links",
  "list_campaigns",
  "query_metric",
  "get_key_metrics",
  "get_retention",
  "search_events",
  "list_event_fields",
  "list_event_field_values",
  "list_dashboards",
  "list_segments",
  "get_segment_fields",
  "estimate_segment",
  "get_segment_breakdown",
  "list_push_campaigns",
  "get_push_campaign",
  "list_in_app_messages",
  "get_in_app_message",
  "get_in_app_report",
  "list_in_app_comments",
  "list_journeys",
  "get_journey_report",
  "get_experiment_results",
  // E2
  "get_north_star",
  "list_north_star_candidates",
  "get_north_star_report",
  "list_funnels",
  "get_funnel_report",
  "get_screens_report",
  "get_paths_report",
  // E3
  "get_version_distribution",
  "get_user_trends",
  "get_sources_breakdown",
  "get_event_volume",
  "get_revenue",
  "get_campaign_analytics",
  "get_project_settings",
  "list_smart_banners",
  "get_segment",
  "get_journey",
  "estimate_push_audience",
  "get_engagement_settings",
  "list_event_destinations",
  "get_setup_progress",
  "list_members",
];

const WRITE_TOOLS = [
  "create_project",
  "create_link",
  "update_link",
  "archive_link",
  "configure_redirects",
  "configure_sdk",
  "create_campaign",
  "archive_campaign",
  "create_dashboard",
  "create_segment",
  // E4
  "set_north_star",
  "save_funnel",
  "update_dashboard",
  "save_dashboard_widget",
  "update_campaign",
  "update_project_settings",
  "add_custom_domain",
  "verify_custom_domain",
  "update_project",
  "set_setup_step",
  "invite_member",
  "update_member_role",
  "remove_member",
  // E5
  "update_segment",
  "save_smart_banner",
  "smart_banner_action",
  "save_push_campaign",
  "push_campaign_action",
  "save_in_app_message",
  "set_in_app_image",
  "in_app_message_action",
  "save_journey",
  "journey_action",
  "update_engagement_settings",
  // E6
  "delete_item",
];

// Pure creates, drafts and read-like writes; every other write is destructive.
const NON_DESTRUCTIVE = [
  "create_project",
  "create_link",
  "create_campaign",
  "create_dashboard",
  "create_segment",
  "add_custom_domain",
  "verify_custom_domain",
  "save_push_campaign",
];

async function listTools(opts?: { write: boolean }) {
  const server = createServer(opts);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

it("registers exactly the expected tools (85: 50 reads, 35 writes)", async () => {
  expect(READ_TOOLS).toHaveLength(50);
  expect(WRITE_TOOLS).toHaveLength(35);
  expect((await toolNames()).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
});

it("hides write tools from a read-only connection", async () => {
  expect((await toolNames({ write: false })).sort()).toEqual([...READ_TOOLS].sort());
});

it("annotates every tool: reads read-only, writes destructive unless pure creates/drafts", async () => {
  for (const t of await listTools({ write: true })) {
    const a = t.annotations ?? {};
    if (READ_TOOLS.includes(t.name)) {
      expect(a.readOnlyHint, t.name).toBe(true);
    } else {
      expect(a.readOnlyHint, t.name).toBe(false);
      expect(a.destructiveHint, t.name).toBe(!NON_DESTRUCTIVE.includes(t.name));
    }
  }
});

it("tells the agent to get approval on every confirm tool", async () => {
  for (const t of await listTools({ write: true })) {
    if (!("confirm" in (t.inputSchema.properties ?? {}))) continue;
    expect(t.description, t.name).toMatch(/approve/);
  }
});

it("archive tools require confirm: true", async () => {
  const tools = await listTools({ write: true });
  for (const name of ["archive_link", "archive_campaign"]) {
    const t = tools.find((x) => x.name === name)!;
    expect(t.inputSchema.required, name).toContain("confirm");
  }
});

it("gives every tool a title and a description", async () => {
  const server = createServer();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  for (const t of tools) {
    expect(t.title, t.name).toBeTruthy();
    expect(t.description?.length ?? 0, t.name).toBeGreaterThan(20);
  }
});
