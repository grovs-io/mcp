import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, HEAVY_TIMEOUT_MS, ApiError } from "../api-client.js";
import { runWithAuth, success, format, type ToolResult } from "./run.js";
import { val, num, pct, date, yesNo, expectKey, expectArray, table } from "./format-helpers.js";
import { projectId, ENUMS } from "./schemas.js";
import { assertNotIdentity, isIdentityField } from "./identity.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };

export const SEGMENT_GRAMMAR =
  "Definition: {operator: 'and'|'or', groups: [1-5 groups]}; group: {operator: 'and'|'or', conditions: [1-10 conditions]}. Condition types:\n" +
  "- event: exactly one of event_type (app_open, view, open, install, reinstall, time_spent, reactivation, user_referred, screen_view, custom), event_name or any: true; " +
  "window {last_days: 1-90} or {from, to}; optional count (default 1), filters [{field, op: is|is_not|contains, value}], negate\n" +
  "- device: field platform|os|os_version|app_version|device_model|language|country, op is|is_not|contains, value, mode current (default) or used (needs window)\n" +
  "- profile: field properties.<key>, op is|is_not|contains|is_set|is_not_set, value\n" +
  "- first_seen: op gte|lte, value YYYY-MM-DD\n" +
  "- acquisition: field link_id|campaign_id (op is|is_not) or tracking_source|tracking_medium (op is|is_not|contains), value, optional window up to 365 days\n" +
  "- purchase: optional product_id, purchase_type (subscription|one_time|rental), store_source, count, min_total_usd_cents, window up to 365 days, negate\n" +
  "Negative conditions (negate, is_not...) only work inside an 'and' group that also has a positive condition. Call get_segment_fields for live options and limits.";

const condition = z
  .record(z.string(), z.unknown())
  .describe("One condition; see the definition format in the tool description");

export const segmentDefinition = z.object({
  version: z.literal(1).default(1),
  operator: z.enum(["and", "or"]),
  groups: z
    .array(
      z.object({ operator: z.enum(["and", "or"]), conditions: z.array(condition).min(1).max(10) }),
    )
    .min(1)
    .max(5),
});
export type SegmentDefinition = z.infer<typeof segmentDefinition>;

function sizeText(size: Obj | null | undefined): string {
  return size ? `${num(size.persons)} people (${date(size.date)})` : "not measured yet";
}

export function formatSegments(data: Obj): string {
  const lines = ["# Segments", ""];
  const segments = expectArray(data, "segments", lines) ?? [];
  if (!segments.length) lines.push("No segments found. Use create_segment.");
  else
    lines.push(
      ...table(
        ["ID", "Name", "Size", "Archived", "Updated"],
        segments.map((s) => [
          s.id,
          s.name,
          sizeText(s.size as Obj | null),
          yesNo(s.archived),
          date(s.updated_at),
        ]),
      ),
    );
  if (data.truncated) lines.push("", "Showing only the 200 most recent segments.");
  return lines.join("\n");
}

export function formatSegmentFields(data: Obj): string {
  const lines = ["# Segment building blocks", ""];
  const limits = (data.limits as Obj | undefined) ?? {};
  lines.push(
    `Limits: ${val(limits.groups)} groups, ${val(limits.conditions_per_group)} conditions per group, ${val(limits.filters)} filters, ${val(limits.values)} values per condition`,
    "",
  );
  for (const c of expectArray(data, "conditions", lines) ?? []) {
    const { type, ...rest } = c;
    if (type === "identifier") continue;
    if (Array.isArray(rest.property_keys))
      rest.property_keys = rest.property_keys.filter((k) => !isIdentityField(String(k), []));
    if (type === "purchase" && rest.enabled === false) {
      lines.push(`- purchase: not available (revenue collection is off for this project)`);
      continue;
    }
    lines.push(`- ${val(type)}: ${JSON.stringify(rest)}`);
  }
  return lines.join("\n");
}

export function formatEstimate(data: Obj): string {
  const lines = [
    "# Segment size",
    "",
    `${num(data.persons)} people on ${num(data.devices)} devices`,
  ];
  if (data.incomplete)
    lines.push(
      "The count is incomplete: some data could not be read in time. Treat it as a lower bound.",
    );
  return lines.join("\n");
}

export function formatBreakdown(data: Obj): string {
  const total = Number(data.total_persons) || 0;
  const lines = [`# Segment by ${val(data.by)}`, "", `Total: ${num(total)} people`, ""];
  const buckets = expectArray(data, "buckets", lines) ?? [];
  lines.push(
    ...table(
      ["Value", "People", "Share"],
      buckets.map((b) => [
        b.label ?? b.value,
        num(b.persons),
        total ? pct(Number(b.persons) / total) : "0%",
      ]),
    ),
  );
  if (data.result_id)
    lines.push(
      "",
      `To break down the same result another way, pass result_id "${val(data.result_id)}" (valid for a few minutes).`,
    );
  return lines.join("\n");
}

