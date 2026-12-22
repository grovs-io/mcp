import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, HEAVY_TIMEOUT_MS } from "../api-client.js";
import { runWithAuth, success, format, type ToolResult, registerRead } from "./run.js";
import { val, num, expectArray, table, untrusted } from "./format-helpers.js";
import { projectId, startDate, endDate, filters, QUERY_BUILTINS } from "./schemas.js";
import { assertNotIdentity, isIdentityField } from "./identity.js";
import type { RangeArgs } from "./insights.js";
import type { Obj } from "./utils.js";

export interface SearchEventsArgs extends Omit<RangeArgs, "platform"> {
  limit?: number;
  cursor?: string;
  sort_by?: "created_at" | "event_type" | "event_name" | "platform";
  sort_order?: "asc" | "desc";
  search?: string;
  include_count?: boolean;
}

export interface FieldValuesArgs {
  project_id: string;
  field: string;
  q?: string;
  limit?: number;
  cursor?: string;
  start_date?: string;
  end_date?: string;
}

function nextPage(cursor: unknown): string[] {
  // Link/campaign cursors come back as integers; the cursor input schema is string-only.
  return cursor === null || cursor === undefined
    ? []
    : ["", `More results: call again with cursor: ${JSON.stringify(String(cursor))}`];
}

export function formatEvents(data: Obj): string {
  const lines = ["# Events", ""];
  const events = expectArray(data, "data", lines) ?? [];
  if (data.total_count !== null && data.total_count !== undefined)
    lines.push(`Total matching: ${num(data.total_count)}`, "");
  if (!events.length) return [...lines, "No events found."].join("\n");
  lines.push(
    ...table(
      ["Time", "Type", "Name / screen", "Platform", "Country", "App version", "Link ID"],
      events.map((e) => [
        e.created_at,
        e.event_type,
        e.event_type === "screen_view"
          ? (e.screen_name ?? e.event_name)
          : (e.event_name ?? e.screen_name),
        e.platform,
        e.country,
        e.app_version,
        Number(e.link_id) > 0 ? e.link_id : null,
      ]),
    ),
  );
  return [...lines, ...nextPage(data.next_cursor)].join("\n");
}

const FIELD_GROUPS: Array<[string, string]> = [
  ["attribute", "Built-in"],
  ["property", "Event properties"],
  ["user_attribute", "User attributes (not usable through MCP)"],
];

export function formatEventFields(data: Obj): string {
  const lines = ["# Event fields", ""];
  const fields = (expectArray(data, "fields", lines) ?? []).filter(
    (f) => f.type === "user_attribute" || !isIdentityField(String(f.name), QUERY_BUILTINS),
  );
  for (const [type, label] of FIELD_GROUPS) {
    const names = fields.filter((f) => f.type === type).map((f) => val(f.name));
    if (names.length) lines.push(`${label}: ${names.join(", ")}`);
  }
  if (!fields.length) lines.push("No fields found for this period.");
  return lines.join("\n");
}

export function formatFieldValues(data: Obj, field: string): string {
  const lines = [`# Values of ${field}`, ""];
  const values = (expectArray(data, "values", lines) ?? []) as unknown[];
  if (!values.length) return [...lines, "No values found."].join("\n");
  lines.push(
    ...untrusted(
      values.map(
        (v) =>
          `- ${typeof v === "object" && v !== null ? `${val((v as Obj).name)} (${val((v as Obj).id)})` : val(v)}`,
      ),
    ),
  );
  return [...lines, ...nextPage(data.next_cursor)].join("\n");
}

export async function handleSearchEvents(token: string, a: SearchEventsArgs): Promise<ToolResult> {
  const { project_id, include_count, ...rest } = a;
  const body = { ...rest, ...(include_count ? { include_count: "true" } : {}) };
  const data = await projectPost(token, project_id, "analytics/events", body, {
    timeoutMs: HEAVY_TIMEOUT_MS,
  });
  return success(format(data, formatEvents));
}

export async function handleEventFields(
  token: string,
  a: { project_id: string; start_date?: string; end_date?: string },
): Promise<ToolResult> {
  const { project_id, ...body } = a;
  const data = await projectPost(token, project_id, "analytics/events/fields", body, {
    timeoutMs: HEAVY_TIMEOUT_MS,
  });
  return success(format(data, formatEventFields));
}

const ID_FIELDS = new Set(["link_id", "campaign_id", "link", "campaign"]);

export async function handleEventFieldValues(
  token: string,
  a: FieldValuesArgs,
): Promise<ToolResult> {
  assertNotIdentity(a.field, QUERY_BUILTINS);
  const { project_id, ...body } = a;
  const cursor =
    body.cursor !== undefined && ID_FIELDS.has(a.field) && /^\d+$/.test(body.cursor)
      ? Number(body.cursor)
      : body.cursor;
  const data = await projectPost(
    token,
    project_id,
    "analytics/events/field-values",
    { ...body, ...(cursor !== undefined ? { cursor } : {}) },
    { timeoutMs: HEAVY_TIMEOUT_MS },
  );
  return success(format(data, (o) => formatFieldValues(o, a.field)));
}

export function registerEventTools(server: McpServer): void {
  const registerReadTool = registerRead(server);
  registerReadTool(
    "search_events",
    {
      title: "Search Raw Events",
      description:
        "List raw events (installs, opens, views, custom events...) newest first, with filters and text search. " +
        "Use list_event_fields to see which fields and properties exist. Identifying columns are left out.",
      inputSchema: {
        project_id: projectId,
        start_date: startDate,
        end_date: endDate,
        filters,
        search: z
          .string()
          .optional()
          .describe("Text to find in the event name, screen name or type"),
        limit: z.int().min(1).max(200).optional().describe("Events per page (default 50)"),
        cursor: z.string().optional().describe("cursor from the previous page"),
        sort_by: z.enum(["created_at", "event_type", "event_name", "platform"]).optional(),
        sort_order: z.enum(["asc", "desc"]).optional(),
        include_count: z
          .boolean()
          .optional()
          .describe("Also count all matching events (ranges up to 90 days)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSearchEvents(token, args)),
  );

  registerReadTool(
    "list_event_fields",
    {
      title: "List Event Fields",
      description:
        "List the fields and custom event properties seen in a date range. Use these names in filters, group_by and list_event_field_values.",
      inputSchema: { project_id: projectId, start_date: startDate, end_date: endDate },
    },
    (args, extra) => runWithAuth(extra, (token) => handleEventFields(token, args)),
  );

  registerReadTool(
    "list_event_field_values",
    {
      title: "List Field Values",
      description:
        "List the values a field takes (for example countries, event names, app versions, or link and campaign names), to build exact filters. " +
        "Fields that identify people can't be listed.",
      inputSchema: {
        project_id: projectId,
        field: z
          .string()
          .describe(
            "Field name from list_event_fields, e.g. country, event_name, link_id or a property key",
          ),
        q: z.string().optional().describe("Only values containing this text"),
        limit: z.int().min(1).max(200).optional().describe("Values per page (default 50)"),
        cursor: z.string().optional().describe("cursor from the previous page"),
        start_date: startDate,
        end_date: endDate,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleEventFieldValues(token, args)),
  );
}
