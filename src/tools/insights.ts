// Analytics, dashboard, audience and engagement tools, backed by the dashboard's own queries.

import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import enums from "../backend-enums.json" with { type: "json" };
import * as api from "../api-client.js";
import type { Filter, MessagingType, WidgetInput } from "../api-client.js";
import { runWithAuth, type ToolResult } from "../server.js";
import { format } from "./handlers.js";
import type { Obj } from "./utils.js";
import * as f from "./insight-formatters.js";

const PROJECT_ID = z
  .string()
  .describe("Prod or Test Project ID from get_status (not the instance ID)");
const START = z.string().optional().describe("Start date YYYY-MM-DD (default: 30 days ago)");
const END = z.string().optional().describe("End date YYYY-MM-DD (default: today)");
const PLATFORM = z
  .enum(["ios", "android", "desktop", "web"])
  .optional()
  .describe("Only this platform");
const FILTERS = z
  .array(
    z.object({
      field: z
        .string()
        .describe("A field from list_event_fields, e.g. country, or a property key such as plan"),
      operator: z.enum(enums.event_filter_operators as [string, ...string[]]),
      value: z.union([z.string(), z.array(z.string())]),
    }),
  )
  .optional()
  .describe("Filter chips, all must match");
const METRIC = z.enum(enums.metrics as [string, ...string[]]);
const GROUP_BY = z
  .union([z.enum(enums.dimensions as [string, ...string[]]), z.string().regex(/^properties\..+$/)])
  .describe("A dimension, or properties.<key> for a custom event property");
const GRANULARITY = z.enum(enums.granularities as [string, ...string[]]);

function text(t: string): ToolResult {
  return { content: [{ type: "text", text: t }] };
}

// Filters take bare property keys (the backend reads properties.`<field>`), unlike group_by.
function withPlatform(
  filters: Filter[] | undefined,
  platform: string | undefined,
): Filter[] | undefined {
  const bare = filters?.map((f) => ({ ...f, field: f.field.replace(/^properties\./, "") }));
  if (!platform) return bare;
  return [...(bare ?? []), { field: "platform", operator: "is", value: platform }];
}

function warningOf(data: unknown): string {
  const w = data && typeof data === "object" ? (data as Obj)._warning : undefined;
  return typeof w === "string" ? `\n\n${w}` : "";
}

function defaultViz(w: { group_by?: string; granularity?: string }): string {
  if (w.granularity) return "line";
  return w.group_by ? "bar" : "number";
}

// --- Handlers ---

export async function handleMessagingReport(
  token: string,
  projectId: string,
  type: MessagingType,
  id: string,
  range: { from?: string; to?: string },
): Promise<ToolResult> {
  const period = range.from
    ? `${range.from} → ${range.to ?? "today"}`
    : `since launch, at most the last ${enums.report_max_days} days → ${range.to ?? "today"}`;
  if (type === "journey") {
    const data = (await api.getMessagingSection(
      token,
      projectId,
      type,
      id,
      "report",
      range,
    )) as Obj;
    return text(f.formatJourneyReport({ report: data.report as Obj, period }) + warningOf(data));
  }

  const shown = (await api.getMessaging(token, projectId, type, id)) as Obj;
  const campaign = (type === "push" ? shown.push_campaign : shown.in_app_campaign) as Obj;
  const experiment = (
    (await api.getMessagingSection(token, projectId, type, id, "experiment", range)) as Obj
  ).experiment as Obj | null;
  if (type === "push")
    return text(f.formatPushReport({ campaign, experiment, period }) + warningOf(shown));

  const report = (
    (await api.getMessagingSection(token, projectId, type, id, "report", range)) as Obj
  ).report as Obj;
  const content = (campaign.content ?? {}) as Obj;
  const asks = content.question !== null && typeof content.question === "object";
  const comments = asks
    ? (((await api.getMessagingSection(token, projectId, type, id, "comments", range)) as Obj)
        .comments as Obj[])
    : undefined;
  return text(
    f.formatInAppReport({ campaign, report, experiment, comments, period }) + warningOf(shown),
  );
}