export async function handleListSegments(
  token: string,
  a: { project_id: string; archived?: boolean },
): Promise<ToolResult> {
  const { project_id, ...body } = a;
  return success(
    format(await projectPost(token, project_id, "segments/list", body, heavy), formatSegments),
  );
}

export async function handleSegmentFields(
  token: string,
  a: { project_id: string },
): Promise<ToolResult> {
  return success(
    format(
      await projectPost(token, a.project_id, "segments/fields", {}, heavy),
      formatSegmentFields,
    ),
  );
}

export async function handleEstimateSegment(
  token: string,
  a: { project_id: string; definition?: SegmentDefinition; segment_id?: string },
): Promise<ToolResult> {
  if (!a.definition && !a.segment_id)
    throw new Error("Give a definition or segment_id to estimate.");
  const { project_id, ...body } = a;
  return success(
    format(await projectPost(token, project_id, "segments/estimate", body, heavy), formatEstimate),
  );
}

export async function handleCreateSegment(
  token: string,
  a: { project_id: string; name: string; description?: string; definition: SegmentDefinition },
): Promise<ToolResult> {
  const { project_id, ...body } = a;
  const data = await projectPost(token, project_id, "segments", body, heavy);
  return success(
    format(data, (o) => {
      const lines = ["# Segment created", ""];
      const s = expectKey(o, "segment", lines) ?? {};
      lines.push(
        `Name: ${val(s.name)} | ID: ${val(s.id)}`,
        "",
        "Next: estimate_segment with this segment_id for its size, or get_segment_breakdown to see who is in it.",
      );
      return lines.join("\n");
    }),
  );
}

export async function handleSegmentBreakdown(
  token: string,
  a: { project_id: string; segment_id: string; by: string; result_id?: string },
): Promise<ToolResult> {
  assertNotIdentity(a.by, ENUMS.breakdown_dimensions);
  const path = `segments/${encodeURIComponent(a.segment_id)}/breakdown`;
  let data: unknown;
  try {
    data = await projectPost(
      token,
      a.project_id,
      path,
      { by: a.by, ...(a.result_id ? { result_id: a.result_id } : {}) },
      heavy,
    );
  } catch (err) {
    // A stale result_id (410 "gone") just needs a fresh result; drop it and retry once.
    if (a.result_id && err instanceof ApiError && err.status === 410) {
      data = await projectPost(token, a.project_id, path, { by: a.by }, heavy);
    } else {
      throw err;
    }
  }
  return success(format(data, formatBreakdown));
}

const ENTERPRISE =
  " Enterprise Edition only: check that segments is listed in get_status features.";

export function registerSegmentTools(server: McpServer): void {
  server.registerTool(
    "list_segments",
    {
      title: "List Segments",
      description: "List saved audience segments with their latest size." + ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        archived: z.boolean().optional().describe("List archived segments instead"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListSegments(token, args)),
  );

  server.registerTool(
    "get_segment_fields",
    {
      title: "Segment Building Blocks",
      description:
        "Show the condition types, operators, limits and known profile properties for building segment definitions." +
        ENTERPRISE,
      inputSchema: { project_id: projectId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSegmentFields(token, args)),
  );

  server.registerTool(
    "estimate_segment",
    {
      title: "Estimate Segment Size",
      description:
        "Count how many people and devices match a draft definition or a saved segment, without saving anything. Can take up to a minute.\n" +
        SEGMENT_GRAMMAR +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        definition: segmentDefinition.optional().describe("Draft definition to count"),
        segment_id: z.string().optional().describe("Saved segment to count (from list_segments)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleEstimateSegment(token, args)),
  );

  server.registerTool(
    "create_segment",
    {
      title: "Create Segment",
      description:
        "Save an audience segment. Estimate it first with estimate_segment. Saved segments can be targeted by push, in-app messages and journeys in the dashboard.\n" +
        SEGMENT_GRAMMAR +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        name: z.string().min(1).max(255),
        description: z.string().optional(),
        definition: segmentDefinition,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleCreateSegment(token, args)),
  );

  server.registerTool(
    "get_segment_breakdown",
    {
      title: "Segment Breakdown",
      description:
        `Split a saved segment's people by ${ENUMS.breakdown_dimensions.join(", ")} or properties.<key> (top 50 values). Properties that identify people can't be used. Can take up to a minute.` +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        segment_id: z.string().describe("Segment ID from list_segments"),
        by: z
          .string()
          .describe(`One of ${ENUMS.breakdown_dimensions.join(", ")}, or properties.<key>`),
        result_id: z
          .string()
          .regex(/^[0-9a-f]{32}$/)
          .optional()
          .describe("result_id from a previous breakdown, to reuse the same result"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSegmentBreakdown(token, args)),
  );
}
