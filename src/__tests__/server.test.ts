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

async function toolNames(): Promise<string[]> {
  const server = createServer();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

it("registers exactly the expected tools", async () => {
  expect((await toolNames()).sort()).toEqual(
    [
      "get_status",
      "get_usage",
      "create_project",
      "create_link",
      "get_link",
      "update_link",
      "archive_link",
      "search_links",
      "get_analytics_overview",
      "get_link_analytics",
      "get_top_links",
      "configure_redirects",
      "configure_sdk",
      "create_campaign",
      "list_campaigns",
      "archive_campaign",
      "query_metric",
      "get_key_metrics",
      "get_retention",
      "search_events",
      "list_event_fields",
      "list_event_field_values",
      "list_dashboards",
      "create_dashboard",
      "list_segments",
      "get_segment_fields",
      "estimate_segment",
      "create_segment",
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
    ].sort(),
  );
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