// --- Registration ---

export function registerInsightTools(server: McpServer): void {
  server.registerTool(
    "query_metric",
    {
      title: "Query a Metric",
      description:
        "Count a metric over a date range, optionally split by a dimension, bucketed by day/week/month, and compared with the previous period. The main analytics tool: 'installs by country', 'opens per day on iOS', 'unique visitors by app version vs last month'. Use list_event_fields first to find property keys for properties.<key>.",
      inputSchema: {
        project_id: PROJECT_ID,
        metric: METRIC,
        group_by: GROUP_BY.optional(),
        granularity: GRANULARITY.optional().describe("Return a series per day, week or month"),
        compare: z
          .boolean()
          .optional()
          .describe("Also return the previous period of the same length"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(enums.max_limit)
          .optional()
          .describe("Top N groups (default 10); the rest is 'Other'"),
        filters: FILTERS,
        start_date: START,
        end_date: END,
        platform: PLATFORM,
      },
    },
    (
      {
        project_id,
        metric,
        group_by,
        granularity,
        compare,
        limit,
        filters,
        start_date,
        end_date,
        platform,
      },
      extra,
    ) =>
      runWithAuth(extra, async (token) => {
        const data = await api.queryMetric(token, project_id, {
          metric,
          group_by,
          granularity,
          compare,
          limit,
          filters: withPlatform(filters as Filter[] | undefined, undefined),
          start_date,
          end_date,
          platform,
        });
        return text(
          format(data, (o) => f.formatMetricQuery(o, { metric, group_by, start_date, end_date })),
        );
      }),
  );

  server.registerTool(
    "get_key_metrics",
    {
      title: "Key Metrics",
      description:
        "Headline numbers for a period: views, opens, installs (link-driven and organic), app opens, new/returning users, revenue, ARPU. Use for 'how are we doing'. For period-over-period change use query_metric with compare.",
      inputSchema: { project_id: PROJECT_ID, start_date: START, end_date: END, platform: PLATFORM },
    },
    ({ project_id, start_date, end_date, platform }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.getKeyMetrics(token, project_id, { start_date, end_date, platform }),
            f.formatKeyMetrics,
          ),
        ),
      ),
  );

  server.registerTool(
    "get_retention",
    {
      title: "Retention",
      description:
        "Day-1, day-7 and day-30 retention of users first seen in the period, with a cohort trend.",
      inputSchema: {
        project_id: PROJECT_ID,
        granularity: z
          .enum(["weekly", "monthly"])
          .optional()
          .describe("Cohort size (default weekly)"),
        start_date: START,
        end_date: END,
        platform: PLATFORM,
      },
    },
    ({ project_id, granularity, start_date, end_date, platform }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.getRetention(token, project_id, {
              granularity,
              start_date,
              end_date,
              platform,
            }),
            f.formatRetention,
          ),
        ),
      ),
  );

  server.registerTool(
    "list_event_fields",
    {
      title: "List Event Fields",
      description:
        "List the fields events carry: built-in attributes and the custom property keys this project sends. Call before filtering or grouping by a custom property.",
      inputSchema: { project_id: PROJECT_ID, start_date: START, end_date: END },
    },
    ({ project_id, start_date, end_date }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.listEventFields(token, project_id, { start_date, end_date }),
            f.formatEventFields,
          ),
        ),
      ),
  );

  server.registerTool(
    "get_field_values",
    {
      title: "Get Field Values",
      description:
        "List the values seen for one field, e.g. field 'event_name' for the project's custom event names, or a property key. Identifiers are not available.",
      inputSchema: {
        project_id: PROJECT_ID,
        field: z
          .string()
          .describe("event_name, a built-in field, or a property key from list_event_fields"),
        q: z.string().optional().describe("Only values containing this text"),
        start_date: START,
        end_date: END,
      },
    },
    ({ project_id, field, q, start_date, end_date }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.getFieldValues(token, project_id, { field, q, start_date, end_date }),
            (o) => f.formatFieldValues(o, field),
          ),
        ),
      ),
  );

  server.registerTool(
    "search_events",
    {
      title: "Search Events",
      description:
        "Look at individual recent events, newest first, to answer 'did X fire, when, on which platform and app version?'. Rows carry built-in fields only, not custom properties: use list_event_fields and get_field_values for those. Person identifiers are removed.",
      inputSchema: {
        project_id: PROJECT_ID,
        filters: FILTERS,
        search: z.string().optional().describe("Free-text search over event names"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Events to return (default 20, max 50)"),
        start_date: START,
        end_date: END,
        platform: PLATFORM,
      },
    },
    ({ project_id, filters, search, limit, start_date, end_date, platform }, extra) =>
      runWithAuth(extra, async (token) => {
        const data = await api.searchEvents(token, project_id, {
          filters: withPlatform(filters as Filter[] | undefined, platform),
          search,
          limit: limit ?? 20,
          start_date,
          end_date,
        });
        return text(format(data, f.formatEvents));
      }),
  );

  server.registerTool(
    "list_dashboards",
    {
      title: "List Dashboards",
      description: "List the project's saved analytics dashboards and what each widget shows.",
      inputSchema: { project_id: PROJECT_ID },
    },
    ({ project_id }, extra) =>
      runWithAuth(extra, async (token) =>
        text(format(await api.listDashboards(token, project_id), f.formatDashboards)),
      ),
  );

  server.registerTool(
    "create_dashboard",
    {
      title: "Create Dashboard",
      description:
        "Save a new analytics dashboard with up to 20 metric widgets, each a query_metric query. It appears in the Grovs web dashboard for the whole team. Confirm the widget list with the user before creating.",
      inputSchema: {
        project_id: PROJECT_ID,
        name: z.string().describe("Dashboard name"),
        widgets: z
          .array(
            z.object({
              title: z.string(),
              metric: METRIC,
              group_by: GROUP_BY.optional(),
              granularity: GRANULARITY.optional(),
              compare: z.boolean().optional(),
              limit: z.number().int().min(1).max(enums.max_limit).optional(),
              filters: FILTERS,
              platform: PLATFORM,
              viz: z
                .enum(["number", "bar", "line", "table"])
                .optional()
                .describe("Default: line for a series, bar when grouped, else number"),
              size: z.enum(["sm", "md", "lg"]).optional(),
            }),
          )
          .max(20),
      },
    },
    ({ project_id, name, widgets }, extra) =>
      runWithAuth(extra, async (token) => {
        const mapped: WidgetInput[] = widgets.map((w) => ({
          title: w.title,
          viz: w.viz ?? defaultViz(w),
          size: w.size ?? "md",
          query: {
            metric: w.metric,
            group_by: w.group_by,
            granularity: w.granularity,
            compare: w.compare,
            limit: w.limit,
          },
          filters: withPlatform(w.filters as Filter[] | undefined, w.platform) ?? [],
        }));
        return text(
          format(await api.createDashboard(token, project_id, name, mapped), f.formatDashboard),
        );
      }),
  );

  server.registerTool(
    "list_segments",
    {
      title: "List Segments",
      description:
        "List saved audience segments with their latest size. Enterprise feature (see get_status features).",
      inputSchema: { project_id: PROJECT_ID },
    },
    ({ project_id }, extra) =>
      runWithAuth(extra, async (token) =>
        text(format(await api.listSegments(token, project_id), f.formatSegments)),
      ),
  );

  server.registerTool(
    "get_segment_fields",
    {
      title: "Segment Condition Catalogue",
      description:
        "The condition types, fields and limits a segment definition may use. Read before writing a definition.",
      inputSchema: { project_id: PROJECT_ID },
    },
    ({ project_id }, extra) =>
      runWithAuth(extra, async (token) =>
        text(format(await api.getSegmentFields(token, project_id), f.formatSegmentFields)),
      ),
  );

  const DEFINITION = z
    .record(z.string(), z.unknown())
    .describe(
      'Segment definition: { "version": 1, "operator": "and"|"or", "groups": [{ "operator": "and"|"or", "conditions": [...] }] }',
    );

  server.registerTool(
    "estimate_segment",
    {
      title: "Estimate Segment Size",
      description:
        "Count how many people and devices a segment definition matches, without saving it. Can take up to a minute.",
      inputSchema: { project_id: PROJECT_ID, definition: DEFINITION },
    },
    ({ project_id, definition }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(await api.estimateSegment(token, project_id, definition), f.formatSegmentEstimate),
        ),
      ),
  );

  server.registerTool(
    "create_segment",
    {
      title: "Create Segment",
      description:
        "Save a segment so the team can target it with push, in-app messages and journeys. Estimate it and confirm with the user first.",
      inputSchema: {
        project_id: PROJECT_ID,
        name: z.string(),
        definition: DEFINITION,
        description: z.string().optional(),
      },
    },
    ({ project_id, name, definition, description }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.createSegment(token, project_id, name, definition, description),
            f.formatSegment,
          ),
        ),
      ),
  );

  server.registerTool(
    "get_segment_breakdown",
    {
      title: "Segment Breakdown",
      description:
        "Split a saved segment's people by platform, country, app version, source, campaign, first-seen week or a profile property. On a segment nobody has counted yet this can take over 90s and time out; if it does, retry once (the count is cached by then).",
      inputSchema: {
        project_id: PROJECT_ID,
        segment_id: z.string().describe("Segment ID from list_segments"),
        by: z.union([
          z.enum(enums.breakdown_dimensions as [string, ...string[]]),
          z.string().regex(/^properties\..+$/),
        ]),
      },
    },
    ({ project_id, segment_id, by }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(
            await api.getSegmentBreakdown(token, project_id, segment_id, by),
            f.formatBreakdown,
          ),
        ),
      ),
  );

  const TYPE = z
    .enum(["push", "in_app", "journey"])
    .describe("push campaigns, in-app messages or journeys");

  server.registerTool(
    "list_messaging_campaigns",
    {
      title: "List Messaging Campaigns",
      description:
        "List push campaigns, in-app messages or journeys, newest first. Read-only. Enterprise feature (see get_status features).",
      inputSchema: {
        project_id: PROJECT_ID,
        type: TYPE,
        status: z
          .string()
          .optional()
          .describe("Only this status, e.g. draft, scheduled, sending, sent, live, paused, ended"),
        limit: z.number().int().min(1).max(200).optional().describe("Page size (default 200)"),
        after: z.string().optional().describe("next_after from the previous page"),
      },
    },
    ({ project_id, type, status, limit, after }, extra) =>
      runWithAuth(extra, async (token) =>
        text(
          format(await api.listMessaging(token, project_id, type, { status, limit, after }), (o) =>
            f.formatMessagingList(o, type),
          ),
        ),
      ),
  );

  server.registerTool(
    "get_messaging_report",
    {
      title: "Messaging Report",
      description:
        "How a push campaign, in-app message or journey performed: delivery and opens (push, lifetime), views and clicks, survey answers and comments (in-app), step progress (journey), and the A/B or control-group result when there is one.",
      inputSchema: {
        project_id: PROJECT_ID,
        type: TYPE,
        id: z.string().describe("Campaign or journey ID from list_messaging_campaigns"),
        from: z.string().optional().describe("Report start YYYY-MM-DD (default: launch)"),
        to: z.string().optional().describe("Report end YYYY-MM-DD (default: today)"),
      },
    },
    ({ project_id, type, id, from, to }, extra) =>
      runWithAuth(extra, (token) =>
        handleMessagingReport(token, project_id, type, id, { from, to }),
      ),
  );
}
